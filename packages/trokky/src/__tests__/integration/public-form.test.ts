import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { request as httpRequest } from 'node:http'
import { gzipSync } from 'node:zlib'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import request from 'supertest'

import '../../adapters/filesystem-data/index.js'
import '../../adapters/filesystem-media/index.js'
import { startServer, type CustomRoute, type RouteGroup, type TrokkyServerInstance } from '../../integrations/express/index.js'

const dirs: string[] = []
const servers: TrokkyServerInstance[] = []
let verified: string[] = []
let provider: () => Response | Promise<Response>

beforeEach(() => {
  // Windows start on the hour: no test may cross one
  vi.useFakeTimers({ toFake: ['Date'], now: new Date().setMinutes(30) })
  verified = []
  // Turnstile: 'human' is right once
  provider = () => Response.json({ success: verified.at(-1) === 'human' && verified.filter((token) => token === 'human').length === 1 })
  const realFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).startsWith('https://challenges.cloudflare.com/')) return realFetch(url, init)
    verified.push((init?.body as URLSearchParams).get('response') ?? '')
    return provider()
  })
})

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await Promise.all(servers.splice(0).map((server) => server.stop()))
  await Promise.all(dirs.splice(0).map((dir) => fs.remove(dir)))
})

async function freePort(): Promise<number> {
  const probe = createNetServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => probe.once('listening', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function serve(routes: (CustomRoute | RouteGroup)[], config: Record<string, unknown> = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-form-'))
  dirs.push(dir)
  const at = (name: string): string => path.join(dir, name)
  const server = await startServer({
    schemas: [{ name: 'article', title: 'Article', type: 'document', fields: [{ name: 'title', type: 'string' }] }],
    storage: {
      data: {
        adapter: 'filesystem-data',
        options: {
          contentDir: at('content'), authFlowStateDir: at('auth-flow-state'), usersDir: at('users'),
          tokensDir: at('tokens'), webhooksDir: at('webhooks'), settingsDir: at('settings')
        }
      },
      media: { adapter: 'filesystem-media', options: { mediaDir: at('media') } }
    },
    security: {
      jwtSecret: 'a-secret-long-enough-for-the-tests-of-forms-0123456789',
      adminUser: { username: 'admin', email: 'admin@example.com', password: 'Correct-horse-9' }
    },
    captcha: { provider: 'turnstile', siteKey: 'site', secretKey: 'secret' },
    server: { port: await freePort(), trustProxy: 1 },
    routes,
    ...config
  } as never)
  servers.push(server)
  // The server that runs, not its app: supertest would open a port per request, and a port taken by
  // another test process at that moment answers in its place
  const post = (route: string, body: object | string, ip = '192.0.2.1') =>
    request(server.server).post(route).set('X-Forwarded-For', ip).set('Content-Type', 'application/json').send(body)
  return { server, post }
}

const contact = (form: CustomRoute['form'], handler?: CustomRoute['handler']): CustomRoute => ({
  path: '/api/contact',
  method: 'POST',
  form,
  handler: handler ?? ((req, res) => { res.json({ body: req.body }) })
})

describe('a protected public form', () => {
  it('refuses a request whose CAPTCHA token is missing, wrong or used', async () => {
    const handler = vi.fn((_req, res) => { res.json({ ok: true }) })
    const { post } = await serve([contact({}, handler)])

    for (const body of [{}, { captchaToken: '' }, { captchaToken: ['human'] }, { captchaToken: 'robot' }, { captchaToken: 'x'.repeat(9000) }]) {
      const res = await post('/api/contact', body)
      expect([res.status, res.body.code], JSON.stringify(body).slice(0, 40)).toEqual([400, 'CAPTCHA_FAILED'])
    }
    expect(handler).not.toHaveBeenCalled()
    // The provider is only asked about a token
    expect(verified).toEqual(['robot'])
    expect((await post('/api/contact', { 'cf-turnstile-response': 'human' })).status).toBe(200)
    expect((await post('/api/contact', { captchaToken: 'human' })).body.code).toBe('CAPTCHA_FAILED')
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('says so when the CAPTCHA cannot be checked, and lets nobody in', async () => {
    const { post } = await serve([contact({})])
    provider = () => { throw new Error('down') }
    const res = await post('/api/contact', { captchaToken: 'human' })
    expect([res.status, res.body.code]).toEqual([503, 'CAPTCHA_UNAVAILABLE'])
  })

  it('refuses everyone in production without keys, and passes elsewhere', async () => {
    const live = await serve([contact({})], { captcha: undefined, env: 'production' })
    expect((await live.post('/api/contact', { captchaToken: 'human' })).status).toBe(503)
    expect((await live.post('/api/contact', {})).status).toBe(503)
    const local = await serve([contact({})], { captcha: undefined, env: 'development' })
    expect((await local.post('/api/contact', {})).status).toBe(200)
  })

  it('gives the handler the declared fields only, clean', async () => {
    const { post } = await serve([contact({
      captcha: false,
      fields: {
        name: { type: 'name', required: true }, email: { type: 'email', required: true },
        subject: {}, message: { type: 'text' }, agree: { type: 'boolean', required: true }, phone: {}
      }
    })])
    const res = await post('/api/contact', {
      name: "Zoé d'Arc https://evil.example 0123", email: ' Zoe@Example.com ', subject: 'Hello\r\nBcc: all@example.com',
      message: 'One\r\n\u200Btwo\u0000', agree: 'on', role: 'admin'
    })
    expect(res.body.body).toEqual({
      name: "Zoé d'Arc https evil example", email: 'Zoe@Example.com', subject: 'Hello Bcc: all@example.com',
      message: 'One\ntwo', agree: true
    })
  })

  it('refuses fields of the wrong type or length before the token is used', async () => {
    const { post } = await serve([contact({
      fields: {
        email: { type: 'email', required: true }, subject: { max: 5 }, agree: { type: 'boolean' },
        terms: { type: 'boolean', required: true }, message: { type: 'text' }, toString: { required: true }
      }
    })])
    const ok = { email: 'a@example.com', terms: true, toString: 'x', captchaToken: 'human' }
    const cases: [object, string, string][] = [
      [{ email: undefined }, 'REQUIRED', 'email'], [{ email: '  ' }, 'REQUIRED', 'email'], [{ email: null }, 'REQUIRED', 'email'],
      [{ email: ['a@example.com'] }, 'INVALID', 'email'], [{ email: { $ne: '' } }, 'INVALID', 'email'],
      [{ email: 'a@example.com, b@example.com' }, 'INVALID', 'email'], [{ email: 'a@localhost' }, 'INVALID', 'email'],
      [{ subject: '123456' }, 'TOO_LONG', 'subject'], [{ subject: 5 }, 'INVALID', 'subject'],
      [{ agree: 'maybe' }, 'INVALID', 'agree'], [{ terms: false }, 'REQUIRED', 'terms'], [{ terms: undefined }, 'REQUIRED', 'terms'],
      [{ message: 'x'.repeat(5001) }, 'TOO_LONG', 'message'], [{ __proto__: null, toString: undefined }, 'REQUIRED', 'toString']
    ]
    for (const [change, code, field] of cases) {
      const res = await post('/api/contact', { ...ok, ...change })
      expect([res.status, res.body.code, res.body.field], JSON.stringify(change)).toEqual([400, code, field])
    }
    expect(verified).toEqual([])
    expect((await post('/api/contact', { ...ok, subject: '12345' })).status).toBe(200)
  })

  it('limits everything a visitor sends, before it is read, each visitor and form on its own', async () => {
    const form = { captcha: false, limits: { request: { max: 2 } } }
    const files = vi.fn((_req, _res, next) => next())
    const { post } = await serve([
      { ...contact(form), middleware: [files] },
      { prefix: '/api/forms', routes: [{ ...contact(form), path: '/other' }] }
    ])
    await post('/api/contact', {})
    await post('/api/contact', {})
    const res = await post('/api/contact', {})
    expect([res.status, res.body.code]).toEqual([429, 'RATE_LIMITED'])
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0)
    expect(files).toHaveBeenCalledTimes(2)
    expect((await post('/api/contact', {}, '192.0.2.2')).status).toBe(200)
    expect((await post('/api/forms/other', {})).status).toBe(200)
    // One IPv6 customer is one visitor
    for (const [last, status] of [[1, 200], [2, 200], [3, 429]]) {
      expect((await post('/api/contact', {}, `2001:db8:0:1::${last}`)).status).toBe(status)
    }
  })

  it('limits what an email address receives, whoever asks, and counts nothing for a refusal', async () => {
    const { post } = await serve([contact({
      captcha: false, fields: { email: { type: 'email' } }, limits: { email: { max: 1 }, visitor: { max: 2 } }
    })])
    expect((await post('/api/contact', { email: 'a@example.com' })).status).toBe(200)
    expect((await post('/api/contact', { email: 'A@Example.com' }, '192.0.2.9')).status).toBe(429)
    expect((await post('/api/contact', { email: 'a@example.com' })).status).toBe(429)
    // The two refusals above took nothing from the visitor's own limit
    expect((await post('/api/contact', { email: 'b@example.com' })).status).toBe(200)
    expect((await post('/api/contact', { email: 'c@example.com' })).status).toBe(429)
  })

  it('gives the use back when the failure is ours, and answers instead of stopping the server', async () => {
    let works = false
    const { post } = await serve([contact(
      { captcha: false, fields: { email: { type: 'email' } }, limits: { email: { max: 2 }, visitor: false } },
      async (_req, res) => {
        await Promise.resolve()
        if (!works) throw new Error('mail provider: key abc refused')
        res.json({ ok: true })
      }
    )])
    // Once more than allowed, no more: the handler may have sent its email before it failed
    for (let i = 0; i < 2; i++) {
      const res = await post('/api/contact', { email: 'a@example.com' })
      expect([res.status, res.body.code]).toEqual([500, 'FAILED'])
      expect(res.text).not.toContain('abc')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    works = true
    expect((await post('/api/contact', { email: 'a@example.com' })).status).toBe(200)
    works = false
    expect((await post('/api/contact', { email: 'a@example.com' })).status).toBe(500)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await post('/api/contact', { email: 'a@example.com' })).status).toBe(429)
  })

  it('reads forms outside the API path, and answers in the words of the site', async () => {
    const { server, post } = await serve([{
      ...contact({ captcha: false, fields: { name: { required: true } }, message: ({ code, field }) => (code === 'REQUIRED' ? `Il manque : ${field}` : undefined) }),
      path: '/contact'
    }])
    expect((await post('/contact', { name: 'Zoé' })).body.body).toEqual({ name: 'Zoé' })
    expect((await request(server.server).post('/contact').type('form').send('name=Zo%C3%A9')).body.body).toEqual({ name: 'Zoé' })
    expect((await post('/contact', {})).body.error).toBe('Il manque : name')
    const broken = await post('/contact', '{"name":')
    expect([broken.status, broken.body.code]).toEqual([400, 'BAD_REQUEST'])
  })

  it('has limits without being asked, and counts a refusal by the handler', async () => {
    const { post } = await serve([
      contact({ captcha: false, fields: { email: { type: 'email' } } }, (_req, res) => { res.status(409).json({}) }),
      { ...contact({ captcha: false }), path: '/plain' }
    ])
    const statuses = async (count: number, send: (i: number) => PromiseLike<{ status: number }>): Promise<number[]> => {
      const all: number[] = []
      for (let i = 0; i < count; i++) all.push((await send(i)).status)
      return all
    }
    expect(await statuses(6, (i) => post('/api/contact', { email: 'a@example.com' }, `192.0.2.${i + 10}`))).toEqual([...Array(5).fill(409), 429])
    const plain: number[] = []
    for (let i = 0; i < 6; i++) plain.push(...(await Promise.all(Array.from({ length: 50 }, async () => (await post('/plain', {})).status))))
    expect(plain.filter((status) => status === 200)).toHaveLength(30)
    // The request limit comes first: past it nothing is read, not even a broken body
    expect((await post('/plain', '{"a":')).status).toBe(429)
  })

  it('counts one use for the same address typed in two fields', async () => {
    const { post } = await serve([contact({ captcha: false, fields: { a: { type: 'email' }, b: { type: 'email' } }, limits: { email: { max: 1 } } })])
    expect((await post('/api/contact', { a: 'x@example.com', b: 'X@example.com' })).status).toBe(200)
  })

  it('runs the checks of the site after the CAPTCHA only, and a check that fails lets nobody in', async () => {
    const handler = vi.fn((_req, res) => { res.json({}) })
    const check = vi.fn(async (value: string) => {
      if (value === 'broken') return Promise.reject()
      return value === 'jobs' ? undefined : 'Unknown topic'
    })
    const { post } = await serve([contact({ fields: { topic: { check } } }, handler)])
    provider = () => Response.json({ success: verified.at(-1) !== 'robot' })
    await post('/api/contact', { topic: 'jobs', captchaToken: 'robot' })
    expect(check).not.toHaveBeenCalled()
    const refused = await post('/api/contact', { topic: 'other', captchaToken: 'human' })
    expect([refused.status, refused.body.error, refused.body.field]).toEqual([400, 'Unknown topic', 'topic'])
    expect((await post('/api/contact', { topic: 'broken', captchaToken: 'human' })).status).toBe(500)
    expect(handler).not.toHaveBeenCalled()
    expect((await post('/api/contact', { topic: 'jobs', captchaToken: 'human' })).status).toBe(200)
  })

  it('stands in front of the API and of the middleware of its group', async () => {
    const files = vi.fn((_req, _res, next) => next())
    const { server, post } = await serve(
      [{ prefix: '/api/forms/', middleware: [files], routes: [{ ...contact({ captcha: false, limits: { request: { max: 3 } } }), path: '/contact' }] }],
      { server: { port: await freePort(), trustProxy: 1, cors: { origin: 'https://site.example' } } }
    )
    const broken = await post('/api/forms/contact', '{"a":')
    expect([broken.status, broken.body.code]).toEqual([400, 'BAD_REQUEST'])
    expect((await post('/api/forms/contact', { a: 'x'.repeat(1_100_000) })).status).toBe(413)
    expect((await post('/api/forms/contact', {})).status).toBe(200)
    const res = await post('/api/forms/contact', {})
    expect([res.status, res.headers['access-control-allow-origin']]).toEqual([429, 'https://site.example'])
    // However the path is written, the guard matches when the route does
    for (const path of ['/api/forms//contact', '/api/forms/contact/', '/api/FORMS/Contact']) expect((await post(path, {})).status, path).toBe(429)
    expect(files).toHaveBeenCalledTimes(1)
    expect(server.getInfo().customRoutesCount).toBe(1)
  })

  it('answers as a form when the uploads of its group or route are refused, and leaves the 4xx of the site alone', async () => {
    const refuses = (error: object) => () => Promise.reject(Object.assign(new Error('File too large'), error))
    const form = { captcha: false, maxBodySize: '100b', fields: { name: { type: 'name' } } } as const
    const { post } = await serve([
      { prefix: '/group', middleware: [refuses({ name: 'MulterError' })], routes: [{ ...contact(form), path: '/in' }] },
      { ...contact(form), path: '/upload', middleware: [refuses({ name: 'MulterError' })] },
      { ...contact(form, refuses({ statusCode: 410, expose: true })), path: '/gone' },
      { ...contact(form, refuses({ statusCode: 401 })), path: '/sdk' },
      { ...contact(form, refuses({ status: 503, expose: true })), path: '/busy' },
      { ...contact(form), path: '/small' }
    ])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const path of ['/group/in', '/upload']) {
      const res = await post(path, {})
      expect([res.status, res.body.code], path).toEqual([400, 'BAD_REQUEST'])
    }
    const gone = await post('/gone', {})
    expect([gone.status, gone.body.code]).toEqual([410, undefined])
    const sdk = await post('/sdk', {})
    expect([sdk.status, sdk.body.code]).toEqual([500, 'FAILED'])
    expect((await post('/busy', {})).body.code).toBe('FAILED')
    expect((await post('/small', { name: 'x'.repeat(100) })).status).toBe(413)
    expect((await post('/small', { name: '123' })).body.code).toBe('INVALID')
  })

  it('guards the route that answers, not another one whose path also matches', async () => {
    const one = { captcha: false, limits: { request: { max: 1 } } } as const
    const answer = (name: string): CustomRoute['handler'] => (req, res) => { res.json({ name, body: req.body ?? null }) }
    const { post } = await serve([
      { prefix: '/f', routes: [
        { path: '/hook', method: 'POST', form: false, handler: answer('hook') },
        { path: '/contact', method: 'POST', form: { captcha: false }, handler: answer('contact') },
        { path: '/pass', method: 'POST', form: { captcha: false }, handler: (_req, _res, next) => next?.('route') },
        { path: '/:any', method: 'POST', form: one, handler: answer('any') }
      ] },
      { path: '/old/*', method: 'POST', form: false, handler: (_req, _res, next) => next?.() },
      { path: '/old/form', method: 'POST', form: { ...one, maxBodySize: '100b' }, handler: answer('old') }
    ])
    for (let i = 0; i < 3; i++) {
      // Not parsed either: a signature is checked on the raw body
      expect((await post('/f/hook', { a: 1 })).body).toEqual({ name: 'hook', body: null })
      expect((await post('/f/contact', { a: 1 })).body).toEqual({ name: 'contact', body: { a: 1 } })
    }
    expect((await post('/f/other', {})).body.name).toBe('any')
    // Passed on by a route that is not a form: read, limited in size and counted all the same
    expect((await post('/old/form', { a: 1 }, '192.0.2.8')).body.body).toEqual({ a: 1 })
    expect((await post('/old/form', { a: 1 }, '192.0.2.8')).status).toBe(429)
    const large = await post('/old/form', { a: 'x'.repeat(100) }, '192.0.2.9')
    expect([large.status, large.body.code]).toEqual([413, 'BAD_REQUEST'])
    // Passed on by the form before it: still counted
    expect((await post('/f/pass', {})).status).toBe(429)
    expect((await post('/f/pass', {}, '192.0.2.7')).body.name).toBe('any')
    expect((await post('/f/pass', {}, '192.0.2.7')).status).toBe(429)
  })

  it('leaves the preflight of a browser to the CORS of the group', async () => {
    const cors = vi.fn((req, res, next) => {
      res.set('Access-Control-Allow-Origin', 'https://site.example')
      if (req.method === 'OPTIONS') res.status(204).end()
      else next()
    })
    const { server } = await serve([{ prefix: '/f', middleware: [cors], routes: [{ ...contact({ captcha: false }), path: '/c' }] }])
    const res = await request(server.server).options('/f/c')
    expect([res.status, res.headers['access-control-allow-origin']]).toEqual([204, 'https://site.example'])
  })

  it('answers an error, and lets nobody in, when the counters fail', async () => {
    const handler = vi.fn((_req, res) => { res.json({}) })
    const { server, post } = await serve([
      contact({ captcha: false }, handler),
      { path: '/old/*', method: 'POST', form: false, handler: (_req, _res, next) => next?.() },
      { ...contact({ captcha: false }, handler), path: '/old/form' }
    ])
    vi.spyOn(server.integration.core as NonNullable<typeof server.integration.core>, 'reserveAttempt').mockRejectedValue(new Error('store down'))
    for (const path of ['/api/contact', '/old/form']) {
      const res = await post(path, {})
      expect([res.status, res.body.code], path).toEqual([500, 'FAILED'])
    }
    expect(handler).not.toHaveBeenCalled()
  })

  it('says at start that a form without keys refuses everyone', async () => {
    const output: string[] = []
    for (const method of ['log', 'error', 'warn'] as const) vi.spyOn(console, method).mockImplementation((...args) => { output.push(args.join(' ')) })
    await serve([contact({})], { captcha: undefined, env: 'staging' })
    await serve([{ ...contact({}), path: '/local' }], { captcha: undefined, env: 'development' })
    await serve([contact({})], { captcha: { provider: 'hcaptcha', siteKey: 'site', secretKey: 'secret' } })
    await serve([{ ...contact({ captcha: false }), path: '/without' }], { captcha: undefined, env: 'production' })
    const said = output.filter((line) => line.includes('refuses everyone'))
    expect(said).toHaveLength(2)
    expect(said[0]).toContain('POST /api/contact')
  })

  it('does not wait for ever for the CAPTCHA provider', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const { post } = await serve([contact({})])
    await post('/api/contact', { captchaToken: 'human' })
    expect(timeout).toHaveBeenCalledWith(10_000)
  })

  it('refuses to start with a form that would protect nothing', async () => {
    const wrong: [CustomRoute, RegExp][] = [
      [contact({ limits: { visitor: { max: Number(undefined) } } }), /limits\.visitor/],
      [contact({ limits: { visitor: { max: 1, windowMs: Number(undefined) } } }), /limits\.visitor/],
      [contact({ fields: Object.fromEntries([['__proto__', {}]]) }), /can't be named/],
      [contact({ limits: { email: { max: 5 } } }), /limits\.email needs a field/],
      [contact({ fields: { a: { type: 'date' as never } } }), /unknown type/],
      [contact({ fields: { a: { max: Number(undefined) } } }), /'max' of field 'a'/],
      [{ ...contact({}), method: 'GET' }, /not GET/],
      [{ ...contact({}), middleware: [false as never] }, /not a function/]
    ]
    for (const [route, message] of wrong) await expect(serve([route])).rejects.toThrow(message)
    await expect(serve([contact({}), { prefix: '/api', routes: [{ ...contact({ captcha: false }), path: '/contact' }] }])).rejects.toThrow(/declared twice/)
  })
})

describe('custom routes without protection', () => {
  it('are named in one warning at start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const route = (name: string, more: Partial<CustomRoute> = {}): CustomRoute =>
      ({ path: name, method: 'POST', handler: (_req, res) => { res.json({}) }, ...more })
    await serve([
      route('/open'), route('/read', { method: 'GET' }), route('/signed', { form: false }), route('/form', { form: {} }), route('/admin', { auth: 'admin' }),
      { prefix: '/group', routes: [route('/open')] }, { prefix: '/members', auth: true, routes: [route('/in'), route('/out', { auth: 'public' })] }
    ])
    const lines = [...warn.mock.calls, ...log.mock.calls].map((call) => call.join(' ')).filter((line) => line.includes('Anyone can call'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('POST /open, POST /group/open, POST /members/out.')
  })

  it('answer an error when a handler or a middleware fails, and the server goes on', async () => {
    const fails = async (): Promise<void> => { throw new Error('unlucky') }
    const reached = vi.fn((_req, res) => { res.json({}) })
    const onError = vi.fn()
    const { post } = await serve([
      // Nothing, and 'route', mean "go on" to Express
      { path: '/guard', method: 'POST', middleware: [() => Promise.reject()], handler: reached },
      { path: '/guard-route', method: 'POST', middleware: [() => Promise.reject('route')], handler: reached },
      { prefix: '/nested-group', middleware: [[[[(_req: unknown, _res: unknown, next: () => void) => next()]]]] as never, routes: [{ path: '/in', method: 'POST', handler: [[(_req: unknown, res: { json: (body: object) => void }) => { res.json({}) }]] as never }] },
      { prefix: '/group', middleware: [fails], routes: [{ path: '/in', method: 'POST', handler: reached }] },
      { path: '/nested', method: 'POST', middleware: [[[(_req: unknown, _res: unknown, next: () => void) => next()]]] as never, handler: (_req, res) => { res.json({}) } },
      { path: '/sync', method: 'POST', handler: () => { throw new Error('at once') } },
      { path: '/error-handler', method: 'POST', middleware: [() => { throw new Error('first') }, (async (_e: unknown, _q: unknown, _s: unknown, _n: unknown) => { throw new Error('second') }) as never], handler: reached },
      { path: '/handler', method: 'POST', handler: fails },
      { path: '/middleware', method: 'POST', middleware: [fails], handler: (_req, res) => { res.json({}) } },
      { path: '/late', method: 'POST', handler: async (_req, res) => { res.json({ ok: true }); throw new Error('too late') } }
    ], { server: { port: await freePort(), lifecycle: { onError } } })
    const output: string[] = []
    for (const method of ['log', 'error'] as const) vi.spyOn(console, method).mockImplementation((...args) => { output.push(args.join(' ')) })
    expect((await post('/handler', {})).status).toBe(500)
    expect((await post('/middleware', {})).status).toBe(500)
    expect((await post('/late', {})).status).toBe(200)
    expect(output.join('\n')).toContain('POST /late failed after its answer')
    for (const path of ['/guard', '/guard-route', '/group/in', '/sync', '/error-handler']) expect((await post(path, {})).status, path).toBe(500)
    expect(reached).not.toHaveBeenCalled()
    for (const path of ['/nested', '/nested-group/in']) expect((await post(path, {})).status, path).toBe(200)
    // Those that were unhandled rejections; '/sync' always was Express's own
    expect(onError).toHaveBeenCalledTimes(7)
  })
})

describe('a compressed body followed by more bytes', () => {
  it.each(['/api/auth/login', '/contact'])('does not stop the server on %s', async (path) => {
    const uncaught = vi.fn()
    const others = process.listeners('uncaughtException')
    process.removeAllListeners('uncaughtException').on('uncaughtException', uncaught)
    try {
      const { server, post } = await serve([{ ...contact({ captcha: false }), path: '/contact' }])
      const { port } = server.server.address() as AddressInfo
      await new Promise<void>((resolve) => {
        const req = httpRequest({ port, host: '127.0.0.1', path, method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } }, (res) => res.resume())
        req.on('error', () => undefined).on('close', resolve)
        // A whole body and some padding: the parser is done. Then bytes it no longer expects.
        req.write(Buffer.concat([gzipSync('{"a":1}'), Buffer.alloc(4)]))
        setTimeout(() => req.end(Buffer.alloc(2000, 65)), 50)
      })
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(uncaught).not.toHaveBeenCalled()
      expect((await post('/contact', {})).status).toBe(200)
    } finally {
      process.removeAllListeners('uncaughtException')
      for (const listener of others) process.on('uncaughtException', listener)
    }
  })
})
