import { afterEach, describe, expect, it, vi } from 'vitest'
import { HttpClient } from '../http/client.js'
import { createAstroMediaProxy } from '../server/media-proxy.js'

const respond = (headers: Record<string, string>): void => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 200, headers })))
}
const get = (config = {}): Promise<Response> =>
  createAstroMediaProxy({ apiUrl: 'http://api.test', apiToken: 't', ...config })({ params: { path: 'abc/file' } })

describe('media proxy headers', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('should pass on what the API says about opening the file', async () => {
    const csp = "default-src 'none'; sandbox"
    respond({ 'Content-Type': 'image/svg+xml', 'Content-Security-Policy': csp, 'Content-Disposition': 'inline; filename="a.svg"', 'Set-Cookie': 'a=b' })
    const { headers } = await get()
    expect(headers.get('content-security-policy')).toBe(csp)
    expect(headers.get('content-disposition')).toBe('inline; filename="a.svg"')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('set-cookie')).toBeNull()
  })

  it('should send nosniff with an older API, and let the site set its own headers', async () => {
    respond({ 'Content-Type': 'image/png' })
    const { headers } = await get({ responseHeaders: { 'X-Frame-Options': 'DENY' } })
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.has('content-security-policy')).toBe(false)
    expect(headers.get('x-frame-options')).toBe('DENY')
  })
})

describe('logout', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('should send the refresh token, which names the session after the access token expired', async () => {
    const fetchMock = vi.fn(async () => new Response('{"success":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new HttpClient({ baseUrl: 'http://api.test', token: 'a', refreshToken: 'r' })
    await client.logout()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/auth/logout')
    expect(JSON.parse(init.body as string)).toEqual({ refreshToken: 'r' })
  })
  it('should end on the server the session it renewed, and stay signed in until then', async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(
      JSON.stringify(url.includes('/auth/refresh')
        ? { success: true, data: { token: 'a2', refreshToken: 'r2', user: {}, expiresAt: '2030-01-01T00:00:00.000Z' } }
        : { success: true, data: {} }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    ))
    vi.stubGlobal('fetch', fetchMock)
    const client = new HttpClient({ baseUrl: 'http://api.test', token: 'a', refreshToken: 'r' })
    await client.refreshAuth()
    expect(client.getTokens()).toEqual({ accessToken: 'a2', refreshToken: 'r2', expiresAt: Date.parse('2030-01-01T00:00:00.000Z') })
    await client.logout()
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(url).toContain('/auth/logout')
    expect(JSON.parse(init.body as string)).toEqual({ refreshToken: 'r2' })
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer a2')
  })
  it('should end the session when only the refresh token is known', async () => {
    const fetchMock = vi.fn(async () => new Response('{"success":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new HttpClient({ baseUrl: 'http://api.test', refreshToken: 'r' })
    expect(client.isAuthenticated()).toBe(false)
    await client.logout()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/auth/logout')
    expect(JSON.parse(init.body as string)).toEqual({ refreshToken: 'r' })
  })
})
