/**
 * Changes to a published document wait until someone applies them: through the real routes and
 * engine, on each storage a site can use.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebCryptoAdapter } from '../../core/crypto/webcrypto-adapter.js'
import { PENDING_COLLECTION } from '../../core/services/pending-changes-service.js'
import { TrokkyCore, type AuditLog, type ContentSchema, type PendingChanges } from '../../core/index.js'
import { TrokkyRoutes } from '../../routes/index.js'
import type { HttpResponse } from '../../types/http.js'
import { allStorages, type TestStorage } from '../helpers/storages.js'
import { MemoryMediaAdapter, TEST_JWT_SECRET, createMockRequest, executeRoute } from '../helpers/test-helpers.js'

const PASSWORD = 'Correct-horse-9-battery'
type Saved = Record<string, unknown>

const schema = (name: string, extra: Record<string, unknown> = {}): ContentSchema => ({
  name, title: name, type: 'document',
  fields: { title: { type: 'string', required: true }, body: { type: 'text' }, slug: { type: 'slug', source: 'title' } },
  ...extra,
} as unknown as ContentSchema)

const newCore = (storage: TestStorage, schemas: ContentSchema[]): TrokkyCore => new TrokkyCore(
  { storage: { adapter: 'test', options: {} }, schemas },
  { data: storage.adapter, media: new MemoryMediaAdapter() },
  { jwtSecret: TEST_JWT_SECRET, enableEvents: false, cryptoAdapter: new WebCryptoAdapter({ pbkdf2Iterations: 1000 }) }
)

describe.each(allStorages)('pending changes on %s', (name, openStorage) => {
  let storage: TestStorage
  let core: TrokkyCore
  let routes: TrokkyRoutes
  let admin: string
  let writer: string

  const send = (method: string, route: string, body?: unknown, token = admin): Promise<HttpResponse> =>
    executeRoute(routes, createMockRequest({ method, path: `/api${route}`, body, headers: token ? { authorization: `Bearer ${token}` } : {} }))
  // The path finds the route, the handler reads the words from the url
  const search = (words: string): Promise<HttpResponse> => executeRoute(routes, {
    ...createMockRequest({ method: 'GET', path: '/api/search', headers: { authorization: `Bearer ${admin}` } }), url: `/api/search?q=${words}`,
  })
  const data = <T>(response: HttpResponse): T => (response.body as { data: T }).data
  const message = (response: HttpResponse): string => (response.body as { error: { message: string } }).error.message

  const signUp = async (username: string, role: 'admin' | 'writer' | 'viewer', permissions?: string[]): Promise<string> => {
    await core.createUser({
      username, email: `${username}@example.com`, password: PASSWORD, firstName: 'A', lastName: 'B', role,
      ...(permissions ? { permissions: permissions as never } : {}),
    })
    return data<{ token: string }>(await send('POST', '/auth/login', { username, password: PASSWORD }, '')).token
  }

  const page = '/collections/pages/home'
  const publish = (content: Saved, collection = 'pages', id = 'home'): Promise<unknown> =>
    core.saveDocument(collection, { id, ...content, _status: 'published' } as never)
  const live = async (id = 'home', collection = 'pages'): Promise<Saved> => (await core.getDocument(collection, id)) as unknown as Saved
  const waiting = async (): Promise<PendingChanges | null> =>
    data<{ pending: PendingChanges | null }>(await send('GET', `${page}/pending`)).pending
  const prepare = (content: Saved, token = writer): Promise<HttpResponse> => send('PUT', `${page}/pending`, { data: content }, token)
  const apply = (body?: unknown, token = admin): Promise<HttpResponse> => send('POST', `${page}/pending/apply`, body, token)

  beforeEach(async () => {
    storage = await openStorage()
    core = newCore(storage, [schema('pages', { pendingChanges: true }), schema('posts')])
    routes = new TrokkyRoutes({ core, basePath: '/api', authentication: { enabled: true } })
    admin = await signUp('marie', 'admin')
    writer = await signUp('tom', 'writer')
    await publish({ title: 'Home', body: 'live text', slug: 'home' })
  })
  afterEach(() => storage.dispose())

  it('should keep what the site shows until the changes are applied', async () => {
    const response = await prepare({ title: 'New home' })
    expect(response.status).toBe(200)
    expect(data(response)).toMatchObject({
      pending: { collection: 'pages', documentId: 'home', data: { title: 'New home', body: 'live text', slug: 'home' }, updatedBy: 'tom', revision: expect.any(String) },
    })
    // Every way a site can read
    expect(await live()).toMatchObject({ title: 'Home', _revision: 1 })
    expect(JSON.stringify(await core.listDocuments('pages'))).not.toContain('New home')
    expect(JSON.stringify((await send('GET', page)).body)).not.toContain('New home')
    expect(JSON.stringify((await search('New')).body)).not.toContain('New home')
    expect(JSON.stringify((await search('Home')).body)).toContain('Home')
    expect((await send('GET', `/collections/${PENDING_COLLECTION}`)).status).not.toBe(200)

    const applied = await apply({ revision: data<{ pending: PendingChanges }>(response).pending.revision })
    expect(applied.status).toBe(200)
    expect(await live()).toMatchObject({ title: 'New home', body: 'live text', _status: 'published', _revision: 2 })
    expect(await waiting()).toBeNull()
    expect(message(await apply())).toBe('There are no changes to apply')
  })

  it('should add up saves, and empty a field with null', async () => {
    await prepare({ title: 'New home' })
    await prepare({ body: null })
    expect(await waiting()).toMatchObject({ data: { title: 'New home', body: null }, baseRevision: 1 })
    await apply()
    expect((await live()).body ?? null).toBeNull()
  })

  it('should drop the changes when discarded', async () => {
    await prepare({ title: 'New home' })
    expect(data(await send('DELETE', `${page}/pending`, undefined, writer))).toEqual({ discarded: true })
    expect(data(await send('DELETE', `${page}/pending`))).toEqual({ discarded: false })
    expect(await waiting()).toBeNull()
    expect((await live()).title).toBe('Home')
  })

  it('should let someone without the publish right prepare only', async () => {
    await prepare({ title: 'New home' })
    expect((await apply(undefined, writer)).status).toBe(403)
    // Nor around it: a direct save, a create over the same id, a status that comes along
    expect((await send('PUT', page, { data: { title: 'Direct' } }, writer)).status).toBe(403)
    expect((await send('POST', '/collections/pages', { id: 'home', data: { title: 'Over', _status: 'published' } }, writer)).status).toBe(403)
    await prepare({ title: 'New home', _status: 'draft', _revision: 99, id: 'other' })
    expect((await waiting())?.data).toEqual({ title: 'New home', body: 'live text', slug: 'home' })
    expect(await live()).toMatchObject({ title: 'Home', _status: 'published' })
    // A draft stays theirs to edit
    await core.saveDocument('pages', { id: 'draft', title: 'Draft' })
    expect((await send('PUT', '/collections/pages/draft', { data: { title: 'Edited' } }, writer)).status).toBe(200)
  })

  it('should show the changes only to those who can edit the document', async () => {
    await prepare({ title: 'New home' })
    const viewer = await signUp('vera', 'viewer')
    const elsewhere = await signUp('paul', 'viewer', ['posts:read', 'posts:write'])
    const blind = await signUp('bea', 'viewer', ['pages:write', 'pages:publish'])
    for (const token of [viewer, elsewhere, blind]) {
      for (const [method, route] of [['GET', ''], ['PUT', ''], ['DELETE', ''], ['POST', '/apply']]) {
        expect((await send(method, `${page}/pending${route}`, { data: { title: 'x' } }, token)).status).toBe(403)
      }
      expect(data(await send('GET', '/pending', undefined, token))).toEqual({ pending: [] })
    }
    expect((await send('GET', '/pending', undefined, '')).status).toBe(401)
    expect((await send('GET', `${page}/pending`, undefined, '')).status).toBe(401)

    const { pending } = data<{ pending: Saved[] }>(await send('GET', '/pending', undefined, writer))
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ collection: 'pages', documentId: 'home', updatedBy: 'tom', title: 'New home' })
    expect(pending[0]).not.toHaveProperty('data')

    await publish({ title: 'Second' }, 'pages', 'second')
    await send('PUT', '/collections/pages/second/pending', { data: { title: 'Later' } }, writer)
    const titles = data<{ pending: Saved[] }>(await send('GET', '/pending')).pending.map(({ title }) => title)
    expect(titles).toEqual(['Later', 'New home'])
    // A type that no longer has the option
    expect(await newCore(storage, [schema('pages')]).pendingChanges.list()).toEqual([])
  })

  it('should not apply over a version nobody compared with, unless told to', async () => {
    await prepare({ title: 'New home' })
    await send('PUT', page, { data: { body: 'corrected live' } })
    // Saving again does not hide it
    await prepare({ title: 'Newer home' })
    const refused = await apply()
    expect([refused.status, message(refused)]).toEqual([409, 'The published version changed since these changes were started'])
    expect(await live()).toMatchObject({ title: 'Home', body: 'corrected live' })
    expect((await apply({ force: true })).status).toBe(200)
    expect(await live()).toMatchObject({ title: 'Newer home', body: 'live text' })
  })

  it('should not apply something else than what was looked at', async () => {
    await prepare({ title: 'Reviewed' })
    const reviewed = (await waiting())?.revision
    await prepare({ title: 'Changed after the review' })
    expect((await apply({ revision: reviewed, force: true })).status).toBe(409)
    // Nor by starting over
    await send('DELETE', `${page}/pending`, undefined, writer)
    await prepare({ title: 'Never seen' })
    expect((await apply({ revision: reviewed, force: true })).status).toBe(409)
    expect((await live()).title).toBe('Home')
    for (const body of [{ revision: 2 }, { force: 'true' }]) expect((await apply(body)).status).toBe(400)
    expect((await apply({ revision: (await waiting())?.revision })).status).toBe(200)
  })

  it('should not replace what someone else saved meanwhile, when told what the person started from', async () => {
    const save = (title: string, revision: unknown): Promise<HttpResponse> =>
      send('PUT', `${page}/pending`, { data: { title }, revision }, writer)
    expect((await save('First', null)).status).toBe(200)
    const refused = await save('Second', null)
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: { code: 'CONFLICT' } })
    expect((await waiting())?.data.title).toBe('First')
    expect((await save('Third', (await waiting())?.revision)).status).toBe(200)
    expect((await save('Fourth', 3)).status).toBe(400)
  })

  it('should keep nothing waiting when the content is what is published', async () => {
    expect(data(await prepare({}))).toEqual({ pending: null })
    expect(data(await prepare({ title: 'Home', _type: 'pages' }))).toEqual({ pending: null })
    await prepare({ title: 'New home' })
    expect(data(await prepare({ title: 'Home' }))).toEqual({ pending: null })
    // A value inside another, a field that was never set, one that goes
    await send('PUT', page, { data: { extra: { deep: [1] } } })
    expect(data(await prepare({ extra: { deep: [1] }, unset: null }))).toEqual({ pending: null })
    for (const change of [{ extra: { deep: [2] } }, { unset: 'now' }, { body: null }]) {
      expect(data<{ pending: unknown }>(await prepare(change)).pending).not.toBeNull()
      await send('DELETE', `${page}/pending`)
    }
    expect(await waiting()).toBeNull()
  })

  const slowApply = (): Promise<unknown> => core.pendingChanges.apply('pages', 'home', undefined, {}, async content => {
    await new Promise(resolve => setTimeout(resolve, 60))
    return content
  })

  it('should not bring back a document deleted or unpublished while its changes are applied', async () => {
    await prepare({ title: 'First' })
    let applying = slowApply()
    await core.saveDocument('pages', { id: 'home', title: 'Taken down', slug: 'home', _status: 'draft' } as never)
    await applying
    expect((await live())._status).toBe('draft')

    await publish({ title: 'Home', slug: 'home' })
    await prepare({ title: 'First' })
    applying = slowApply()
    await core.deleteDocument('pages', 'home')
    await applying
    expect(await core.getDocument('pages', 'home')).toBeNull()
  })

  it('should let work on a document start more work on it', async () => {
    await prepare({ title: 'First' })
    await core.pendingChanges.oneAtATime('pages', 'home', () => core.deleteDocument('pages', 'home'))
    expect(await waiting()).toBeNull()
  })

  it('should not wait forever for work that never ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      void core.pendingChanges.oneAtATime('pages', 'home', () => new Promise(() => undefined))
      const next = core.pendingChanges.oneAtATime('pages', 'home', async () => 'done')
      let started = false
      void next.then(() => { started = true })
      await vi.advanceTimersByTimeAsync(9_000)
      expect(started).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await next).toBe('done')
    } finally {
      vi.useRealTimers()
    }
  })

  it('should not unpublish a document that got changes while it waited its turn', async () => {
    const preparing = prepare({ title: 'First' })
    const unpublishing = send('PUT', page, { data: { _status: 'draft' } })
    const statuses = [(await preparing).status, (await unpublishing).status]
    // Whichever came first, the other was refused
    expect([[200, 409], [400, 200]]).toContainEqual(statuses)
  })

  it('should keep changes another process saved while these were applied', async () => {
    await prepare({ title: 'First' })
    const other = newCore(storage, [schema('pages', { pendingChanges: true })])
    await core.pendingChanges.apply('pages', 'home', undefined, {}, async content => {
      await other.pendingChanges.save('pages', 'home', async current => ({ ...current, title: 'Second' }))
      return content
    })
    expect((await live()).title).toBe('First')
    expect((await waiting())?.data.title).toBe('Second')
  })

  it('should keep changes saved while others were applied', async () => {
    await prepare({ title: 'First' })
    const applying = slowApply()
    const second = prepare({ title: 'Second' })
    await applying
    expect((await second).status).toBe(200)
    expect((await live()).title).toBe('First')
    // Nothing is left of the turns taken
    expect((core.pendingChanges as unknown as { running: Map<string, unknown> }).running.size).toBe(0)
    expect((await waiting())?.data.title).toBe('Second')
  })

  it('should refuse content the schema does not accept, and a slug keeps its own', async () => {
    expect((await prepare({ title: null })).status).toBe(400)
    await publish({ title: 'Taken', slug: 'taken' }, 'pages', 'third')
    await prepare({ slug: 'taken' })
    expect((await waiting())?.data.slug).toBe('taken-2')
    expect((await prepare({ title: 'New home', slug: 'fresh' })).status).toBe(200)
    await publish({ title: 'Newcomer', slug: 'fresh' }, 'pages', 'second')
    await apply()
    expect((await live()).slug).toBe('fresh-2')
  })

  it('should ask what to do with the changes before unpublishing, and drop them on delete', async () => {
    await prepare({ title: 'New home' })
    expect((await send('PUT', page, { data: { _status: 'draft' } })).status).toBe(409)
    expect((await send('POST', '/collections/pages', { id: 'home', data: { title: 'Over', _status: 'draft' } })).status).toBe(409)
    expect((await send('POST', '/collections/pages', { id: 'home', data: { title: 'Home', slug: 'home', _status: 'published' } })).status).toBe(201)
    expect((await live())._status).toBe('published')

    // Also when the option is off at that moment
    const off = newCore(storage, [schema('pages')])
    await off.deleteDocument('pages', 'home')
    await publish({ title: 'Back', slug: 'back' })
    expect(await waiting()).toBeNull()

    await prepare({ title: 'Again' })
    expect((await send('DELETE', page)).status).toBe(200)
    await publish({ title: 'Another', slug: 'another' })
    expect(await waiting()).toBeNull()

    await send('PUT', page, { data: { _status: 'draft' } })
    expect((await prepare({ title: 'x' })).status).toBe(400)
    expect((await send('PUT', '/collections/pages/none/pending', { data: { title: 'x' } })).status).toBe(404)
  })

  it('should change nothing for a collection that does not ask for it', async () => {
    await publish({ title: 'Post' }, 'posts', 'one')
    expect((await send('PUT', '/collections/posts/one', { data: { title: 'Direct' } }, writer)).status).toBe(200)
    expect((await live('one', 'posts')).title).toBe('Direct')
    expect((await send('PUT', '/collections/posts/one/pending', { data: { title: 'x' } })).status).toBe(400)
  })

  it.skipIf(name === 'Cloudflare D1')('should record who prepared and who applied, and let a restored version wait too', async () => {
    await send('PUT', page, { data: { title: 'Second' } })
    await prepare({ title: 'Third' })
    await apply()
    const history = async (): Promise<AuditLog[]> => data<{ auditLogs: AuditLog[] }>(await send('GET', '/audit-logs/documents/home')).auditLogs
    const [published] = await history()
    expect(published).toMatchObject({ operation: 'publish', actorUsername: 'marie', metadata: { preparedBy: 'tom' } })

    const restore = (body: Saved): Promise<HttpResponse> => send('POST', `${page}/restore`, { auditId: published.id, version: 'before', ...body }, writer)
    await prepare({ body: 'waiting text' })
    expect(data(await restore({ dryRun: true }))).toMatchObject({ before: { title: 'Third', body: 'waiting text' }, after: { title: 'Second' } })
    expect(data(await restore({}))).toMatchObject({ pending: { data: { title: 'Second' } } })
    expect((await live()).title).toBe('Third')
    expect(await history()).toHaveLength(2)

    // A draft is restored directly
    await send('DELETE', `${page}/pending`)
    await send('PUT', page, { data: { _status: 'draft' } })
    expect(data(await restore({}))).toMatchObject({ document: { title: 'Second', _status: 'draft' } })
  })

  it('should refuse a schema with the name it stores under', () => {
    expect(() => newCore(storage, [schema(PENDING_COLLECTION)])).toThrow('keeps pending changes')
  })
})
