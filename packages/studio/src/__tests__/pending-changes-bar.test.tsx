/** Changes that wait: what the person is told, and what applying or discarding sends. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChangesDiff } from '../components/document/ChangesDiff'
import { DocumentEditorProvider, type DocumentEditorContextType } from '../components/document/DocumentEditorContext'
import { PendingChangesBar } from '../components/document/PendingChangesBar'
import { ApiClientError } from '../services/api-client'
import { withPendingChanges } from '../components/document/pendingChanges'

const { api, showToast } = vi.hoisted(() => ({ api: { post: vi.fn(), delete: vi.fn() }, showToast: vi.fn() }))
vi.mock('@trokky/trokky/i18n', () => ({ useT: () => ({ t: (key: string) => key }) }))
vi.mock('@/services/api-client', async () => ({ ...(await vi.importActual<object>('@/services/api-client')), apiClient: api }))
vi.mock('@/contexts/StudioContext', () => ({ useStudioContext: () => ({ utils: { showToast } }) }))

const pending = { collection: 'pages', documentId: 'home', data: { title: `New ${'long '.repeat(60)}the very end`, _type: 'pages' }, baseRevision: 3, revision: 'r2', updatedAt: '2026-01-01T00:00:00.000Z', updatedBy: 'tom' }
const published = { id: 'home', _revision: 3, _status: 'published', title: 'Old', subtitle: 'gone' }

const show = (context: Partial<DocumentEditorContextType> = {}) => {
  const onReload = vi.fn(async () => undefined)
  render(
    <DocumentEditorProvider value={{
      schema: { name: 'pages' }, pendingChanges: pending, publishedDocument: published,
      hasPublishPermission: true, isReadOnly: false, hasUnsavedChanges: false, saving: false, onReload, ...context,
    } as unknown as DocumentEditorContextType}>
      <PendingChangesBar />
    </DocumentEditorProvider>
  )
  return onReload
}

describe('PendingChangesBar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.post.mockResolvedValue({ success: true })
    api.delete.mockResolvedValue({ success: true })
  })

  it('applies what was looked at, after showing it', async () => {
    const onReload = show()
    fireEvent.click(screen.getByText('pendingChanges.review'))
    const dialog = screen.getByRole('dialog')
    for (const text of ['Old', 'New', 'gone', 'the very end']) expect(dialog.textContent).toContain(text)
    expect(dialog.textContent).not.toContain('pendingChanges.publishedChanged')
    expect(dialog.textContent).not.toContain('_type')
    await act(async () => { fireEvent.click(screen.getByText('pendingChanges.apply')) })
    expect(api.post).toHaveBeenCalledWith('/collections/pages/home/pending/apply', { revision: 'r2', force: false })
    expect(onReload).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(showToast).toHaveBeenCalledWith('pendingChanges.applied', 'success')
  })

  it('warns when the published version changed since', async () => {
    show({ publishedDocument: { ...published, _revision: 4 } })
    fireEvent.click(screen.getByText('pendingChanges.review'))
    expect(screen.getByRole('dialog').textContent).toContain('pendingChanges.publishedChanged')
    await act(async () => { fireEvent.click(screen.getByText('pendingChanges.applyAnyway')) })
    expect(api.post).toHaveBeenCalledWith('/collections/pages/home/pending/apply', { revision: 'r2', force: true })
  })

  it('lets someone who cannot publish look and discard only', async () => {
    const onReload = show({ hasPublishPermission: false })
    fireEvent.click(screen.getByText('pendingChanges.view'))
    expect(screen.queryByText('pendingChanges.apply')).toBeNull()
    await act(async () => { fireEvent.click(screen.getByText('pendingChanges.discard')) })
    expect(api.delete).toHaveBeenCalledWith('/collections/pages/home/pending')
    expect(onReload).toHaveBeenCalledTimes(1)
  })

  it('says why it was refused, and reads again', async () => {
    api.post.mockRejectedValue(new Error('edited since'))
    const onReload = show()
    fireEvent.click(screen.getByText('pendingChanges.review'))
    fireEvent.click(screen.getByText('pendingChanges.apply'))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('edited since', 'error'))
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1))
  })

  it('says in the person\'s language that something changed', async () => {
    api.post.mockRejectedValue(new ApiClientError('edited since', 409, 'CONFLICT'))
    show()
    fireEvent.click(screen.getByText('pendingChanges.review'))
    fireEvent.click(screen.getByText('pendingChanges.apply'))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('pendingChanges.conflict', 'error'))
  })

  it('waits for unsaved changes to be saved, and stays away when nothing waits', () => {
    show({ hasUnsavedChanges: true })
    expect((screen.getByText('pendingChanges.review') as HTMLButtonElement).disabled).toBe(true)
    show({ pendingChanges: null })
    expect(screen.getAllByRole('status')).toHaveLength(1)
  })
})

describe('withPendingChanges', () => {
  it('keeps no content of its own, with an underscore either', () => {
    expect(withPendingChanges({ ...published, _thumbnail: 'old' }, pending)).not.toHaveProperty('_thumbnail')
  })
  it('takes all content from the changes and the rest from the document', () => {
    expect(withPendingChanges(published, pending)).toEqual({ id: 'home', _revision: 3, _status: 'published', ...pending.data })
    expect(withPendingChanges(published, null)).toBe(published)
  })
})

describe('ChangesDiff with rich text', () => {
  const text = (before: string, after: string) => {
    const { container } = render(<ChangesDiff before={{ body: before }} after={{ body: after }} operation="update" contentOnly />)
    return container.textContent
  }
  it('shows words, not markup', () => {
    const shown = text('<p>One</p><p>Two &amp; three</p>', '<p>One</p><p>Two &amp; <b>four</b></p>')
    expect(shown).toContain('One Two & three')
    expect(shown).toContain('One Two & four')
    expect(shown).not.toContain('<')
  })
  it('shows links and images that changed along with the words', () => {
    const shown = text('<p>Hello <a href="https://good.test">us</a></p>', '<p>Hello there <a href="https://bad.test">us</a><img src="x.png"></p><script>run()</script>')
    for (const part of ['https://good.test', 'https://bad.test', 'x.png', 'run()']) expect(shown).toContain(part)
  })
  it('shows a value that was not text before', () => {
    const { container } = render(<ChangesDiff before={{ body: { text: 'previous' } }} after={{ body: '<p class="x">Next</p>' }} operation="update" contentOnly complete />)
    expect(container.textContent).toContain('previous')
  })
  it('leaves text that only looks like a tag', () => {
    expect(text('<p>Write to Jean</p>', '<p>Write to Jean</p> or <jean@example.com>')).toContain('<jean@example.com>')
    expect(text('if a<b then c>d is true', 'if a<b then c>d is false')).toContain('a<b then c>d')
  })
  it('shows a link that moved to other words', () => {
    const shown = text('<p>Pay <a href="/bank">us</a>. Ignore links.</p>', '<p>Pay us. <a href="/bank">Ignore</a> links!</p>')
    expect(shown).toContain('<a href="/bank">Ignore</a>')
  })
  it('shows every change of a long text when someone decides on it', () => {
    const long = (a: string, b: string) => ({ body: `${'x'.repeat(80)}${a}${'y'.repeat(500)}${b}${'z'.repeat(80)}` })
    const { container } = render(<ChangesDiff before={long('five', 'old')} after={long('six', 'new')} operation="update" contentOnly complete />)
    expect(container.textContent).toContain('ynewz')
    expect(container.textContent).not.toContain('z'.repeat(60))
  })
  it('shows the markup when only that differs', () => {
    expect(text('<p>One</p>', '<h2>One</h2>')).toContain('<h2>One</h2>')
  })
  it('sees no change between empty and never filled', () => {
    const { container } = render(<ChangesDiff before={{ body: undefined }} after={{ body: null }} operation="update" contentOnly />)
    expect(container.textContent).toContain('noVisibleChanges')
  })
})
