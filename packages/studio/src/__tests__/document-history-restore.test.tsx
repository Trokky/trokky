/**
 * Bringing a document back to an earlier version from its History panel: the person sees what
 * will change before anything is saved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DocumentHistoryPanel } from '../components/document/DocumentHistoryPanel'

const { get, post, showToast } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), showToast: vi.fn() }))

vi.mock('@trokky/trokky/i18n', () => ({ useT: () => ({ t: (key: string) => key }) }))
vi.mock('@/services/api-client', () => ({ apiClient: { get, post } }))
vi.mock('@/contexts/StudioContext', () => ({ useStudioContext: () => ({ utils: { showToast } }) }))

const entry = (id: string, before: string | undefined, after: string, collection = 'posts') => ({
  id,
  documentId: 'first',
  collection,
  operation: before === undefined ? 'create' : 'update',
  actorId: 'user-1',
  actorType: 'user',
  actorUsername: 'marie',
  timestamp: '2026-01-01T00:00:00.000Z',
  revision: 1,
  changes: { ...(before === undefined ? {} : { before: { title: before } }), after: { title: after } },
})

const LOGS = [entry('a3', 'Two', 'Three'), entry('a2', 'One', 'Two'), entry('a1', undefined, 'One'), entry('p1', undefined, 'Page', 'pages')]

const open = async (props: Partial<Parameters<typeof DocumentHistoryPanel>[0]> = {}) => {
  const onRestored = vi.fn(async () => undefined)
  const view = render(<DocumentHistoryPanel documentId="first" collection="posts" canRestore onRestored={onRestored} {...props} />)
  await waitFor(() => expect(screen.getAllByTitle('auditEntry.showDetails')).toHaveLength(3))
  for (const button of screen.getAllByTitle('auditEntry.showDetails')) fireEvent.click(button)
  return { ...view, onRestored }
}

describe('restoring from the History panel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    get.mockResolvedValue({ success: true, data: { auditLogs: LOGS } })
    post.mockImplementation(async (_url: string, { dryRun }: { dryRun: boolean }) => ({
      success: true,
      data: dryRun ? { before: { title: 'Three' }, after: { title: 'One again' } } : { document: { title: 'One again' } },
    }))
  })

  it('shows the result first, and saves only when confirmed', async () => {
    const { onRestored } = await open()
    // The name the history recorded, with no look at the accounts
    expect(screen.getAllByText('marie')).toHaveLength(3)
    expect(get).toHaveBeenCalledTimes(1)
    // Every version but the current one
    expect(screen.getAllByText('auditEntry.restoreVersion')).toHaveLength(2)
    fireEvent.click(screen.getAllByText('auditEntry.restoreVersion')[1])

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('One again')
    expect(dialog.textContent).not.toContain('documentHistory.restoreUnsaved')
    expect(post.mock.calls).toEqual([['/collections/posts/first/restore', { auditId: 'a1', version: 'after', dryRun: true }]])
    expect(onRestored).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(screen.getByText('documentHistory.restoreConfirm')) })
    expect(post).toHaveBeenLastCalledWith('/collections/posts/first/restore', { auditId: 'a1', version: 'after', dryRun: false })
    expect(onRestored).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('saves nothing when cancelled, and warns about unsaved changes', async () => {
    await open({ hasUnsavedChanges: true })
    fireEvent.click(screen.getAllByText('auditEntry.restoreBefore')[0])
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('documentHistory.restoreUnsaved')
    expect(post).toHaveBeenLastCalledWith('/collections/posts/first/restore', { auditId: 'a3', version: 'before', dryRun: true })
    fireEvent.click(screen.getByText('common.cancel'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('offers nothing to someone who cannot edit', async () => {
    await open({ canRestore: false })
    expect(screen.queryByText('auditEntry.restoreVersion')).toBeNull()
    expect(screen.queryByText('auditEntry.restoreBefore')).toBeNull()
  })

  it('says why a version could not be restored', async () => {
    post.mockRejectedValue(new Error('title: is required'))
    const { onRestored } = await open()
    fireEvent.click(screen.getAllByText('auditEntry.restoreVersion')[0])
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('title: is required', 'error'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onRestored).not.toHaveBeenCalled()
  })

  it('treats an answer without success as a failure', async () => {
    post.mockResolvedValue({ success: false, error: { message: 'Not now' } })
    await open()
    fireEvent.click(screen.getAllByText('auditEntry.restoreVersion')[0])
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Not now', 'error'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows every field that changes, also one whose name starts with _', async () => {
    post.mockResolvedValue({ success: true, data: { before: { _thumbnail: 'new-image' }, after: { _thumbnail: 'old-image' } } })
    await open()
    fireEvent.click(screen.getAllByText('auditEntry.restoreVersion')[0])
    expect((await screen.findByRole('dialog')).textContent).toContain('old-image')
  })

  it('starts long texts where they differ, and leaves short ones whole', async () => {
    const long = 'The same words again and again. '.repeat(10)
    post.mockResolvedValue({ success: true, data: { before: { a: `${long}NEW`, b: `${long.slice(0, 60)}new`, c: long, d: [{ text: `${long}TWO` }] }, after: { a: `${long}OLD`, b: `${long.slice(0, 60)}old`, c: `${long.slice(0, 60)}one`, d: [{ text: `${long}ONE` }] } } })
    await open()
    fireEvent.click(screen.getAllByText('auditEntry.restoreVersion')[0])
    const text = (await screen.findByRole('dialog')).textContent
    for (const part of ['NEW', 'OLD', 'ONE', 'TWO', `${long.slice(0, 60)}old`, `${long.slice(0, 60)}one`]) expect(text).toContain(part)
  })

  it('reaches older versions, and offers the state before the first change only at the end', async () => {
    const many = Array.from({ length: 65 }, (_, i) => entry(`m${i}`, `${i}`, `${i + 1}`))
    get.mockImplementation(async (_url: string, { params }: { params: { limit: number } }) => ({ success: true, data: { auditLogs: many.slice(0, params.limit), pagination: { hasMore: many.length >= params.limit } } }))
    render(<DocumentHistoryPanel documentId="first" collection="posts" canRestore />)
    await waitFor(() => expect(screen.getAllByTitle('auditEntry.showDetails')).toHaveLength(10))
    fireEvent.click(screen.getByText('documentHistory.moreChanges'))
    await waitFor(() => expect(screen.getAllByTitle('auditEntry.showDetails')).toHaveLength(60))
    // The last one loaded is not the first change
    fireEvent.click(screen.getAllByTitle('auditEntry.showDetails')[59])
    expect(screen.queryByText('auditEntry.restoreBefore')).toBeNull()
    fireEvent.click(screen.getByTitle('auditEntry.hideDetails'))
    fireEvent.click(screen.getByText('documentHistory.moreChanges'))
    await waitFor(() => expect(screen.getAllByTitle('auditEntry.showDetails')).toHaveLength(65))
    expect(screen.queryByText('documentHistory.moreChanges')).toBeNull()
    fireEvent.click(screen.getAllByTitle('auditEntry.showDetails')[64])
    expect(screen.getAllByText('auditEntry.restoreBefore')).toHaveLength(1)
  })

  it('can go on when the first page holds nothing of this document', async () => {
    get.mockResolvedValueOnce({ success: true, data: { auditLogs: [entry('p1', undefined, 'Page', 'pages')], pagination: { hasMore: true } } })
    render(<DocumentHistoryPanel documentId="first" collection="posts" />)
    const more = await screen.findByText('documentHistory.moreChanges')
    expect(screen.queryByText('documentHistory.noHistory')).toBeNull()
    fireEvent.click(more)
    await waitFor(() => expect(screen.getAllByTitle('auditEntry.showDetails')).toHaveLength(3))
  })

  it('reads the history again after a save', async () => {
    const { rerender } = await open({ revision: 1 })
    rerender(<DocumentHistoryPanel documentId="first" collection="posts" revision={2} />)
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  })
})
