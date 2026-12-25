/** An uploaded file must not act as a page of the site: #58 */
import { describe, expect, it } from 'vitest'
import type { HttpResponse } from '../../types/http.js'
import { createMockRequest, createTestRoutes, executeRoute } from '../helpers/test-helpers.js'

async function serve(type: string, name: string): Promise<HttpResponse> {
  const { routes, core } = await createTestRoutes()
  const media = await core.getMediaStorageAdapter().uploadFile(new File(['<svg/>'], name, { type }), { contentType: type } as never)
  return executeRoute(routes, createMockRequest({ method: 'GET', path: `/api/media/${media.id}/file` }))
}

describe('GET /media/:id/file headers', () => {
  it.each(['image/svg+xml', 'IMAGE/SVG+XML; charset=utf-8'])('should show %s sandboxed, without scripts', async (type) => {
    const { status, headers } = await serve(type, 'logo.svg')
    expect(status).toBe(200)
    expect(headers['Content-Disposition']).toMatch(/^inline/)
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['Content-Security-Policy']).toMatch(/default-src 'none'.*sandbox$/)
    expect(headers['Content-Security-Policy']).not.toMatch(/script|allow-/)
  })

  it('should send them with a variant too', async () => {
    const { routes, core } = await createTestRoutes()
    const { id } = await core.uploadMedia(new File(['x'], 'a.png', { type: 'image/png' }))
    const storage = core.getMediaStorageAdapter()
    await storage.updateFile!(id, { imageVariants: { small: { format: 'svg+xml' } } } as never)
    storage.getVariantContent = async () => Buffer.from('<svg/>')
    const { status, headers } = await executeRoute(routes, createMockRequest({ method: 'GET', path: `/api/media/${id}/variants/small` }))
    expect(status).toBe(200)
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['Content-Security-Policy']).toContain('sandbox')
  })

  it.each(['text/html', 'application/xhtml+xml', 'text/xml', 'image/unknown', ''])('should download %s', async (type) => {
    const { headers } = await serve(type, 'page.html')
    expect(headers['Content-Disposition']).toMatch(/^attachment/)
    expect(headers['Content-Security-Policy']).toContain('sandbox')
  })

  it.each(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'application/pdf', 'text/plain'])(
    'should keep showing %s in the browser', async (type) => {
      const { headers } = await serve(type, 'file.bin')
      expect(headers['Content-Disposition']).toMatch(/^inline/)
      expect(headers['X-Content-Type-Options']).toBe('nosniff')
      expect(headers['Content-Security-Policy']).toBeUndefined()
    }
  )
})
