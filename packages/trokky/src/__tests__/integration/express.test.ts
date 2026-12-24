import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'

// Import adapters (auto-registers them)
import '../../adapters/filesystem-data/index.js'
import '../../adapters/filesystem-media/index.js'

import { TrokkyExpress } from '../../integrations/express/index.js'
import type { ExpressIntegration } from '../../integrations/express/types.js'

describe('Express Integration', () => {
  let app: express.Express
  let trokky: any
  let tempDir: string
  let authToken: string

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-integration-'))

    app = express()

    trokky = await TrokkyExpress.create({
      schemas: [
        {
          name: 'article',
          title: 'Article',
          type: 'document' as const,
          fields: [
            { name: 'title', type: 'string' },
            { name: 'body', type: 'string' },
          ],
        },
      ],
      storage: {
        data: {
          adapter: 'filesystem-data',
          options: {
            contentDir: path.join(tempDir, 'content'),
            authFlowStateDir: path.join(tempDir, 'auth-flow-state'),
            usersDir: path.join(tempDir, 'users'),
            tokensDir: path.join(tempDir, 'tokens'),
            webhooksDir: path.join(tempDir, 'webhooks'),
            settingsDir: path.join(tempDir, 'settings'),
          },
        },
        media: {
          adapter: 'filesystem-media',
          options: {
            mediaDir: path.join(tempDir, 'media'),
          },
        },
      },
      security: {
        adminUser: {
          username: 'admin',
          email: 'admin@test.com',
          password: 'TestPassword123!',
        },
      },
      server: {
        cors: {
          origin: '*',
          credentials: false,
        },
      },
    })

    trokky.mount(app, { apiPath: '/api'})
  }, 30000) // 30s timeout for setup

  afterAll(async () => {
    if (trokky?.cleanup) trokky.cleanup()
    await fs.remove(tempDir)
  })

  describe('health and basic routes', () => {
    it('should respond to mounted API routes', async () => {
      const res = await request(app).get('/api/collections')
      // Should get a response (may be 200 or 401 depending on auth config)
      expect(res.status).toBeLessThan(500)
    })
  })

  describe('authentication flow', () => {
    it('should login with admin credentials', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'TestPassword123!' })
        .set('Content-Type', 'application/json')

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.token).toBeDefined()
      expect(res.body.data.user).toBeDefined()
      expect(res.body.data.user.username).toBe('admin')

      authToken = res.body.data.token
    })

    it('should reject invalid credentials', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'WrongPassword!' })
        .set('Content-Type', 'application/json')

      expect(res.status).toBe(401)
      expect(res.body.success).toBe(false)
    })

    it('should reject missing credentials', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({})
        .set('Content-Type', 'application/json')

      expect(res.status).toBe(400)
    })

    it('should get current user with valid token', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBe(200)
      expect(res.body.data).toBeDefined()
    })

    it('should logout', async () => {
      const res = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBe(200)

      // The session is over on the server too: the rest of this file signs in again
      const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${authToken}`)
      expect(me.status).toBe(401)
      const login = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'TestPassword123!' })
      authToken = login.body.data.token
    })
  })

  describe('sign-in limits', () => {
    it('should count by the address the trusted proxy saw, not the one the visitor claims', async () => {
      const guess = (i: number, proxySaw: string) => request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', `10.9.8.${i}, ${proxySaw}`)
        .send({ username: 'nobody', password: 'WrongPassword!' })
      for (let i = 0; i < 10; i++) expect((await guess(i, '198.51.100.20')).status).toBe(401)
      const refused = await guess(99, '198.51.100.20')
      expect(refused.status).toBe(429)
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)
      expect((await guess(99, '198.51.100.21')).status).toBe(401)
    })
  })

  describe('document CRUD flow', () => {
    let documentId: string

    it('should create a document', async () => {
      const res = await request(app)
        .post('/api/collections/article')
        .set('Authorization', `Bearer ${authToken}`)
        .set('Content-Type', 'application/json')
        .send({ data: { title: 'Integration Test Article', body: 'Test content', _type: 'article' } })

      // Check for validation errors in response
      if (res.status !== 201) {
        // Dump error for debugging
        const errorDetails = JSON.stringify(res.body)
        expect.soft(res.status, `Create failed: ${errorDetails}`).toBe(201)
      }
      expect(res.body.success).toBe(true)
      expect(res.body.data.document).toBeDefined()
      documentId = res.body.data.document.id
      expect(documentId).toBeDefined()
    })

    it('should get the created document', async () => {
      const res = await request(app)
        .get(`/api/collections/article/${documentId}`)
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBe(200)
      // Document may be at res.body.data or res.body.data.document
      const doc = res.body.data?.document || res.body.data
      expect(doc.title).toBe('Integration Test Article')
    })

    it('should list documents in collection', async () => {
      const res = await request(app)
        .get('/api/collections/article')
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBe(200)
      expect(res.body.data).toBeDefined()
    })

    it('should update the document', async () => {
      const res = await request(app)
        .put(`/api/collections/article/${documentId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .set('Content-Type', 'application/json')
        .send({ data: { title: 'Updated Title', body: 'Updated content', _type: 'article' } })

      expect(res.status).toBe(200)
    })

    it('should return 404 for non-existent document', async () => {
      const res = await request(app)
        .get('/api/collections/article/nonexistent-id-12345')
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBe(404)
    })

    it('should delete the document', async () => {
      const res = await request(app)
        .delete(`/api/collections/article/${documentId}`)
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBe(200)
    })

    it('should return 404 after deletion', async () => {
      const res = await request(app)
        .get(`/api/collections/article/${documentId}`)
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBe(404)
    })
  })

  describe('error handling', () => {
    it('should return 400 for invalid collection name', async () => {
      const res = await request(app)
        .get('/api/collections/../../../etc/passwd')
        .set('Authorization', `Bearer ${authToken}`)

      expect(res.status).toBeGreaterThanOrEqual(400)
    })

    it('should return proper JSON error format', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: '', password: '' })
        .set('Content-Type', 'application/json')

      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(res.body).toBeDefined()
      expect(res.body.success).toBe(false)
    })
  })

  describe('CORS', () => {
    it('should include CORS headers', async () => {
      const res = await request(app)
        .options('/api/collections')
        .set('Origin', 'http://localhost:3000')

      // CORS headers should be present
      expect(res.status).toBeLessThan(500)
    })
  })

  describe('OpenAPI spec', () => {
    it('should report the default mount path in servers[0].url', async () => {
      const res = await request(app).get('/api/openapi.json')

      expect(res.status).toBe(200)
      expect(res.body.servers[0].url).toBe('/api')
    })
  })
})

