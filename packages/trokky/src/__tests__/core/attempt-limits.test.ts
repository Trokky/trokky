/** Counting attempts, captcha without keys, and the rate limit numbers a site configures */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import '../../adapters/filesystem-data/index.js'
import '../../adapters/filesystem-media/index.js'
import { addressKey } from '../../core/security/client-address.js'
import { lifetimeMs } from '../../core/security/session.js'
import { clearFallbackAuthFlowStates, consumeAuthFlowState, getAuthFlowState, saveAuthFlowState } from '../../core/security/auth-flow-store.js'
import { MemoryRateLimitStore, RateLimiter } from '../../core/security/rate-limiter.js'
import { CaptchaService } from '../../core/services/captcha-service.js'
import type { TrokkyConfig as CoreConfig } from '../../core/types/index.js'
import type { TrokkyLogger } from '../../core/utils/logger.js'
import { TrokkyCore } from '../../core/index.js'
import { withDefaults } from '../../integrations/express/config.js'
import { TrokkyExpress } from '../../integrations/express/index.js'
import type { AuthFlowState } from '../../core/types/storage-adapters.js'
import type { StorageAdapter } from '../../core/types/index.js'
import { MemoryDataAdapter, MemoryMediaAdapter, TEST_JWT_SECRET, testSchemas } from '../helpers/test-helpers.js'

afterEach(() => { vi.useRealTimers() })

describe('addressKey', () => {
  it('should count an IPv6 network as one visitor and an IPv4 address as itself', () => {
    expect(addressKey('203.0.113.4')).toBe('203.0.113.4')
    expect(addressKey('::ffff:203.0.113.4')).toBe('203.0.113.4')
    expect(addressKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:DB8:1:2::9')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:0db8:0001:0002::9')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(addressKey('::1')).toBe('0:0:0:0::/64')
    expect(addressKey('fe80::1%en0')).toBe('fe80:0:0:0::/64')
    expect(addressKey('203.0.113.4:51234')).toBe('203.0.113.4')
    expect(addressKey('[2001:db8:1:2::9]:443')).toBe('2001:db8:1:2::/64')
    expect(addressKey('')).toBeUndefined()
    expect(addressKey(undefined)).toBeUndefined()
  })
})

describe('lifetimeMs', () => {
  it('should read every form the crypto adapters accept, and overestimate what it cannot read', () => {
    const day = 24 * 60 * 60 * 1000
    expect(['2h', '30d', '60 days', '1.5 h', '1w', '1y', '500', undefined].map(lifetimeMs))
      .toEqual([day / 12, 30 * day, 60 * day, day / 16, 7 * day, 365.25 * day, 500, 0])
    expect(lifetimeMs(7200)).toBe(day / 12)
    expect(lifetimeMs('soon')).toBeGreaterThan(365 * day)
  })
})

