/**
 * Ending sessions, and limits on guessing passwords and codes, through the real routes and engine
 * on each storage a site can use. Postgres is skipped when no server answers, as in the
 * conformance suite.
 */
import { randomBytes } from 'crypto'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { Miniflare } from 'miniflare'
import { Pool } from 'pg'
import type { D1Database } from '@cloudflare/workers-types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CloudflareD1Adapter } from '../../adapters/cloudflare-d1/cloudflare-d1-adapter.js'
import { D1RateLimitStore } from '../../adapters/cloudflare-d1/rate-limit-store.js'
import { FilesystemDataAdapter } from '../../adapters/filesystem-data/filesystem-data-adapter.js'
import { PostgresDataAdapter } from '../../adapters/postgres-data/postgres-data-adapter.js'
import { RateLimiter } from '../../core/security/rate-limiter.js'
import { TOTPService } from '../../core/security/mfa/index.js'
import { WebCryptoAdapter } from '../../core/crypto/webcrypto-adapter.js'
import { TrokkyCore, type DataStorageAdapter } from '../../core/index.js'
import { TrokkyRoutes } from '../../routes/index.js'
import type { HttpResponse } from '../../types/http.js'
import type { TrokkyConfig } from '../../core/types/index.js'
import { MemoryMediaAdapter, TEST_JWT_SECRET, createMockRequest, executeRoute, testSchemas } from '../helpers/test-helpers.js'

const PG_URL = process.env.TROKKY_TEST_POSTGRES_URL ?? 'postgres://trokky:trokky@localhost:5434/postgres'
const PASSWORD = 'Correct-horse-9-battery'
const NEW_PASSWORD = 'Another-horse-7-staple'

interface Storage {
  adapter: DataStorageAdapter
  rateLimiter?: RateLimiter
  dispose: () => Promise<void>
}

async function filesystem(): Promise<Storage> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-sessions-'))
  const adapter = new FilesystemDataAdapter({
    contentDir: path.join(root, 'content'),
    usersDir: path.join(root, 'users'),
    tokensDir: path.join(root, 'tokens'),
    webhooksDir: path.join(root, 'webhooks'),
    settingsDir: path.join(root, 'settings'),
    authFlowStateDir: path.join(root, 'auth-flow-state'),
    silent: true,
  })
  return { adapter, dispose: () => fs.remove(root) }
}

async function d1(): Promise<Storage> {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch: () => new Response(null, { status: 204 }) }',
    d1Databases: { DB: `sessions-${randomBytes(6).toString('hex')}` },
  })
  const database = (await mf.getD1Database('DB')) as unknown as D1Database
  return {
    adapter: new CloudflareD1Adapter({ database, autoMigrate: true }),
    rateLimiter: new RateLimiter({ store: new D1RateLimitStore({ database }), leaseSize: 10 }),
    dispose: () => mf.dispose(),
  }
}