describe('Express Integration with a custom apiPath', () => {
  let customApp: express.Express
  let customTrokky: ExpressIntegration
  let customTempDir: string

  beforeAll(async () => {
    customTempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-apipath-'))

    customApp = express()

    customTrokky = await TrokkyExpress.create({
      schemas: [
        {
          name: 'article',
          title: 'Article',
          type: 'document' as const,
          fields: [{ name: 'title', type: 'string' }],
        },
      ],
      storage: {
        data: {
          adapter: 'filesystem-data',
          options: {
            contentDir: path.join(customTempDir, 'content'),
            authFlowStateDir: path.join(customTempDir, 'auth-flow-state'),
            usersDir: path.join(customTempDir, 'users'),
            tokensDir: path.join(customTempDir, 'tokens'),
            webhooksDir: path.join(customTempDir, 'webhooks'),
            settingsDir: path.join(customTempDir, 'settings'),
          },
        },
        media: {
          adapter: 'filesystem-media',
          options: {
            mediaDir: path.join(customTempDir, 'media'),
          },
        },
      },
      security: {
        adminUser: {
          username: 'admin',
          email: 'admin@test.com',
          password: 'TestPassword123!',
        },
      },
    })

    customTrokky.mount(customApp, {
      apiPath: '/backend/api',
    })
  }, 30000)

  afterAll(async () => {
    await fs.remove(customTempDir)
  })

  it('should tolerate a trailing slash on the openapi path', async () => {
    const res = await request(customApp).get('/backend/api/openapi.json/')
    expect(res.status).toBe(200)
    expect(res.body.servers[0].url).toBe('/backend/api')
  })

  it('should expose the mounted apiPath as servers[0].url in the OpenAPI spec', async () => {
    const res = await request(customApp).get('/backend/api/openapi.json')

    expect(res.status).toBe(200)
    expect(res.body.servers[0].url).toBe('/backend/api')
  })
})

