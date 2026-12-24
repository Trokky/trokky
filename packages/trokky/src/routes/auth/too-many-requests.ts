import type { RateLimitError } from '../../core/index.js'

/** How long to wait, in whole seconds, when the limit that refused knows it */
export function retryAfterHeader(error: RateLimitError): Record<string, string> {
  return error.retryAfterMs ? { 'Retry-After': String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))) } : {}
}
