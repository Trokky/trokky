/**
 * What ties a sign-in to the password it was made with, and lets one be ended.
 *
 * Tokens are signed, not stored, so on their own they stand until they expire. Each one
 * therefore carries a fingerprint of the password hash (`pwd`): changing the password, however it
 * is done, changes the hash, and every token made before stops matching in the same write. And
 * each carries the id of its session (`sid`), shared by an access token, its refresh token and
 * all their renewals, so signing out can end that session and no other.
 */

import { createHmac } from 'crypto'

/** Keyed, because a token's payload can be read by whoever holds it */
export function passwordFingerprint(passwordHash: string | undefined, secret: string): string {
  return createHmac('sha256', secret).update(`password:${passwordHash ?? ''}`).digest('hex').slice(0, 32)
}

const YEAR_MS = 31_557_600_000
const LIFETIME_UNITS: readonly [RegExp, number][] = [
  [/^(ms|msecs?|milliseconds?|)$/, 1],
  [/^(s|secs?|seconds?)$/, 1000],
  [/^(m|mins?|minutes?)$/, 60_000],
  [/^(h|hrs?|hours?)$/, 3_600_000],
  [/^(d|days?)$/, 86_400_000],
  [/^(w|weeks?)$/, 604_800_000],
  [/^(mo|months?)$/, YEAR_MS / 12],
  [/^(y|yrs?|years?)$/, YEAR_MS]
]

/**
 * Milliseconds in a token lifetime such as "2h" or "60 days", in every form the crypto adapters
 * accept (a number is seconds). One not understood counts as ten years: whoever asks needs an upper bound.
 */
export function lifetimeMs(lifetime: string | number | undefined): number {
  if (!lifetime) return 0
  if (typeof lifetime === 'number') return lifetime * 1000
  const match = /^(\d*\.?\d+)\s*([a-z]*)$/i.exec(lifetime.trim())
  const unit = match && LIFETIME_UNITS.find(([name]) => name.test(match[2].toLowerCase()))?.[1]
  return unit ? Number(match[1]) * unit : 10 * YEAR_MS
}