describe('server.trustProxy', () => {
  it.each([[undefined, 1], [false, false], [2, 2]])('should trust %s as %s', async (trustProxy, expected) => {
    const root = mkdtempSync(path.join(tmpdir(), 'trokky-proxy-'))
    try {
      const trokky = await TrokkyExpress.create({
        schemas: [{ name: 'page', title: 'Page', type: 'document', fields: [{ name: 'title', type: 'string' }] }],
        storage: {
          data: { adapter: 'filesystem-data', options: { contentDir: path.join(root, 'content') } },
          media: { adapter: 'filesystem-media', options: { mediaDir: path.join(root, 'media') } },
        },
        server: { trustProxy },
      } as never)
      const app = express()
      trokky.mount(app)
      expect(app.get('trust proxy')).toBe(expected)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('RateLimiter counters', () => {
  it('should give each context its own counter, in any key order, and keep the values out of the key', async () => {
    const store = new MemoryRateLimitStore()
    const reserve = vi.spyOn(store, 'reserve')
    const limiter = new RateLimiter({ store, limits: { 'password-reset': { windowMs: 3_600_000, maxRequests: 1 } } })
    await limiter.checkRateLimit('password-reset', { email: 'a@example.com', x: 1 })
    await limiter.checkRateLimit('password-reset', { email: 'b@example.com', x: 1 })
    await expect(limiter.checkRateLimit('password-reset', { x: 1, email: 'a@example.com' })).rejects.toThrow(/Rate limit/)
    expect(reserve.mock.calls.every(([{ key }]) => !key.includes('example'))).toBe(true)
  })

  it('should hold no credit for one visitor, only for a counter all share', async () => {
    const limiter = new RateLimiter({ leaseSize: 10 })
    for (let i = 0; i < 50; i++) await limiter.checkRateLimit('password-reset', { email: `${i}@example.com` })
    await limiter.checkRateLimit('listDocuments')
    expect((limiter as unknown as { leases: Map<string, unknown> }).leases.size).toBe(1)
  })

  it('should start with limits on the operations that need them, and let a site replace one', () => {
    expect(new RateLimiter().getRemainingRequests('claimInstance')).toBe(10)
    expect(new RateLimiter({ limits: { other: { windowMs: 1000, maxRequests: 5 } } }).getRemainingRequests('claimInstance')).toBe(10)
    expect(new RateLimiter({ limits: { claimInstance: { windowMs: 1000, maxRequests: 2 } } }).getRemainingRequests('claimInstance')).toBe(2)
  })

  it('should take nothing from any limit when one of them refuses', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T10:05:00Z') })
    const limiter = new RateLimiter()
    const wide = { key: 'wide', windowMs: 60_000, maxRequests: 2 }
    const narrow = (key: string) => ({ key, windowMs: 60_000, maxRequests: 1 })
    await limiter.reserveAttempt('op', [wide, narrow('a')])
    await expect(limiter.reserveAttempt('op', [wide, narrow('a')])).rejects.toMatchObject({ retryAfterMs: 60_000 })
    await limiter.reserveAttempt('op', [wide, narrow('b')])
    await expect(limiter.reserveAttempt('op', [wide, narrow('c')])).rejects.toThrow()
  })

  it('should give a unit back once, to its own window only', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T10:05:00Z') })
    const limiter = new RateLimiter()
    const limit = [{ key: 'k', windowMs: 60_000, maxRequests: 1 }]
    const giveBack = await limiter.reserveAttempt('op', limit)
    await giveBack()
    const late = await limiter.reserveAttempt('op', limit)
    await giveBack()
    await expect(limiter.reserveAttempt('op', limit)).rejects.toThrow()
    vi.advanceTimersByTime(60_000)
    await limiter.reserveAttempt('op', limit)
    await late()
    await expect(limiter.reserveAttempt('op', limit)).rejects.toThrow()
  })

  it('should accept a one-time key once, even across the end of a window', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T10:04:59Z') })
    const limiter = new RateLimiter()
    const at = Date.now()
    expect(await limiter.claimOnce('code', 'k', 300_000, at)).toBe(true)
    vi.advanceTimersByTime(75_000)
    expect(await limiter.claimOnce('code', 'k', 300_000, at)).toBe(false)
  })

  it('should forget old visitors instead of growing with each one, and keep a long window', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T10:05:00Z') })
    const store = new MemoryRateLimitStore()
    const counts = (store as unknown as { counts: Map<string, unknown> }).counts
    const limiter = new RateLimiter({ store })
    await limiter.reserveAttempt('op', [{ key: 'day', windowMs: 86_400_000, maxRequests: 1 }])
    for (let i = 0; i < 500; i++) await limiter.reserveAttempt('op', [{ key: `v${i}`, windowMs: 60_000, maxRequests: 1 }])
    vi.advanceTimersByTime(10 * 60_000)
    await expect(limiter.reserveAttempt('op', [{ key: 'day', windowMs: 86_400_000, maxRequests: 1 }])).rejects.toThrow()
    expect(counts.size).toBe(1)
  })
})

describe('verifyCaptcha without a provider', () => {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as TrokkyLogger
  const service = (environment: 'development' | 'production', captcha?: Partial<CoreConfig['captcha']>): CaptchaService =>
    new CaptchaService({ logger, environment, config: { captcha } as CoreConfig })

  it('should refuse in production, and elsewhere only when the caller requires it', async () => {
    const refused = { success: false, errorCodes: ['captcha-not-configured'] }
    expect(await service('production').verifyCaptcha('t')).toEqual(refused)
    expect(await service('development').verifyCaptcha('t')).toEqual({ success: true })
    expect(await service('development').verifyCaptcha('t', undefined, { required: true })).toEqual(refused)
  })

  it('should refuse a provider that cannot be created, wherever it runs', async () => {
    const broken = service('development', { provider: 'nope' as never, siteKey: 's', secretKey: 'k' })
    expect((await broken.verifyCaptcha('t')).success).toBe(false)
  })

  it('should say at start which key is missing', () => {
    vi.mocked(logger.error).mockClear()
    service('production', { provider: 'turnstile', siteKey: 's', secretKey: '' })
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('captcha.secretKey is empty'))
    vi.mocked(logger.error).mockClear()
    service('production')
    expect(logger.error).not.toHaveBeenCalled()
  })
})

