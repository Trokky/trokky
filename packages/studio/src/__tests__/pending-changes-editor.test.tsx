/** The real DocumentEditor on a document whose changes wait: what it opens, where it saves. Only HTTP and rights are mocked. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider, useParams } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const { api } = vi.hoisted(() => ({
  api: { getSchema: vi.fn(), getDocument: vi.fn(), updateDocument: vi.fn(), get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))
vi.mock('@/services/api-client', async () => {
  const actual = await vi.importActual<object>('@/services/api-client')
  return { ...actual, apiClient: api, default: api }
})
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({
    loading: false,
    isAdmin: true,
    userPermissions: ['*'],
    hasSchemaPermission: () => true,
    hasPermission: () => true,
    hasGlobalPermission: () => true,
    hasAnyPermission: () => true,
    hasAllPermissions: () => true,
    hasAnySchemaPermission: () => true,
    canDeleteDocument: () => true,
    canPublish: true,
    user: { id: 'u1', role: 'admin', username: 'admin' },
    userId: 'u1',
    error: null,
    refetch: () => {},
    isEditor: false, isAuthor: false, isWriter: false, isViewer: false,
  }),
}))

vi.mock('@/hooks/useStructureContextSidebar', () => ({
  useStructureContextSidebar: () => {},
}))

import { StudioContextProvider } from '@/contexts/StudioContext'
import { ApiClientError } from '@/services/api-client'
import { DocumentEditor } from '../components/document/DocumentEditor'
import { PendingChangesList } from '../components/dashboard/PendingChangesList'

const ok = (data: unknown) => ({ success: true, data })
const published = { id: 'home', _type: 'page', _status: 'published', _revision: 1, title: 'Published title' }
const waiting = (title: string, revision = 'r1') =>
  ({ collection: 'page', documentId: 'home', data: { title }, baseRevision: 1, revision, updatedAt: '2026-01-01T00:00:00.000Z', updatedBy: 'tom' })
const url = '/collections/page/home/pending'

function Page() {
  const { id } = useParams()
  return <DocumentEditor schemaName="page" documentId={id === 'new' ? undefined : id} />
}
const open = () => {
  const router = createMemoryRouter([{ path: '/content/page/:id', element: <Page /> }], { initialEntries: ['/content/page/home'] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StudioContextProvider><RouterProvider router={router} /></StudioContextProvider>
    </QueryClientProvider>
  )
  return router
}
// The button says whether the site changes: 'common.save' when it does
const save = async (label = 'pendingChanges.save') => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: label })) })
}
const retitle = async (from: string, to: string, label?: string) => {
  fireEvent.change(await screen.findByDisplayValue(from), { target: { value: to } })
  await save(label)
}
const useSchema = (pendingChanges: boolean) =>
  api.getSchema.mockResolvedValue(ok({ schema: { name: 'page', title: 'Page', type: 'document', pendingChanges, fields: { title: { title: 'Title', type: 'string' } } } }))
const usePending = (pending: unknown) =>
  api.get.mockImplementation(async (path: string) => (path === url ? ok({ pending }) : { success: false, data: null }))

describe('DocumentEditor with pending changes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSchema(true)
    usePending(null)
    api.getDocument.mockResolvedValue(ok({ document: published }))
    api.put.mockResolvedValue(ok({ pending: waiting('Prepared', 'r2') }))
    api.updateDocument.mockResolvedValue(ok({ document: { ...published, title: 'Direct' } }))
  })

  it('saves apart from the published document, and says so', async () => {
    open()
    await retitle('Published title', 'Prepared')
    expect(api.put).toHaveBeenCalledWith(url, { data: expect.objectContaining({ title: 'Prepared' }), revision: null })
    expect(api.updateDocument).not.toHaveBeenCalled()
    await screen.findByText('pendingChanges.title')
  })

  it('reads again when the site changed since it was opened', async () => {
    open()
    await screen.findByDisplayValue('Published title')
    api.getDocument.mockResolvedValue(ok({ document: { ...published, _revision: 2, title: 'Same as theirs' } }))
    api.put.mockResolvedValue(ok({ pending: null }))
    await retitle('Published title', 'Same as theirs')
    await screen.findByDisplayValue('Same as theirs')
    expect(screen.queryByText('pendingChanges.title')).toBeNull()
    expect((screen.getByRole('button', { name: 'pendingChanges.save' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('compares with the site as it is, and reads it once only', async () => {
    open()
    await screen.findByDisplayValue('Published title')
    api.getDocument.mockClear()
    api.getDocument.mockResolvedValue(ok({ document: { ...published, _revision: 2, title: 'Their correction' } }))
    const mine = { ...waiting('Mine'), baseRevision: 2 }
    api.put.mockResolvedValue(ok({ pending: mine }))
    usePending(mine)
    await retitle('Published title', 'Mine')
    await waitFor(() => expect(api.getDocument).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByText('pendingChanges.review'))
    expect((await screen.findByRole('dialog')).textContent).toContain('Their correction')
    fireEvent.click(screen.getAllByText('common.cancel').at(-1)!)
    await retitle('Mine', 'Mine again')
    expect(api.put).toHaveBeenCalledTimes(2)
    expect(api.getDocument).toHaveBeenCalledTimes(1)
  })

  it('does not read again at each save while the site is ahead', async () => {
    api.getDocument.mockResolvedValue(ok({ document: { ...published, _revision: 4 } }))
    usePending({ ...waiting('Waiting title'), baseRevision: 3 })
    api.put.mockResolvedValue(ok({ pending: { ...waiting('Mine', 'r2'), baseRevision: 3 } }))
    open()
    await screen.findByDisplayValue('Waiting title')
    api.getDocument.mockClear()
    await retitle('Waiting title', 'Mine')
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(api.getDocument).not.toHaveBeenCalled()
  })

  it('opens what waits, and none of it on a new document', async () => {
    usePending(waiting('Waiting title'))
    const router = open()
    await screen.findByDisplayValue('Waiting title')
    await screen.findByText('pendingChanges.title')
    await act(async () => { await router.navigate('/content/page/new') })
    await waitFor(() => expect(screen.queryByDisplayValue('Waiting title')).toBeNull())
    expect(screen.queryByText('pendingChanges.title')).toBeNull()
  })

  it('asks before replacing what someone else saved meanwhile', async () => {
    usePending(waiting('Waiting title'))
    api.put.mockRejectedValueOnce(new ApiClientError('saved since', 409, 'CONFLICT'))
    const asked = vi.fn((event: Event) => (event as CustomEvent).detail.resolve(asked.mock.calls.length > 1))
    window.addEventListener('studio:confirm', asked)
    open()
    await retitle('Waiting title', 'Mine')
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1))
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(screen.getByDisplayValue('Mine')).toBeTruthy()

    api.put.mockRejectedValueOnce(new ApiClientError('saved since', 409, 'CONFLICT'))
    await save()
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3))
    expect(api.put.mock.calls[1][1]).toHaveProperty('revision', 'r1')
    expect(api.put.mock.calls[2][1]).not.toHaveProperty('revision')
    window.removeEventListener('studio:confirm', asked)
  })

  it('shows the published content to someone who cannot edit, and an error when what waits cannot be read', async () => {
    api.get.mockRejectedValue(new ApiClientError('no', 403))
    open()
    await screen.findByDisplayValue('Published title')
    api.get.mockRejectedValue(new ApiClientError('broken', 500))
    open()
    await screen.findByText('broken')
  })

  it('asks nothing when a save fails for another reason', async () => {
    const asked = vi.fn()
    window.addEventListener('studio:confirm', asked)
    api.put.mockRejectedValueOnce(new ApiClientError('too long', 400, 'VALIDATION_ERROR'))
    open()
    await retitle('Published title', 'Mine')
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(asked).not.toHaveBeenCalled()
    window.removeEventListener('studio:confirm', asked)
  })

  it('does not look for waiting changes on a draft, and saves it directly', async () => {
    api.getDocument.mockResolvedValue(ok({ document: { ...published, _status: 'draft' } }))
    open()
    await retitle('Published title', 'Direct', 'common.save')
    expect(api.updateDocument).toHaveBeenCalled()
    expect(api.get).not.toHaveBeenCalledWith(url)
  })

  it('saves directly without the option', async () => {
    useSchema(false)
    open()
    await retitle('Published title', 'Direct', 'common.save')
    expect(api.updateDocument).toHaveBeenCalled()
    expect(api.put).not.toHaveBeenCalled()
    expect(api.get).not.toHaveBeenCalledWith(url)
  })
})

describe('PendingChangesList', () => {
  const list = () => render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><PendingChangesList /></MemoryRouter></QueryClientProvider>
  )
  beforeEach(() => { vi.clearAllMocks() })
  it('links to what waits, and is not there when nothing does', async () => {
    api.get.mockResolvedValue(ok({ pending: [{ ...waiting('x'), title: 'Home page' }] }))
    list()
    expect((await screen.findByText('Home page')).closest('a')?.getAttribute('href')).toBe('/content/page/home')
    api.get.mockResolvedValue(ok({ pending: [] }))
    const { container } = list()
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    expect(container.innerHTML).toBe('')
  })
})
