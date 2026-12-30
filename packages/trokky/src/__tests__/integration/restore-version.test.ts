/**
 * Bringing a document back to a version in its history, through the real routes and engine, on
 * each storage that keeps a history. Postgres is skipped when no server answers.
 */
import { randomBytes } from 'crypto'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { Pool } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FilesystemDataAdapter } from '../../adapters/filesystem-data/filesystem-data-adapter.js'
import { PostgresDataAdapter } from '../../adapters/postgres-data/postgres-data-adapter.js'
import { WebCryptoAdapter } from '../../core/crypto/webcrypto-adapter.js'
import { TrokkyCore, type AuditLog, type ContentSchema, type DataStorageAdapter } from '../../core/index.js'
import { TrokkyRoutes } from '../../routes/index.js'
import type { HttpResponse } from '../../types/http.js'
import { MemoryMediaAdapter, TEST_JWT_SECRET, createMockRequest, executeRoute } from '../helpers/test-helpers.js'

const PG_URL = process.env.TROKKY_TEST_POSTGRES_URL ?? 'postgres://trokky:trokky@localhost:5434/postgres'
const PASSWORD = 'Correct-horse-9-battery'

type Fields = Record<string, Record<string, unknown>>
type Saved = Record<string, unknown>
interface Storage { adapter: DataStorageAdapter; dispose: () => Promise<void> }

async function filesystem(): Promise<Storage> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-restore-'))
  const dir = (name: string): string => path.join(root, name)
  return {
    adapter: new FilesystemDataAdapter({
      contentDir: dir('content'), usersDir: dir('users'), tokensDir: dir('tokens'), webhooksDir: dir('webhooks'),
      settingsDir: dir('settings'), auditLogsDir: dir('audit-logs'), authFlowStateDir: dir('auth-flow-state'), silent: true,
    }),
    dispose: () => fs.remove(root),
  }
}

async function postgres(): Promise<Storage> {
  const tablePrefix = `res_${randomBytes(4).toString('hex')}_`
  const adapter = new PostgresDataAdapter({ connection: PG_URL, tablePrefix, autoMigrate: true })
  await adapter.listUsers()
  return {
    adapter,
    dispose: async () => {
      await adapter.close?.()
      const pool = new Pool({ connectionString: PG_URL })
      const { rows } = await pool.query('SELECT tablename FROM pg_tables WHERE tablename LIKE $1', [`${tablePrefix}%`])
      for (const { tablename } of rows) await pool.query(`DROP TABLE "${tablename}" CASCADE`)
      await pool.end()
    },
  }
}

const postgresAnswers = async (): Promise<boolean> => {
  const pool = new Pool({ connectionString: PG_URL, connectionTimeoutMillis: 2000 })
  return pool.query('SELECT 1').then(() => true, () => false).finally(() => pool.end().catch(() => undefined))
}

const storages: Array<[string, () => Promise<Storage>]> = [
  ['filesystem', filesystem],
  ...((await postgresAnswers()) ? [['Postgres', postgres] as [string, () => Promise<Storage>]] : []),
]

const FIELDS: Fields = {
  title: { type: 'string', required: true },
  body: { type: 'text' },
  slug: { type: 'slug', source: 'title' },
  publishedAt: { type: 'date' },
}