describe('security.rateLimit in the Express config', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'trokky-limits-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const base = {
    schemas: [{ name: 'page', title: 'Page', type: 'document' as const, fields: [{ name: 'title', type: 'string' }] }],
    storage: {
      data: { adapter: 'filesystem-data', options: { contentDir: path.join(root, 'content') } },
      media: { adapter: 'filesystem-media', options: { mediaDir: path.join(root, 'media') } },
    },
  }

  it('should keep the budget sites already had when nothing is set', () => {
    for (const env of ['development', 'production'] as const) {
      expect(withDefaults({ ...base, env } as never).security.rateLimit).toMatchObject({ enabled: true, windowMs: 60_000, maxRequests: 1000 })
    }
  })

  it('should apply the numbers a site sets', async () => {
    const { core } = await TrokkyExpress.create({
      ...base,
      security: { rateLimit: { windowMs: 3_600_000, maxRequests: 3, limits: { search: { windowMs: 3_600_000, maxRequests: 1 } } } },
    } as never) as unknown as { core: import('../../core/index.js').TrokkyCore }
    for (let i = 0; i < 3; i++) await core.checkRateLimit('export')
    await expect(core.checkRateLimit('export')).rejects.toThrow(/Rate limit/)
    await core.checkRateLimit('search')
    await expect(core.checkRateLimit('search')).rejects.toThrow(/Rate limit/)
  })
})

describe('ended sessions on a unified storage adapter', () => {
  const build = (flows: boolean | 'without read') => {
    const states = new Map<string, AuthFlowState>()
    const methods = {
      saveAuthFlowState: async (state: AuthFlowState) => {
        await new Promise((resolve) => setImmediate(resolve))
        states.set(state.id, state)
      },
      getAuthFlowState: async (id: string) => states.get(id) ?? null,
      consumeAuthFlowState: async (id: string) => {
        const state = states.get(id) ?? null
        states.delete(id)
        return state
      },
    }
    if (flows === 'without read') delete (methods as Partial<typeof methods>).getAuthFlowState
    const data = new MemoryDataAdapter()
    const media = new MemoryMediaAdapter()
    const storage = new Proxy({} as StorageAdapter, {
      get: (_, name: string) => {
        if (flows && name in methods) return methods[name as keyof typeof methods]
        const owner = [data, media].find((adapter) => name in adapter) as Record<string, unknown> | undefined
        const value = owner?.[name]
        return typeof value === 'function' ? value.bind(owner) : value
      },
    })
    return () => new TrokkyCore({ storage: { adapter: 'memory', options: {} }, schemas: testSchemas }, storage, {
      jwtSecret: TEST_JWT_SECRET, enableEvents: false,
    })
  }
  const signedOut = async (start: () => TrokkyCore): Promise<string> => {
    const core = start()
    const user = await core.createUser({ username: 'marie', email: 'm@example.com', password: 'Correct-horse-9-battery', firstName: 'M', lastName: 'K', role: 'editor' })
    const token = await core.generateAuthToken(user)
    expect(await core.verifyAuthToken(token)).not.toBeNull()
    await core.revokeSession(token)
    return token
  }

  it('should be remembered by the adapter when it can', async () => {
    const start = build(true)
    const token = await signedOut(start)
    clearFallbackAuthFlowStates() // as after a restart
    expect(await start().verifyAuthToken(token)).toBeNull()
  })

  it('should not be undone or shortened through the record kept in this process', async () => {
    const at = (days: number): string => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
    const ended = { id: 'ended', kind: 'session_revoked' as const, data: {} }
    const later = at(61)
    await saveAuthFlowState(null, { ...ended, expiresAt: later })
    await saveAuthFlowState(null, { ...ended, expiresAt: at(31) })
    expect(await consumeAuthFlowState(null, 'ended', 'passkey')).toBeNull()
    expect((await getAuthFlowState(null, 'ended', 'session_revoked'))?.expiresAt).toBe(later)
  })

  it.each([false, 'without read'] as const)('should hold for every request in this process otherwise (%s)', async (flows) => {
    const start = build(flows)
    const token = await signedOut(start)
    const core = start()
    expect(await Promise.all(Array.from({ length: 5 }, () => core.verifyAuthToken(token)))).toEqual(Array(5).fill(null))
    expect(vi.mocked(console.warn).mock.calls.flat().some((line) => String(line).includes('signing out is remembered by this process only'))).toBe(true)
  })
})
