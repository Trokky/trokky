// @vitest-environment node
/**
 * studioRouter is how a site mounts Studio (issue #21). These tests pin the
 * contract the server package used to provide implicitly: the document at the
 * mount root and at every client-side route, hashed assets with long caching,
 * a 404 for unknown assets, non-GET requests left to the next handler, and a
 * bootstrap config that reflects where the router was actually mounted.
 */
import { rmSync, symlinkSync } from 'node:fs'
import { get } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import express from 'express'
import request from 'supertest'
import { getStudioAsset, studioRouter } from '../server/express.js'

function bootstrap(html: string): Record<string, any> {
  const m = html.match(/window\.TROKKY_CONFIG = (\{.*?\});/s)
  if (!m) throw new Error('no bootstrap config in HTML')
  return JSON.parse(m[1])
}

describe('studioRouter', () => {
  it('serves the document at the mount root with the mount path as basePath', async () => {
    const app = express()
    app.use('/studio', studioRouter({ apiPath: '/api' }))

    const res = await request(app).get('/studio')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(res.headers['cache-control']).toBe('no-store')
    const cfg = bootstrap(res.text)
    expect(cfg.basePath).toBe('/studio')
    expect(cfg.apiBasePath).toBe('/api')
    expect(cfg.backendUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api$/)
  })

  it('serves the same document for client-side routes', async () => {
    const app = express()
    app.use('/studio', studioRouter())

    const res = await request(app).get('/studio/content/article/some-id?x=1')
    expect(res.status).toBe(200)
    expect(bootstrap(res.text).basePath).toBe('/studio')
  })

  it('follows a nested mount prefix', async () => {
    const app = express()
    const admin = express.Router()
    admin.use('/studio', studioRouter({ apiPath: '/cms/api' }))
    app.use('/cms', admin)

    const res = await request(app).get('/cms/studio/')
    expect(res.status).toBe(200)
    const cfg = bootstrap(res.text)
    expect(cfg.basePath).toBe('/cms/studio')
    expect(cfg.apiBasePath).toBe('/cms/api')
  })

  it('uses an explicit backendUrl over the request host', async () => {
    const app = express()
    app.use('/studio', studioRouter({ backendUrl: 'https://cms.example.com/api' }))

    const cfg = bootstrap((await request(app).get('/studio')).text)
    expect(cfg.backendUrl).toBe('https://cms.example.com/api')
  })

  it('forwards branding and i18n defaults to the bootstrap config', async () => {
    const app = express()
    app.use(
      '/studio',
      studioRouter({
        branding: { title: 'Example CMS', theme: 'light' },
        i18n: { defaultLocale: 'fr', supportedLocales: ['fr', 'en'] },
      })
    )

    const res = await request(app).get('/studio')
    const cfg = bootstrap(res.text)
    expect(cfg.branding).toEqual({ title: 'Example CMS', theme: 'light' })
    expect(cfg.i18n).toEqual({ defaultLocale: 'fr', supportedLocales: ['fr', 'en'] })
    expect(res.text).toContain('<title>Example CMS</title>')
  })

  it('returns 404 for an unknown asset and rejects traversal', async () => {
    const app = express()
    app.use('/studio', studioRouter())

    expect((await request(app).get('/studio/assets/nope.js')).status).toBe(404)
    expect((await request(app).get('/studio/assets/..%2F..%2Fpackage.json')).status).toBe(404)
  })

  it('leaves non-GET requests to the next handler', async () => {
    const app = express()
    app.use('/studio', studioRouter())
    app.post('/studio/anything', (_req, res) => res.status(201).send('mine'))

    const res = await request(app).post('/studio/anything')
    expect(res.status).toBe(201)
    expect(res.text).toBe('mine')
  })

  it('does not answer outside its mount path', async () => {
    const app = express()
    app.use('/studio', studioRouter())

    expect((await request(app).get('/')).status).toBe(404)
    expect((await request(app).get('/api/health')).status).toBe(404)
  })
})

describe('getStudioAsset', () => {
  it('serves the files of the assets folder and nothing outside it', async () => {
    const app = express()
    app.use('/studio', studioRouter())
    const [, script] = (await request(app).get('/studio')).text.match(/assets\/([^"]+\.js)/)!
    expect(getStudioAsset(script)?.contentType).toBe('application/javascript')

    for (const up of ['../', '....//', '..././', '/../', './../']) {
      for (const file of ['index.html', 'package.json', '../package.json']) {
        for (let depth = 1; depth <= 4; depth++) expect(getStudioAsset(up.repeat(depth) + file)).toBeNull()
      }
    }
    for (const path of ['', '.', '..', '/', '/etc/hosts', '../assets-other/x']) expect(getStudioAsset(path)).toBeNull()
    expect(getStudioAsset(`x/../${script}`)).not.toBeNull()
  })

  it('protects both ways to mount the Studio', async () => {
    const { createStudio } = await import('../index.js')
    const old = await createStudio({ apiRouter: express.Router(), schemas: [] } as unknown as Parameters<typeof createStudio>[0])
    for (const router of [studioRouter(), old.router]) {
      const app = express()
      app.use('/studio', router)
      const [, script] = (await request(app).get('/studio/')).text.match(/assets\/([^"]+\.js)/) ?? []
      const res = await request(app).get(`/studio/assets/${script}`)
      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toMatch(/application\/javascript/)

      // As typed: the test client would tidy up the path
      const server = app.listen(0, '127.0.0.1')
      await new Promise((resolve) => server.once('listening', resolve))
      const { port } = server.address() as AddressInfo
      for (const path of ['../index.html', '....//index.html', '..././index.html', '..%2findex.html', '%2e%2e/index.html']) {
        const status = await new Promise((resolve, reject) => {
          get({ host: '127.0.0.1', port, path: `/studio/assets/${path}` }, (answer) => { answer.resume(); resolve(answer.statusCode) }).on('error', reject)
        })
        expect([path, status]).toEqual([path, 404])
      }
      server.close()
    }
  })

  it('does not follow a link out of the folder', () => {
    const link = fileURLToPath(new URL('../../dist/assets/link-for-test', import.meta.url))
    rmSync(link, { force: true })
    symlinkSync(fileURLToPath(new URL('../../package.json', import.meta.url)), link)
    try {
      expect(getStudioAsset('link-for-test')).toBeNull()
    } finally {
      rmSync(link, { force: true })
    }
  })
})
