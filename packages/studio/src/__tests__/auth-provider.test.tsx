/** A session that fails to renew ends, unless somebody else signed in meanwhile */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const api = vi.hoisted(() => ({
  post: vi.fn(),
  onUnauthorized: null as (() => Promise<boolean>) | null,
}))
vi.mock('@/services/api-client', () => ({ apiClient: api }))

const { AuthProvider } = await import('@/hooks/useAuth')
const { authStore } = await import('@/services/auth-store')

describe('AuthProvider recovery from a 401', () => {
  let refuse: () => void

  beforeEach(async () => {
    authStore.clear()
    authStore.persist('alice', 'alice-refresh')
    api.post.mockResolvedValue({ success: true, data: { valid: true, session: { username: 'alice' } } })
    authStore.setRefresher(() => new Promise(resolve => { refuse = () => resolve(null) }))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider><span /></AuthProvider>
      </QueryClientProvider>
    )
    await waitFor(() => expect(api.onUnauthorized).not.toBeNull())
  })

  it('ends the session when it cannot be renewed', async () => {
    const recovery = api.onUnauthorized!()
    await act(async () => refuse())
    expect(await recovery).toBe(false)
    expect(authStore.getToken()).toBeNull()
  })

  it('leaves alone the session of somebody who signed in meanwhile', async () => {
    const recovery = api.onUnauthorized!()
    await act(async () => {
      authStore.clear()
      authStore.persist('bob', 'bob-refresh')
      refuse()
    })
    expect(await recovery).toBe(false)
    expect(authStore.getToken()).toBe('bob')
  })
})