describe.each(storages)('restoring a version on %s', (_name, openStorage) => {
  let storage: Storage
  let core: TrokkyCore
  let routes: TrokkyRoutes
  let admin: string

  const start = (fields: Fields = FIELDS): void => {
    const schema = (name: string): ContentSchema => ({ name, title: name, type: 'document', fields } as unknown as ContentSchema)
    core = new TrokkyCore(
      { storage: { adapter: 'test', options: {} }, schemas: [schema('posts'), schema('pages')] },
      { data: storage.adapter, media: new MemoryMediaAdapter() },
      { jwtSecret: TEST_JWT_SECRET, enableEvents: false, cryptoAdapter: new WebCryptoAdapter({ pbkdf2Iterations: 1000 }) }
    )
    routes = new TrokkyRoutes({ core, basePath: '/api', authentication: { enabled: true } })
  }

  const send = (method: string, route: string, body?: unknown, token = admin): Promise<HttpResponse> =>
    executeRoute(routes, createMockRequest({ method, path: `/api${route}`, body, headers: token ? { authorization: `Bearer ${token}` } : {} }))
  const data = <T>(response: HttpResponse): T => (response.body as { data: T }).data
  const message = (response: HttpResponse): string => (response.body as { error: { message: string } }).error.message

  const signUp = async (username: string, role: 'admin' | 'writer' | 'viewer', permissions?: string[]): Promise<string> => {
    await core.createUser({
      username, email: `${username}@example.com`, password: PASSWORD, firstName: 'A', lastName: 'B', role,
      ...(permissions ? { permissions: permissions as never } : {}),
    })
    return data<{ token: string }>(await send('POST', '/auth/login', { username, password: PASSWORD }, '')).token
  }

  const save = async (content: Saved, collection = 'posts', id = 'first'): Promise<Saved> => {
    const exists = (await core.getDocument(collection, id)) !== null
    const response = exists
      ? await send('PUT', `/collections/${collection}/${id}`, { data: content })
      : await send('POST', `/collections/${collection}`, { id, data: content })
    expect(response.status).toBeLessThan(300)
    // History is sorted by time: two saves in the same millisecond have no order
    await new Promise(resolve => setTimeout(resolve, 3))
    return data<{ document: Saved }>(response).document
  }
  /** Newest first */
  const history = async (id = 'first'): Promise<AuditLog[]> =>
    data<{ auditLogs: AuditLog[] }>(await send('GET', `/audit-logs/documents/${id}`)).auditLogs
  const restore = (body: unknown, { token = admin, collection = 'posts', id = 'first' } = {}): Promise<HttpResponse> =>
    send('POST', `/collections/${collection}/${id}/restore`, body, token)
  const stored = async (id = 'first'): Promise<Saved> => (await core.getDocument('posts', id)) as unknown as Saved

  beforeEach(async () => {
    storage = await openStorage()
    start()
    admin = await signUp('marie', 'admin')
  })
  afterEach(() => storage.dispose())

  it('should bring the content back as a new save, and keep the whole history', async () => {
    await save({ title: 'One', body: 'first text' })
    await save({ title: 'Two', body: 'second text' })
    const before = await history()
    expect(before.map(({ operation }) => operation)).toEqual(['update', 'create'])

    const response = await restore({ auditId: before[1].id })
    expect(response.status).toBe(200)
    expect(data<{ document: Saved }>(response).document).toMatchObject({ id: 'first', title: 'One', body: 'first text', _revision: 3 })
    // Its own address is not taken: no -2
    expect(await stored()).toMatchObject({ title: 'One', body: 'first text', slug: 'one' })

    const after = await history()
    expect(after.slice(1)).toEqual(before)
    expect(after[0]).toMatchObject({ operation: 'restore', metadata: { restoredFrom: before[1].id } })
    expect(after[0].changes?.fields).toEqual(expect.arrayContaining(['title', 'body']))
  })

  it('should undo a change with the version before it, and the restore itself', async () => {
    await core.saveDocument('posts', { id: 'first', title: 'Written before any history' })
    await save({ title: 'Edited' })
    expect((await restore({ auditId: (await history())[0].id, version: 'before' })).status).toBe(200)
    expect((await stored()).title).toBe('Written before any history')
    await restore({ auditId: (await history())[0].id, version: 'before' })
    expect((await stored()).title).toBe('Edited')
  })

  it('should only show the result of a dry run', async () => {
    await save({ title: 'One' })
    await save({ title: 'Two' })
    const entries = await history()
    const response = await restore({ auditId: entries[1].id, dryRun: true })
    expect(data<{ before: Saved; after: Saved }>(response)).toEqual({
      before: { title: 'Two', slug: 'one', _status: 'draft' }, after: { title: 'One', slug: 'one', _status: 'draft' },
    })
    expect((await stored()).title).toBe('Two')
    expect(await history()).toHaveLength(2)

    // Only a real boolean: "true" taken as false would save
    for (const dryRun of ['true', 1, null]) expect((await restore({ auditId: entries[1].id, dryRun })).status).toBe(400)
    expect((await stored()).title).toBe('Two')
  })

  it('should refuse, already in a dry run, content the schema no longer accepts', async () => {
    start({ ...FIELDS, count: { type: 'string' } })
    await save({ title: 'One', count: 'many' })
    start({ ...FIELDS, count: { type: 'number' } })
    await core.saveDocument('posts', { id: 'first', title: 'Two', count: 4 })
    const auditId = (await history())[0].id
    for (const dryRun of [true, false]) {
      const response = await restore({ auditId, dryRun })
      expect(response.status).toBe(400)
      expect(message(response)).toContain('count')
    }
    expect(await stored()).toMatchObject({ title: 'Two', count: 4 })
  })

  it('should follow the schema of today inside objects too', async () => {
    const seo = (fields: Fields): Fields => ({ ...FIELDS, seo: { type: 'object', fields } })
    start(seo({ label: { type: 'string' }, legacy: { type: 'string' } }))
    await save({ title: 'One', seo: { label: 'Old', legacy: 'dropped since' } })
    start(seo({ label: { type: 'string' }, canonical: { type: 'string', required: true } }))
    await core.saveDocument('posts', { id: 'first', title: 'Two', seo: { label: 'New', canonical: 'keep' } })
    expect((await restore({ auditId: (await history())[0].id })).status).toBe(200)
    expect((await stored()).seo).toEqual({ label: 'Old', canonical: 'keep' })
  })

  it('should record who restored', async () => {
    await save({ title: 'One' })
    await save({ title: 'Two' })
    await restore({ auditId: (await history())[1].id })
    expect((await history())[0]).toMatchObject({ actorUsername: 'marie', revision: 3 })
    expect(Object.keys((await history())[0].metadata ?? {})).toEqual(['restoredFrom'])
  })

  it('should say so when the storage keeps no history', async () => {
    await save({ title: 'One' })
    const auditId = (await history())[0].id
    Object.assign(storage.adapter, { getDocumentAuditLogs: undefined })
    const response = await restore({ auditId })
    expect([response.status, message(response)]).toEqual([400, 'The storage of this site keeps no document history'])
  })

  it('should empty a field that was empty then', async () => {
    await save({ title: 'One' })
    await save({ body: 'added later' })
    await restore({ auditId: (await history())[1].id })
    expect((await stored()).body ?? null).toBeNull()
  })

  it('should keep the status and its date, whichever way they changed', async () => {
    await save({ title: 'Draft text', publishedAt: null })
    await save({ title: 'Live text', _status: 'published', publishedAt: '2026-01-02T00:00:00.000Z' })
    await restore({ auditId: (await history())[1].id })
    expect(await stored()).toMatchObject({ title: 'Draft text', _status: 'published', publishedAt: '2026-01-02T00:00:00.000Z' })

    const live = (await history()).find(({ changes }) => changes?.after?.title === 'Live text')!.id
    await save({ publishedAt: '2026-03-04T00:00:00.000Z' })
    await restore({ auditId: live })
    expect(await stored()).toMatchObject({ title: 'Live text', _status: 'published', publishedAt: '2026-03-04T00:00:00.000Z' })

    await save({ _status: 'draft', publishedAt: null })
    await restore({ auditId: live })
    const document = await stored()
    expect(document).toMatchObject({ title: 'Live text', _status: 'draft' })
    expect(document.publishedAt ?? null).toBeNull()
  })

  it('should follow the schema of today', async () => {
    start({ ...FIELDS, old: { type: 'string' } })
    await save({ title: 'One', old: 'dropped since' })
    start({ ...FIELDS, summary: { type: 'string', required: true } })
    await core.saveDocument('posts', { id: 'first', title: 'Two', summary: 'needed now', extra: 'outside the schema' })
    expect((await restore({ auditId: (await history())[0].id })).status).toBe(200)
    const document = await stored()
    expect(document).toMatchObject({ title: 'One', summary: 'needed now', extra: 'outside the schema' })
    expect(document).not.toHaveProperty('old')
  })

  it('should not take an address another document uses now', async () => {
    await save({ title: 'One', slug: 'one' })
    await save({ slug: 'elsewhere' })
    await save({ title: 'Newcomer', slug: 'one' }, 'posts', 'second')
    await restore({ auditId: (await history())[1].id })
    expect((await stored()).slug).toBe('one-2')
  })

  it('should find a version far down a long history', async () => {
    for (let i = 0; i < 103; i++) {
      await storage.adapter.createAuditLog!({
        documentId: 'first', collection: 'posts', operation: 'update', actorId: 'x', actorType: 'user', revision: i + 1,
        changes: { after: { title: `Title ${i}` } }, timestamp: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })
    }
    await core.saveDocument('posts', { id: 'first', title: 'Now' })
    const oldest = (await storage.adapter.getDocumentAuditLogs!('first', { limit: 1, offset: 102 }))[0]
    expect((await restore({ auditId: oldest.id })).status).toBe(200)
    expect((await stored()).title).toBe('Title 0')
  })

  it('should tell a caller there is more, whatever they may read of a page', async () => {
    await save({ title: 'Mine' })
    await save({ title: 'Other collection' }, 'pages')
    const reader = await signUp('rita', 'viewer', ['posts:read'])
    const page = async (query: Record<string, string>): Promise<unknown> => {
      const request = createMockRequest({ method: 'GET', path: '/api/audit-logs/documents/first', headers: { authorization: `Bearer ${reader}` } })
      return data<{ pagination: unknown }>(await executeRoute(routes, { ...request, query })).pagination
    }
    expect(await page({ limit: '1' })).toEqual({ limit: 1, offset: 0, count: 0, hasMore: true })
    expect(await page({ limit: '50' })).toEqual({ limit: 50, offset: 0, count: 1, hasMore: false })
    for (const odd of ['0', '-1', 'abc', '']) {
      expect(await page({ limit: odd, offset: odd })).toEqual({ limit: 50, offset: 0, count: 1, hasMore: false })
    }
  })

  it('should refuse what is not in the history of this document', async () => {
    await save({ title: 'Mine' })
    await save({ title: 'Other document' }, 'posts', 'second')
    // The same id in another collection: storage returns both histories together
    await save({ title: 'Other collection' }, 'pages')
    const other = (await history('second'))[0]
    const page = (await history()).find(({ collection }) => collection === 'pages')!
    const mine = (await history()).find(({ collection }) => collection === 'posts')!
    for (const body of [{ auditId: other.id }, { auditId: page.id }, { auditId: 'audit-none' }, { auditId: mine.id, version: 'before' }]) {
      const response = await restore(body)
      expect([response.status, message(response)]).toEqual([400, 'This version is not in the history of this document'])
    }
    for (const body of [undefined, {}, { auditId: 12 }, { auditId: mine.id, version: 'constructor' }]) {
      expect((await restore(body)).status).toBe(400)
    }
    expect((await restore({ auditId: mine.id }, { id: 'missing' })).status).toBe(404)
    expect((await stored()).title).toBe('Mine')
  })

  it('should ask for the right to edit and to read the collection', async () => {
    await save({ title: 'One' })
    await save({ title: 'Two' })
    const auditId = (await history())[1].id
    const viewer = await signUp('vera', 'viewer')
    const writeOnly = await signUp('walt', 'viewer', ['content:write'])
    const elsewhere = await signUp('paul', 'viewer', ['pages:read', 'pages:write'])
    for (const token of [viewer, writeOnly, elsewhere]) {
      for (const dryRun of [true, false]) expect((await restore({ auditId, dryRun }, { token })).status).toBe(403)
    }
    expect((await restore({ auditId }, { token: '' })).status).toBe(401)
    expect((await stored()).title).toBe('Two')

    expect((await restore({ auditId }, { token: await signUp('tom', 'writer') })).status).toBe(200)
    expect((await stored()).title).toBe('One')
  })
})