async function postgres(): Promise<Storage> {
  const tablePrefix = `sec_${randomBytes(4).toString('hex')}_`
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

async function postgresAnswers(): Promise<boolean> {
  const pool = new Pool({ connectionString: PG_URL, connectionTimeoutMillis: 2000 })
  try {
    await pool.query('SELECT 1')
    return true
  } catch {
    return false
  } finally {
    await pool.end().catch(() => undefined)
  }
}

const storages: Array<[string, () => Promise<Storage>]> = [
  ['filesystem', filesystem],
  ['Cloudflare D1', d1],
  ...((await postgresAnswers()) ? [['Postgres', postgres] as [string, () => Promise<Storage>]] : []),
]

interface Tokens {
  token: string
  refreshToken: string
}

describe.each(storages)('sessions and guessing limits on %s', (_name, openStorage) => {
  let storage: Storage
  let core: TrokkyCore
  let routes: TrokkyRoutes
  let userId: string

  /** The code in the last email the core asked to send */
  const emailedCodes = (engine: TrokkyCore): string[] => {
    const codes: string[] = []
    vi.spyOn(engine.getEventBus(), 'emitEvent').mockImplementation(async (event) => {
      const { otpCode } = event.data as { otpCode?: string }
      if (otpCode) codes.push(otpCode)
      return 'event'
    })
    return codes
  }

  const newCore = (security?: TrokkyConfig['security'], enableEvents = false): TrokkyCore =>
    new TrokkyCore(
      { storage: { adapter: 'test', options: {} }, schemas: testSchemas, security },
      { data: storage.adapter, media: new MemoryMediaAdapter() },
      {
        jwtSecret: TEST_JWT_SECRET,
        enableEvents,
        cryptoAdapter: new WebCryptoAdapter({ pbkdf2Iterations: 1000 }),
        rateLimiter: storage.rateLimiter,
      }
    )

  const newRoutes = (engine: TrokkyCore): TrokkyRoutes =>
    new TrokkyRoutes({ core: engine, basePath: '/api', authentication: { enabled: true } })

  beforeEach(async () => {
    // Only the clock: mid-window, so that no limit resets in the middle of a test. Tomorrow, because
    // Postgres judges what has expired by its own clock
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${tomorrow}T10:05:10Z`) })
    storage = await openStorage()
    core = newCore()
    routes = newRoutes(core)
    userId = (await core.createUser({
      username: 'marie', email: 'marie@example.com', password: PASSWORD, firstName: 'Marie', lastName: 'K', role: 'admin',
    })).id
  })

  afterEach(async () => {
    vi.useRealTimers()
    await storage.dispose()
  })

  const send = (
    route: string,
    body?: unknown,
    { token, ip = '203.0.113.1', method = 'POST', to = routes }: { token?: string; ip?: string; method?: string; to?: TrokkyRoutes } = {}
  ): Promise<HttpResponse> =>
    executeRoute(to, {
      ...createMockRequest({
        method, path: `/api${route}`, body, headers: token ? { authorization: `Bearer ${token}` } : {},
      }),
      ip,
    })

  const data = <T>(response: HttpResponse): T => (response.body as { data: T }).data

  const signIn = async (password = PASSWORD, extra: Record<string, unknown> = {}): Promise<Tokens> => {
    const response = await send('/auth/login', { username: 'marie', password, ...extra })
    expect(response.status).toBe(200)
    return data<Tokens>(response)
  }
  const works = async ({ token }: { token: string }): Promise<boolean> => {
    const { status } = await send('/users', undefined, { token, method: 'GET' })
    expect([200, 401]).toContain(status)
    return status === 200
  }
  const renews = async ({ refreshToken }: Tokens): Promise<Tokens | null> => {
    const response = await send('/auth/refresh', { refreshToken })
    return response.status === 200 ? data<Tokens>(response) : null
  }

  describe('sessions', () => {
    it('should end every session when the password is changed, and keep the person changing it signed in', async () => {
      const [here, stolen] = [await signIn(PASSWORD, { rememberMe: true }), await signIn()]
      const response = await send('/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, { token: here.token })
      expect(response.status).toBe(200)

      for (const old of [here, stolen]) {
        expect(await works(old)).toBe(false)
        expect(await renews(old)).toBeNull()
      }
      const next = data<Tokens>(response)
      expect(await works(next)).toBe(true)
      expect(await renews(next)).not.toBeNull()
      const claims = JSON.parse(Buffer.from(next.token.split('.')[1], 'base64url').toString())
      expect(claims.rememberMe).toBe(true)
    })

    it('should end every session when an admin sets the password or a reset does', async () => {
      const session = await signIn()
      await core.updateUser(userId, { password: NEW_PASSWORD })
      expect(await works(session)).toBe(false)

      const second = await signIn(NEW_PASSWORD)
      await core.updateUser(userId, { passwordHash: await core.hashPassword(PASSWORD) })
      expect(await works(second)).toBe(false)
      expect(await renews(second)).toBeNull()
    })

    it('should not undo a reset that lands while the password is being changed', async () => {
      const session = await signIn()
      const hash = core.hashPassword.bind(core)
      const RESET = 'Reset-horse-5-paper'
      vi.spyOn(core, 'hashPassword').mockImplementationOnce(async (password) => {
        await core.updateUser(userId, { password: RESET })
        return hash(password)
      })
      const response = await send('/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, { token: session.token })
      expect(response.status).toBe(409)
      expect((response.body as { data?: unknown }).data).toBeUndefined()
      await signIn(RESET)
    })

    it('should answer the same for an adapter without a conditional write', async () => {
      const user = (await core.getUser(userId))!
      ;(storage.adapter as { saveUserIf?: unknown }).saveUserIf = undefined
      await core.updateUser(userId, { password: NEW_PASSWORD })
      expect(await core.replacePassword(user, await core.hashPassword('Late-horse-1-lamp'))).toBeNull()
      expect(await core.replacePassword((await core.getUser(userId))!, await core.hashPassword(PASSWORD))).not.toBeNull()
      await signIn(PASSWORD)
    })

    it('should not count right answers when the password is asked again', async () => {
      const user = (await core.getUser(userId))!
      for (let i = 0; i < 12; i++) expect(await core.confirmPassword(user, PASSWORD)).toBe(true)
    })

    it('should limit reset links tried from one address', async () => {
      const to = newRoutes(newCore({ rateLimitEnabled: true }))
      const attempt = (i: number, ip: string): Promise<HttpResponse> =>
        send('/auth/reset-password', { token: `${i}-not-a-real-reset-token-at-all`, newPassword: NEW_PASSWORD }, { to, ip })
      for (let i = 0; i < 20; i++) expect((await attempt(i, '198.51.100.9')).status).toBe(400)
      expect((await attempt(20, '198.51.100.9')).status).toBe(429)
      expect((await attempt(21, '198.51.100.10')).status).toBe(400)

      // Checking a link and using it look the same thing up, and share the budget
      const check = (ip: string): Promise<HttpResponse> => send('/auth/verify-reset-token', { token: 'not-a-real-token' }, { to, ip })
      const refused = await check('198.51.100.9')
      expect(refused.status).toBe(429)
      expect(refused.headers['Retry-After']).toBeDefined()
      for (let i = 0; i < 19; i++) expect((await check('198.51.100.10')).status).toBe(200)
      expect((await attempt(22, '198.51.100.10')).status).toBe(429)
    }, 30_000)

    it('should limit guesses at the password behind an open session, wherever it is asked', async () => {
      const { token } = await signIn()
      const ask = (route: string, body: unknown): Promise<HttpResponse> => executeRoute(routes, {
        ...createMockRequest({ method: 'POST', path: `/api/auth/${route}`, headers: { authorization: `Bearer ${token}` }, body }),
        user: { id: userId } as never,
      })
      const wrong = { password: 'Wrong-password-1' }
      for (let i = 0; i < 4; i++) {
        expect((await ask('change-password', { currentPassword: 'Wrong-password-1', newPassword: NEW_PASSWORD })).status).toBe(400)
      }
      for (let i = 0; i < 3; i++) expect((await ask('mfa/disable-all', wrong)).status).toBe(400)
      for (let i = 0; i < 3; i++) expect((await ask('mfa/backup-codes/regenerate', wrong)).status).toBe(400)
      expect((await ask('mfa/disable-all', { password: PASSWORD })).status).toBe(429)
      expect((await ask('mfa/disable', { method: 'totp', password: PASSWORD })).status).toBe(429)
      expect((await ask('mfa/backup-codes/regenerate', { password: PASSWORD })).status).toBe(429)
      expect((await ask('change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(429)
    }, 30_000)

    it('should keep sessions when anything but the password changes', async () => {
      const session = await signIn()
      await core.updateUser(userId, { firstName: 'Marie-Anne', preferences: {} })
      expect(await works(session)).toBe(true)
    })

    it.each(['access', 'refresh'] as const)('should end a session and its renewals when signed out with the %s token', async (which) => {
      const [session, other] = [await signIn(), await signIn()]
      const renewed = (await renews(session))!
      const response = which === 'access'
        ? await send('/auth/logout', undefined, { token: renewed.token })
        : await send('/auth/logout', { refreshToken: renewed.refreshToken })
      expect(response.status).toBe(200)

      for (const ended of [session, renewed]) {
        expect(await works(ended)).toBe(false)
        expect(await renews(ended)).toBeNull()
      }
      expect(await works(other)).toBe(true)
      // Another process, or this one after a restart, knows it too
      const response2 = await send('/users', undefined, { token: session.token, method: 'GET', to: newRoutes(newCore()) })
      expect(response2.status).toBe(401)
    })

    it('should keep a session ended for as long as its refresh token would last', async () => {
      const session = await signIn(PASSWORD, { rememberMe: true })
      await send('/auth/logout', undefined, { token: session.token })
      vi.setSystemTime(Date.now() + 29.9 * 24 * 60 * 60 * 1000)
      expect(await renews(session)).toBeNull()
    })

    it('should keep a session ended that was started when tokens lasted longer', async () => {
      const long = newRoutes(newCore({ tokens: { accessTokenTtl: '2h', refreshTokenTtl: '60d' } }))
      const session = data<Tokens>(await send('/auth/login', { username: 'marie', password: PASSWORD }, { to: long }))
      const renewed = data<Tokens>(await send('/auth/refresh', { refreshToken: session.refreshToken }))
      // Signed out with the short access token alone, on default settings
      expect((await send('/auth/logout', undefined, { token: renewed.token })).status).toBe(200)
      vi.setSystemTime(Date.now() + 59 * 24 * 60 * 60 * 1000)
      expect(await renews(session)).toBeNull()
    })

    it('should stay signed out when the session id is presented as another kind of sign-in', async () => {
      const session = data<Tokens>(await send('/auth/login', { username: 'marie', password: PASSWORD }))
      expect((await send('/auth/logout', undefined, { token: session.token })).status).toBe(200)
      const { sid } = JSON.parse(Buffer.from(session.token.split('.')[1], 'base64url').toString()) as { sid: string }
      for (const kind of ['oauth', 'passkey', 'mfa_challenge', 'oauth2_code', 'oauth2_device'] as const) {
        expect(await storage.adapter.consumeAuthFlowState!(sid, kind)).toBeNull()
      }
      expect(await core.verifyAuthToken(session.token)).toBeNull()
      expect(await renews(session)).toBeNull()
    })

    it('should not shorten how long a session is remembered as ended', async () => {
      const crypto = new WebCryptoAdapter()
      const claims = { userId, username: 'marie', role: 'admin', permissions: [], sid: 'f'.repeat(32) }
      const [long, short] = await Promise.all([90, 1].map((days) => crypto.generateJWT(
        { ...claims, sml: days * 24 * 60 * 60 * 1000 }, TEST_JWT_SECRET, { expiresIn: '1h' }
      )))
      await core.revokeSession(long)
      await core.revokeSession(short)
      const state = await storage.adapter.getAuthFlowState!(claims.sid, 'session_revoked')
      expect(new Date(state!.expiresAt).getTime()).toBeGreaterThan(Date.now() + 89 * 24 * 60 * 60 * 1000)
    })

    it('should answer a sign-out without a usable token, and refuse a token from before sessions could end', async () => {
      expect((await send('/auth/logout')).status).toBe(200)
      expect((await send('/auth/logout', { refreshToken: 'a.b.c' })).status).toBe(200)
      const old = await new WebCryptoAdapter().generateJWT(
        { userId, username: 'marie', role: 'admin', permissions: [] }, TEST_JWT_SECRET, { expiresIn: '7d' }
      )
      expect(await works({ token: old })).toBe(false)
    })

    it('should not answer from the token alone when the user cannot be read', async () => {
      const { token, refreshToken } = await signIn()
      const getUser = vi.spyOn(storage.adapter, 'getUser').mockRejectedValue(new Error('storage is down'))
      await expect(core.verifyAuthToken(token)).rejects.toThrow('storage is down')
      // Nor sign the person out: 401 would
      expect((await send('/auth/refresh', { refreshToken })).status).toBe(500)
      getUser.mockRestore()
      expect(await works({ token })).toBe(true)
    })

    it('should not reveal the password hash or its fingerprint key in a token', async () => {
      const { token } = await signIn()
      const claims = Buffer.from(token.split('.')[1], 'base64url').toString()
      expect(claims).not.toContain((await core.getUser(userId))!.passwordHash)
    })
  })

  describe('sign-in attempts', () => {
    const fail = (ip: string, username = 'marie'): Promise<HttpResponse> =>
      send('/auth/login', { username, password: 'Wrong-password-1' }, { ip })

    it('should stop guesses at one account from one address without locking the account for others', async () => {
      for (let i = 0; i < 10; i++) expect((await fail('198.51.100.7')).status).toBe(401)
      const refused = await fail('198.51.100.7', ' MARIE'.trim())
      expect(refused.status).toBe(429)
      expect(Number(refused.headers['Retry-After'])).toBeGreaterThan(0)
      // The right password does not get through either: that would confirm it
      expect((await send('/auth/login', { username: 'marie', password: PASSWORD }, { ip: '198.51.100.7' })).status).toBe(429)
      // The owner, elsewhere
      expect((await send('/auth/login', { username: 'marie', password: PASSWORD }, { ip: '203.0.113.9' })).status).toBe(200)
      vi.setSystemTime(Date.now() + 15 * 60 * 1000)
      expect((await send('/auth/login', { username: 'marie', password: PASSWORD }, { ip: '198.51.100.7' })).status).toBe(200)
    })

    it('should stop guesses spread over many accounts, and over the addresses of one IPv6 network', async () => {
      for (let i = 0; i < 50; i++) expect((await fail(`2001:db8:1:2::${i.toString(16)}`, `user${i}`)).status).toBe(401)
      expect((await fail('2001:db8:1:2:ffff::1', 'someone')).status).toBe(429)
      expect((await fail('2001:db8:1:3::1', 'someone')).status).toBe(401)
    }, 30_000)

    it('should answer a storage failure as one, and not count it', async () => {
      const getUser = vi.spyOn(storage.adapter, 'getUserByUsername').mockRejectedValue(new Error('storage is down'))
      for (let i = 0; i < 12; i++) {
        expect((await send('/auth/login', { username: 'marie', password: PASSWORD })).status).toBe(500)
      }
      getUser.mockRestore()
      await signIn()
    })

    it('should answer a claim that succeeded as one, even when signing in after it fails', async () => {
      await core.deleteUser(userId)
      vi.spyOn(core, 'authenticateUser').mockRejectedValueOnce(new Error('storage is down'))
      const response = await send('/auth/claim', { username: 'owner', email: 'owner@example.com', password: PASSWORD })
      expect(response.status).toBe(200)
      expect(data<{ claimed: boolean }>(response).claimed).toBe(true)
      expect(await core.getUserByUsername('owner')).not.toBeNull()
    })

    it('should sign in with the email as well as the username', async () => {
      for (const login of ['marie', ' marie ', 'marie@example.com', ' marie@example.com', 'Marie@Example.com']) {
        const response = await send('/auth/login', { username: login, password: PASSWORD })
        expect([login, response.status]).toEqual([login, 200])
        expect(data<{ user: { username: string } }>(response).user.username).toBe('marie')
      }
      await core.createUser({
        username: 'paul', email: 'Paul.K@Example.com', password: NEW_PASSWORD, firstName: 'Paul', lastName: 'K', role: 'viewer',
      })
      for (const login of ['Paul.K@Example.com', 'paul.k@example.com', 'PAUL.K@EXAMPLE.COM']) {
        expect([login, (await send('/auth/login', { username: login, password: NEW_PASSWORD })).status]).toEqual([login, 200])
      }
      await expect(core.createUser({
        username: 'paul2', email: 'paul.k@example.com', password: NEW_PASSWORD, firstName: 'Paul', lastName: 'K', role: 'viewer',
      })).rejects.toThrow()
      // One person's email never opens another's account
      expect((await send('/auth/login', { username: 'marie@example.com', password: NEW_PASSWORD })).status).toBe(401)
    }, 30_000)

    it('should answer the same for an email nobody has, a wrong password and a closed account', async () => {
      const verify = vi.spyOn(WebCryptoAdapter.prototype, 'verifyPassword')
      const hash = vi.spyOn(WebCryptoAdapter.prototype, 'hashPassword')
      const answer = async (login: string): Promise<unknown> => {
        verify.mockClear()
        hash.mockClear()
        const { status, body } = await fail('198.51.100.9', login)
        return { status, body, passwordsChecked: verify.mock.calls.length + hash.mock.calls.length }
      }
      const wrongPassword = await answer('marie@example.com')
      expect(wrongPassword).toMatchObject({ status: 401, passwordsChecked: 1 })
      expect(await answer('nobody@example.com')).toEqual(wrongPassword)
      expect(await answer('nobody')).toEqual(wrongPassword)
      await core.updateUser(userId, { isActive: false })
      expect(await answer('marie@example.com')).toEqual(wrongPassword)
      verify.mockRestore()
      hash.mockRestore()
    })

    it('should tell apart accounts whose emails differ only by capitals', async () => {
      vi.setSystemTime(Date.now() + 1000)
      const twin = await core.createUser({
        username: 'twin', email: 'twin@example.com', password: NEW_PASSWORD, firstName: 'T', lastName: 'W', role: 'viewer',
      })
      await storage.adapter.saveUser(twin.id, { email: 'MARIE@example.com' })
      const status = async (username: string, password: string): Promise<number> =>
        (await send('/auth/login', { username, password })).status
      expect(await status('marie@example.com', PASSWORD)).toBe(200)
      expect(await status('MARIE@example.com', NEW_PASSWORD)).toBe(200)
      expect(await status('marie@example.com', NEW_PASSWORD)).toBe(401)
      // Any other spelling is the oldest account's, and nobody new can have it
      expect(await status('Marie@example.com', PASSWORD)).toBe(200)
      expect(await status('Marie@example.com', NEW_PASSWORD)).toBe(401)
      await expect(core.createUser({
        username: 'third', email: 'Marie@example.com', password: NEW_PASSWORD, firstName: 'T', lastName: 'D', role: 'viewer',
      })).rejects.toThrow()
    }, 30_000)

    it('should refuse to change an email to another account\'s, whatever the capitals', async () => {
      const other = await core.createUser({
        username: 'other', email: 'other@example.com', password: NEW_PASSWORD, firstName: 'O', lastName: 'R', role: 'viewer',
      })
      for (const email of ['marie@example.com', 'Marie@example.com']) {
        await expect(core.updateUser(other.id, { email })).rejects.toThrow('already used')
      }
      expect((await core.updateUser(other.id, { email: 'Other@Example.com' })).email).toBe('Other@Example.com')
      expect((await core.updateUser(other.id, { email: 'Other@Example.com', firstName: 'New' })).firstName).toBe('New')
      expect((await core.getUserByEmail('MARIE@EXAMPLE.COM'))?.id).toBe(userId)
    })

    it('should send a reset link however the email is written, to the address on file', async () => {
      const engine = newCore(undefined, true)
      const asked: Array<{ userId: string; email: string }> = []
      vi.spyOn(engine.getEventBus(), 'emitEvent').mockImplementation(async (event) => {
        const { user } = event.data as { user?: { id: string; email: string } }
        if (user) asked.push({ userId: user.id, email: user.email })
        return 'event'
      })
      expect((await send('/auth/request-reset', { email: ' Marie@Example.com' }, { to: newRoutes(engine) })).status).toBe(200)
      expect(asked).toEqual([{ userId, email: 'marie@example.com' }])
    })

    it('should compare accented letters the same way on every storage', async () => {
      await core.createUser({
        username: 'elodie', email: 'Élodie@Example.com', password: NEW_PASSWORD, firstName: 'E', lastName: 'L', role: 'viewer',
      })
      expect((await core.getUserByEmail('Élodie@example.COM'))?.username).toBe('elodie')
      expect(await core.getUserByEmail('élodie@example.com')).toBeNull()
    }, 30_000)

    it('should answer a password that is not text the same for everybody', async () => {
      for (const username of ['marie', 'marie@example.com', 'nobody@example.com', 'nobody']) {
        for (const password of [12345678, true, ['x'], { bad: true }]) {
          expect((await send('/auth/login', { username, password })).status).toBe(400)
        }
      }
    })

    it('should count the username and the email of an account apart', async () => {
      for (let i = 0; i < 10; i++) expect((await fail('198.51.100.11')).status).toBe(401)
      expect((await fail('198.51.100.11')).status).toBe(429)
      expect((await fail('198.51.100.11', 'marie@example.com')).status).toBe(401)
    }, 30_000)

    it('should refuse what is neither a username nor an email', async () => {
      for (const login of ['not an email@', 'a@b', 'two words', '', 7, { includes: 1 }, 'ma\u0000rie@example.com']) {
        const { status } = await send('/auth/login', { username: login, password: PASSWORD })
        expect([login, status]).toEqual([login, 400])
      }
    })

    it('should limit guesses made with the email, however it is written', async () => {
      const written = ['marie@example.com', 'MARIE@example.com', ' marie@Example.com ']
      for (let i = 0; i < 10; i++) expect((await fail('198.51.100.10', written[i % 3])).status).toBe(401)
      expect((await fail('198.51.100.10', 'marie@example.com')).status).toBe(429)
      expect((await send('/auth/login', { username: 'marie@example.com', password: PASSWORD }, { ip: '203.0.113.9' })).status).toBe(200)
    }, 30_000)

    it('should not count sign-ins that succeed', async () => {
      for (let i = 0; i < 15; i++) await signIn()
    }, 30_000)

    it('should not let parallel guesses through before the first one is judged', async () => {
      const answers = await Promise.all(Array.from({ length: 25 }, () => fail('198.51.100.8')))
      expect(answers.filter(({ status }) => status === 401)).toHaveLength(10)
    }, 30_000)

    it('should be off when rate limiting is turned off', async () => {
      const open = newRoutes(newCore({ rateLimitEnabled: false }))
      for (let i = 0; i < 12; i++) {
        expect((await send('/auth/login', { username: 'marie', password: 'Wrong-password-1' }, { to: open })).status).toBe(401)
      }
    }, 30_000)
  })

  describe('two-factor codes', () => {
    let secret: string
    let backupCodes: string[]
    const totp = new TOTPService({ issuer: 'test' }) as unknown as { generateTOTP(secret: string, step: number): string }
    const codeNow = (offset = 0): string => totp.generateTOTP(secret, Math.floor(Date.now() / 30_000) + offset)
    const wrongCode = (): string => {
      const valid = [-1, 0, 1].map(codeNow)
      return ['000000', '111111', '222222', '333333'].find((code) => !valid.includes(code))!
    }
    const nextCode = (): void => { vi.setSystemTime(Date.now() + 60_000) }

    beforeEach(async () => {
      secret = (await core.initializeTOTPSetup(userId)).secret
      backupCodes = (await core.verifyAndEnableTOTP(userId, codeNow())).backupCodes!
      nextCode()
    })

    const challenge = async (): Promise<string> => {
      const response = await send('/auth/login', { username: 'marie', password: PASSWORD })
      return data<{ mfaToken: string }>(response).mfaToken
    }
    const answer = (mfaToken: string, code: string, method = 'totp'): Promise<HttpResponse> =>
      send('/auth/mfa/verify', { mfaToken, code, method })
    const answerBackup = (mfaToken: string, code: string): Promise<HttpResponse> =>
      send('/auth/mfa/verify-backup', { mfaToken, code })

    it('should sign in with a right code, and use it up', async () => {
      const response = await answer(await challenge(), codeNow())
      expect(response.status).toBe(200)
      expect(await works(response.body as Tokens)).toBe(true)
      expect((await answer(await challenge(), codeNow())).status).toBe(401)
      nextCode()
      expect((await answer(await challenge(), codeNow())).status).toBe(200)
    })

    it('should not count right codes', async () => {
      for (const code of backupCodes) expect((await answerBackup(await challenge(), code)).status).toBe(200)
      // A code each half minute, so that all fall in one window
      for (let i = 0; i < 11; i++) {
        expect((await answer(await challenge(), codeNow())).status).toBe(200)
        vi.setSystemTime(Date.now() + 30_000)
      }
    }, 30_000)

    it('should open one session per challenge', async () => {
      const mfaToken = await challenge()
      expect((await answer(mfaToken, codeNow())).status).toBe(200)
      expect((await answerBackup(mfaToken, backupCodes[0])).status).toBe(401)

      const raced = await challenge()
      const answers = await Promise.all([answerBackup(raced, backupCodes[1]), answerBackup(raced, backupCodes[2])])
      expect(answers.filter(({ status }) => status === 200)).toHaveLength(1)
    })

    it('should use a backup code once, whichever route or how many at a time', async () => {
      const [a, b] = [await challenge(), await challenge()]
      const answers = await Promise.all([answerBackup(a, backupCodes[0]), answer(b, backupCodes[0], 'backup')])
      expect(answers.filter(({ status }) => status === 200)).toHaveLength(1)
      expect((await answerBackup(await challenge(), backupCodes[0])).status).toBe(401)
    })

    it('should not bring a used backup code back when two are used at once', async () => {
      const [a, b] = [await challenge(), await challenge()]
      const answers = await Promise.all([answerBackup(a, backupCodes[0]), answer(b, backupCodes[1], 'backup')])
      expect(answers.map(({ status }) => status)).toEqual([200, 200])
      expect((await core.getUser(userId))!.mfa!.backupCodes).toHaveLength(backupCodes.length - 2)
      vi.setSystemTime(Date.now() + 48 * 60 * 60 * 1000)
      expect((await answerBackup(await challenge(), backupCodes[0])).status).toBe(401)
      expect((await answerBackup(await challenge(), backupCodes[1])).status).toBe(401)
    })

    it('should give a backup code back when storage fails before it opened anything', async () => {
      const mfaToken = await challenge()
      const saveUser = vi.spyOn(storage.adapter, 'saveUser').mockRejectedValueOnce(new Error('storage is down'))
      expect((await answerBackup(mfaToken, backupCodes[0])).status).toBe(500)
      saveUser.mockRestore()
      expect((await answerBackup(mfaToken, backupCodes[0])).status).toBe(200)
      expect((await answerBackup(await challenge(), backupCodes[0])).status).toBe(401)
    })

    it('should keep a code spent when another process writes an older list back', async () => {
      const older = (await core.getUser(userId))!.mfa!
      expect((await answerBackup(await challenge(), backupCodes[0])).status).toBe(200)
      await core.updateUser(userId, { mfa: older })
      vi.setSystemTime(Date.now() + 48 * 60 * 60 * 1000)
      expect((await answerBackup(await challenge(), backupCodes[0])).status).toBe(401)
      expect((await answerBackup(await challenge(), backupCodes[1])).status).toBe(200)
    })

    it('should stop guesses across challenges, methods and addresses', async () => {
      for (let i = 0; i < 5; i++) expect((await answer(await challenge(), wrongCode())).status).toBe(401)
      for (let i = 0; i < 5; i++) expect((await answerBackup(await challenge(), 'AAAA-AAAA')).status).toBe(401)
      const refused = await answer(await challenge(), codeNow())
      expect(refused.status).toBe(429)
      expect(refused.headers['Retry-After']).toBeDefined()
      expect((await answerBackup(await challenge(), backupCodes[0])).status).toBe(429)

      vi.setSystemTime(Date.now() + 15 * 60 * 1000)
      expect((await answer(await challenge(), codeNow())).status).toBe(200)
    }, 30_000)

    it('should allow thirty wrong codes a day', async () => {
      for (let window = 0; window < 3; window++) {
        const mfaToken = await challenge()
        for (let i = 0; i < 10; i++) expect((await answer(mfaToken, wrongCode())).status).toBe(401)
        vi.setSystemTime(Date.now() + 15 * 60 * 1000)
      }
      expect((await answer(await challenge(), codeNow())).status).toBe(429)
      // Whoever was guessing had the password. A new one gives its owner a new count
      await core.updateUser(userId, { password: NEW_PASSWORD })
      const response = await send('/auth/login', { username: 'marie', password: NEW_PASSWORD })
      expect((await answer(data<{ mfaToken: string }>(response).mfaToken, codeNow())).status).toBe(200)
    }, 30_000)

    it('should limit codes even when rate limiting is turned off', async () => {
      const open = newRoutes(newCore({ rateLimitEnabled: false }))
      const mfaToken = await challenge()
      const statuses: number[] = []
      for (let i = 0; i < 11; i++) {
        statuses.push((await send('/auth/mfa/verify', { mfaToken, code: wrongCode(), method: 'totp' }, { to: open })).status)
      }
      expect(statuses).toEqual([...Array(10).fill(401), 429])
    }, 30_000)

    it('should refuse a challenge opened with the previous password', async () => {
      const mfaToken = await challenge()
      await core.updateUser(userId, { password: NEW_PASSWORD })
      expect((await answer(mfaToken, codeNow())).status).toBe(401)
    })
  })

  describe('enrolling a second factor at sign-in', () => {
    it('should not let a setup token replace a second factor that is already on', async () => {
      const setupTokenFor = async (): Promise<string> => (core as unknown as {
        generateMFASetupToken(user: unknown, methods: string[]): Promise<string>
      }).generateMFASetupToken(await core.getUser(userId), ['totp'])
      const setupToken = await setupTokenFor()
      const unspent = await setupTokenFor()
      const init = (setupToken: string): Promise<HttpResponse> => executeRoute(routes, createMockRequest({
        method: 'POST', path: '/api/auth/mfa/setup/totp', headers: { 'x-mfa-setup-token': setupToken },
      }))
      expect((await init(setupToken)).status).toBe(200)

      for (let i = 0; i < 10; i++) await expect(core.verifyAndEnableTOTP(userId, 'zzzzzz')).rejects.toThrow('Invalid TOTP code')
      await expect(core.verifyAndEnableTOTP(userId, 'zzzzzz')).rejects.toThrow('Too many wrong codes')
      vi.setSystemTime(Date.now() + 10 * 60 * 1000)

      const pending = (await core.getUser(userId))!.mfa!.methods.find(({ type }) => type === 'totp')!
      const service = new TOTPService({ issuer: 'test' }) as unknown as { generateTOTP(secret: string, step: number): string }
      const verified = await executeRoute(routes, createMockRequest({
        method: 'POST', path: '/api/auth/mfa/setup/totp/verify', headers: { 'x-mfa-setup-token': setupToken },
        body: { code: service.generateTOTP(pending.secret!, Math.floor(Date.now() / 30_000)) },
      }))
      expect(verified.status).toBe(200)

      expect((await init(setupToken)).status).toBe(401)
      expect((await init(unspent)).status).toBe(401)
      expect((await core.getUser(userId))!.mfa!.enabled).toBe(true)
      expect(await core.completeMFASetupAndLogin(setupToken)).toBeNull()
    })

    it('should enrol once when two right codes arrive together, with backup codes that work', async () => {
      const engine = newCore(undefined, true)
      const codes = emailedCodes(engine)
      await engine.initializeEmailOTPSetup(userId)
      const results = await Promise.allSettled([1, 2].map(() => engine.verifyAndEnableEmailOTP(userId, codes[0])))
      const enabled = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
      expect(enabled).toHaveLength(1)
      expect((await engine.verifyBackupCode(userId, enabled[0].backupCodes![0])).valid).toBe(true)
    })

    it('should use an emailed code once, across midnight and an older copy of the account written back', async () => {
      vi.setSystemTime(new Date(new Date().toISOString().slice(0, 10) + 'T23:58:00Z'))
      const engine = newCore(undefined, true)
      const codes = emailedCodes(engine)
      await engine.initializeEmailOTPSetup(userId)
      const pending = (await engine.getUser(userId))!
      await engine.verifyAndEnableEmailOTP(userId, codes[0])
      await engine.sendMFAEmailOTP(userId)
      const stored = (await engine.getUser(userId))!
      expect(await engine.verifyMFACode(userId, codes[1], 'email')).toBe(true)

      vi.setSystemTime(Date.now() + 4 * 60 * 1000)
      await engine.updateUser(userId, { preferences: stored.preferences })
      expect(await engine.verifyMFACode(userId, codes[1], 'email')).toBe(false)
      await engine.updateUser(userId, { preferences: pending.preferences })
      await expect(engine.verifyAndEnableEmailOTP(userId, codes[0])).rejects.toThrow('Invalid code')
    })

    it('should limit guesses at an emailed enrolment code, and the emails', async () => {
      const { token } = await signIn()
      const to = newRoutes(newCore({ rateLimitEnabled: true }))
      const enrol = (route = '', body?: unknown): Promise<HttpResponse> =>
        executeRoute(to, {
          ...createMockRequest({ method: 'POST', path: `/api/auth/mfa/setup/email${route}`, headers: { authorization: `Bearer ${token}` }, body }),
          user: { id: userId } as never,
        })
      const statuses: number[] = []
      for (let round = 0; round < 3; round++) {
        expect((await enrol()).status).toBe(200)
        for (let i = 0; i < 4; i++) statuses.push((await enrol('/verify', { code: 'zzzzzz' })).status)
      }
      expect(statuses).toEqual([...Array(10).fill(400), 429, 429])
      expect([(await enrol()).status, (await enrol()).status, (await enrol()).status]).toEqual([200, 200, 429])
    }, 30_000)
  })

  it('should limit password reset emails per address, whatever its case, and answer the same for unknown ones', async () => {
    const to = newRoutes(newCore({ rateLimitEnabled: true }))
    for (const email of ['marie@example.com', 'nobody@example.com']) {
      const statuses: number[] = []
      for (const typed of [email, email.toUpperCase(), email, email]) {
        statuses.push((await send('/auth/request-reset', { email: typed }, { to })).status)
      }
      expect(statuses).toEqual([200, 200, 200, 429])
    }
  })
})