describe('Studio mounting moved out of the server (3.0)', () => {
  let tempDir: string

  const baseConfig = (extra: Record<string, unknown>) =>
    ({
      schemas: [{ name: 'post', title: 'Post', type: 'document', fields: [{ name: 'title', type: 'string' }] }],
      storage: {
        data: {
          adapter: 'filesystem-data',
          options: {
            contentDir: path.join(tempDir, 'content'),
            authFlowStateDir: path.join(tempDir, 'auth-flow-state'),
            usersDir: path.join(tempDir, 'users'),
            tokensDir: path.join(tempDir, 'tokens'),
            webhooksDir: path.join(tempDir, 'webhooks'),
            settingsDir: path.join(tempDir, 'settings'),
          },
        },
        media: { adapter: 'filesystem-media', options: { mediaDir: path.join(tempDir, 'media') } },
      },
      security: {
        adminUser: { username: 'admin', email: 'admin@test.com', password: 'TestPassword123!' },
      },
      ...extra,
    }) as any

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-studio-3-'))
  })

  afterEach(async () => {
    await fs.remove(tempDir).catch(() => undefined)
  })

  it('refuses a pre-3.0 studio block and names each removed key', async () => {
    const boot = TrokkyExpress.create(baseConfig({ studio: { enabled: true, path: '/studio', structure: {} } }))
    await expect(boot).rejects.toThrow(/'studio\.structure' has moved to the top-level 'structure'/)
    await expect(boot).rejects.toThrow(/'studio\.path' is gone/)
    await expect(boot).rejects.toThrow(/'studio\.enabled' is gone/)
  })

  it('defineConfig refuses the old shape too', async () => {
    const { defineConfig } = await import('../../integrations/express/config.js')
    expect(() => defineConfig(baseConfig({ studio: { requireAuth: true } }))).toThrow(/'studio\.requireAuth' is gone/)
  })

  it('still accepts the studio keys that are served over the API', async () => {
    const trokky = await TrokkyExpress.create(
      baseConfig({
        studio: { branding: { title: 'Site CMS' }, settings: { pageSize: 10 } },
        structure: { title: 'Site', items: [] },
      })
    )
    try {
      expect(trokky.getMountedPaths()).toEqual({ apiPath: '/api' })
      const app = express()
      trokky.mount(app, { apiPath: '/api' })
      expect(trokky.getMountedPaths()).toEqual({ apiPath: '/api' })

      const config = await request(app).get('/api/config/studio')
      expect(config.status).toBe(200)
      expect(config.body.data.studioConfig.branding.title).toBe('Site CMS')

      // The server no longer answers for Studio: that is the site's router now.
      expect((await request(app).get('/studio')).status).toBe(404)
    } finally {
      await trokky.core?.shutdown?.()
    }
  })

  it('derives the device-flow approval page from studio.url', async () => {
    const trokky = await TrokkyExpress.create(
      baseConfig({
        studio: { url: 'https://cms.example.com/admin/' },
        oauth2: { enabled: true, issuer: 'https://cms.example.com' },
      })
    )
    try {
      const app = express()
      trokky.mount(app, { apiPath: '/api' })
      const res = await request(app).post('/api/auth/device').send({ client_id: 'trokky-cli' })
      expect(res.status).toBe(200)
      expect(res.body.verification_uri).toBe('https://cms.example.com/admin/auth/device')
    } finally {
      await trokky.core?.shutdown?.()
    }
  })

  it('falls back to <issuer>/studio/auth/device without studio.url, and honours an explicit oauth2.verificationUri', async () => {
    const previous = process.env.STUDIO_URL
    delete process.env.STUDIO_URL
    try {
      const plain = await TrokkyExpress.create(
        baseConfig({ oauth2: { enabled: true, issuer: 'https://cms.example.com' } })
      )
      try {
        const app = express()
        plain.mount(app, { apiPath: '/api' })
        const res = await request(app).post('/api/auth/device').send({ client_id: 'trokky-cli' })
        expect(res.body.verification_uri).toBe('https://cms.example.com/studio/auth/device')
      } finally {
        await plain.core?.shutdown?.()
      }

      const explicit = await TrokkyExpress.create(
        baseConfig({
          studio: { url: 'https://cms.example.com/admin' },
          oauth2: { enabled: true, issuer: 'https://cms.example.com', verificationUri: 'https://approve.example.com/device' },
        })
      )
      try {
        const app = express()
        explicit.mount(app, { apiPath: '/api' })
        const res = await request(app).post('/api/auth/device').send({ client_id: 'trokky-cli' })
        expect(res.body.verification_uri).toBe('https://approve.example.com/device')
      } finally {
        await explicit.core?.shutdown?.()
      }
    } finally {
      if (previous !== undefined) process.env.STUDIO_URL = previous
    }
  })

  it('keeps booting on the dead studio keys and only warns', async () => {
    const trokky = await TrokkyExpress.create(
      baseConfig({ studio: { settings: { pageSize: 10 }, fields: [], branding: { title: 'X' } } })
    )
    try {
      expect(trokky.getMountedPaths()).toEqual({ apiPath: '/api' })
    } finally {
      await trokky.core?.shutdown?.()
    }
  })

  it('mount() refuses the removed studioPath option', async () => {
    const trokky = await TrokkyExpress.create(baseConfig({}))
    try {
      expect(() => trokky.mount(express(), { apiPath: '/api', studioPath: '/studio' } as any)).toThrow(
        /studioPath[\s\S]*studioRouter\(\) from '@trokky\/studio\/express'/
      )
    } finally {
      await trokky.core?.shutdown?.()
    }
  })
})

