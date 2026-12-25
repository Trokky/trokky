import { createHash } from 'crypto'
import { RateLimitError } from '../errors/index.js'
import { MemoryRateLimitStore, type RateLimitStore } from './rate-limit-store.js'

export interface RateLimitConfig {
  windowMs: number // Time window in milliseconds
  maxRequests: number // Max requests per window
  /**
   * The counter a call uses. By default each operation has one, shared by every caller, and a call
   * that says who it is about (`{ email }`, `{ ip }`) has its own.
   */
  keyGenerator?: (operation: string, context?: Record<string, unknown>) => string
  /**
   * Where counters live. Defaults to process memory, which is exact and free in
   * a single process. Supply a shared store on a runtime that spreads requests
   * across isolates, or the limit is silently multiplied by their number.
   */
  store?: RateLimitStore
  /**
   * How many units to take from the store at a time. `1` consults the store on
   * every request: exact, and the right choice for an in-process store. A larger
   * lease trades a bounded, fail-safe strictness for far fewer round trips, which
   * is what makes a shared store affordable on hot paths. See rate-limit-store.ts.
   */
  leaseSize?: number
  /**
   * Tighter limits for specific operations, keyed by operation name. An unauthenticated
   * endpoint that accepts a secret must not share the general 1000/min budget: that is a
   * guessing rate, not a request rate. Added to DEFAULT_OPERATION_LIMITS; naming one of
   * those replaces it.
   */
  limits?: Record<string, { windowMs: number; maxRequests: number }>
}

const MINUTE_MS = 60 * 1000

/** Limits every limiter starts with, on operations that take a secret or send an email */
export const DEFAULT_OPERATION_LIMITS: Readonly<Record<string, { windowMs: number; maxRequests: number }>> = {
  // Accepts a secret: a guessing budget, not a request budget
  claimInstance: { windowMs: MINUTE_MS, maxRequests: 10 },
  // Per email address, and per visitor address: each request sends an email
  'password-reset': { windowMs: 60 * MINUTE_MS, maxRequests: 3 },
  'password-reset-ip': { windowMs: 60 * MINUTE_MS, maxRequests: 20 },
  // Per user: each one sends an email
  'mfa-send-code': { windowMs: 15 * MINUTE_MS, maxRequests: 5 },
  // Per visitor address
  'password-reset-verify': { windowMs: 15 * MINUTE_MS, maxRequests: 20 }
}

/** One counter an attempt must fit in: at most `maxRequests` units in each `windowMs` */
export interface AttemptLimit {
  key: string
  windowMs: number
  maxRequests: number
}

/** A context in a fixed order and hashed, so a counter's key holds no email address or token */
function contextKey(operation: string, context?: Record<string, unknown>): string {
  const entries = Object.entries(context ?? {}).filter(([, value]) => value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))
  return entries.length > 0 ? `${operation}:${hashKey(JSON.stringify(entries))}` : operation
}

function hashKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32)
}

/** One isolate's unspent share of a window's quota. */
interface Lease {
  windowStart: number
  remaining: number
}

export class RateLimiter {
  private readonly defaultConfig: RateLimitConfig = {
    windowMs: 60 * 1000, // 1 minute
    maxRequests: 1000
  }

  private config: RateLimitConfig
  private readonly store: RateLimitStore
  private readonly memoryStore: MemoryRateLimitStore | null
  private readonly leaseSize: number
  private readonly leases = new Map<string, Lease>()

  constructor(config: Partial<RateLimitConfig> = {}) {
    this.config = {
      ...this.defaultConfig,
      ...config,
      limits: { ...DEFAULT_OPERATION_LIMITS, ...config.limits }
    }

    const store = config.store ?? new MemoryRateLimitStore()
    this.store = store
    // Kept typed so cleanup() can still prune, which only makes sense in memory.
    this.memoryStore = store instanceof MemoryRateLimitStore ? store : null
    this.leaseSize = Math.max(1, config.leaseSize ?? 1)
  }

  public async checkRateLimit(operation: string, context?: Record<string, unknown>): Promise<void> {
    const key = (this.config.keyGenerator ?? contextKey)(operation, context)
    const { windowMs, maxRequests } = this.config.limits?.[operation] ?? this.config

    const now = Date.now()
    const windowStart = Math.floor(now / windowMs) * windowMs

    const lease = this.leases.get(key)
    if (lease && lease.windowStart === windowStart && lease.remaining > 0) {
      lease.remaining -= 1
      return
    }

    const granted = await this.store.reserve({
      key,
      windowStart,
      windowMs,
      // A counter for one visitor or address is not leased: there are too many to hold credit for
      want: context ? 1 : this.leaseSize,
      max: maxRequests
    })

    if (granted <= 0) {
      // A spent lease from this window must not be resurrected by a later call.
      if (key === operation) this.leases.set(key, { windowStart, remaining: 0 })
      else this.leases.delete(key)
      throw new RateLimitError(operation, { retryAfterMs: windowStart + windowMs - now })
    }

    // One unit pays for this request; the rest is credit for the next ones. Nothing left is
    // nothing to remember: a key can come from a visitor, and each one kept is memory.
    if (granted > 1 || key === operation) this.leases.set(key, { windowStart, remaining: granted - 1 })
    else this.leases.delete(key)
  }

  /**
   * Take one unit from every limit, or throw and take none. Returns a function that gives the
   * units back, for an attempt that turned out right: only wrong ones then count.
   *
   * The unit is taken before the attempt is judged, so parallel guesses cannot all slip in ahead
   * of the first failure. Never leased: a guessing limit is exact.
   */
  public async reserveAttempt(operation: string, limits: AttemptLimit[], message?: string): Promise<() => Promise<void>> {
    const now = Date.now()
    const taken: { key: string; windowStart: number; windowMs: number }[] = []
    const giveBack = async (): Promise<void> => {
      for (const unit of taken.splice(0)) await this.store.release?.(unit)
    }

    for (const { key: name, windowMs, maxRequests } of limits) {
      const key = `${operation}:${hashKey(name)}`
      const windowStart = Math.floor(now / windowMs) * windowMs
      const granted = await this.store.reserve({ key, windowStart, windowMs, want: 1, max: maxRequests })
      if (granted <= 0) {
        await giveBack()
        throw new RateLimitError(operation, { message, retryAfterMs: windowStart + windowMs - now })
      }
      taken.push({ key, windowStart, windowMs })
    }
    return giveBack
  }

  /**
   * True the first time `key` is seen in the window around `at` and false after, however many
   * callers ask at once: what makes a one-time code work once. A code that belongs to a moment
   * passes that moment as `at`, so that no window can end between two uses of it.
   */
  public async claimOnce(operation: string, key: string, windowMs: number, at = Date.now()): Promise<boolean> {
    const windowStart = Math.floor(at / windowMs) * windowMs
    return (await this.store.reserve({
      key: `${operation}:${hashKey(key)}`, windowStart, windowMs, want: 1, max: 1
    })) > 0
  }

  /** Undo a claim whose use failed; the same arguments as claimOnce */
  public async releaseClaim(operation: string, key: string, windowMs: number, at = Date.now()): Promise<void> {
    await this.store.release?.({
      key: `${operation}:${hashKey(key)}`, windowStart: Math.floor(at / windowMs) * windowMs, windowMs
    })
  }

  /**
   * Drop bookkeeping for windows that are well past. Only meaningful for the
   * in-memory store; a shared store expires its own rows.
   */
  public cleanup(): void {
    const now = Date.now()
    const cutoff = now - this.config.windowMs * 2

    for (const [key, lease] of this.leases.entries()) {
      if (lease.windowStart < cutoff) {
        this.leases.delete(key)
      }
    }
    this.memoryStore?.cleanup(this.config.windowMs, now)
  }

  /**
   * Requests left in the current window, as far as this instance can tell.
   * With a shared store and a lease larger than one this is a local view: it
   * counts what this instance still holds, not what every instance has spent.
   */
  public getRemainingRequests(operation: string): number {
    const now = Date.now()
    const { windowMs, maxRequests } = this.config.limits?.[operation] ?? this.config
    const windowStart = Math.floor(now / windowMs) * windowMs

    if (this.memoryStore) {
      const used = this.memoryStore.used(operation, windowStart)
      const held = this.leases.get(operation)
      const unspent = held && held.windowStart === windowStart ? held.remaining : 0
      // `used` counts leased units, some of which are still in hand.
      return Math.max(0, maxRequests - used + unspent)
    }

    const lease = this.leases.get(operation)
    return lease && lease.windowStart === windowStart ? lease.remaining : maxRequests
  }
}

export { MemoryRateLimitStore } from './rate-limit-store.js'
export type { RateLimitStore, RateLimitReservation } from './rate-limit-store.js'