describe('singleton consistency at boot', () => {
  let bootTempDir: string

  const createWith = (structure: any, schemas: any[]) =>
    TrokkyExpress.create({
      schemas,
      storage: {
        data: {
          adapter: 'filesystem-data',
          options: {
            contentDir: path.join(bootTempDir, 'content'),
            authFlowStateDir: path.join(bootTempDir, 'auth-flow-state'),
            usersDir: path.join(bootTempDir, 'users'),
            tokensDir: path.join(bootTempDir, 'tokens'),
            webhooksDir: path.join(bootTempDir, 'webhooks'),
            settingsDir: path.join(bootTempDir, 'settings'),
          },
        },
        media: {
          adapter: 'filesystem-media',
          options: { mediaDir: path.join(bootTempDir, 'media') },
        },
      },
      security: {
        adminUser: {
          username: 'admin',
          email: 'admin@test.com',
          password: 'TestPassword123!',
        },
      },
      structure,
    } as any)

  const settingsSchema = (extra: Record<string, unknown> = {}) => ({
    name: 'settings',
    title: 'Settings',
    type: 'document' as const,
    fields: [{ name: 'title', type: 'string' }],
    ...extra,
  })

  beforeEach(async () => {
    bootTempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trokky-boot-'))
  })

  afterEach(async () => {
    await fs.rm(bootTempDir, { recursive: true, force: true })
  })

  it('should refuse to start when the structure calls a collection a singleton and its schema does not', async () => {
    const structure = {
      items: [{ type: 'singleton', title: 'Settings', schemaType: 'settings', documentId: 'settings' }],
    }

    await expect(createWith(structure, [settingsSchema()])).rejects.toThrow(
      /Structure and schemas disagree about singletons[\s\S]*'settings'/
    )
  })

  it('should start when the schema declares the singleton', async () => {
    const structure = {
      items: [{ type: 'singleton', title: 'Settings', schemaType: 'settings', documentId: 'settings' }],
    }

    const trokky = await createWith(structure, [settingsSchema({ singleton: true })])
    expect(trokky).toBeDefined()
    if (trokky?.cleanup) trokky.cleanup()
  })
})
