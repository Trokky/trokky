/** What the sidebar tells the History panel: who may restore, and what to do afterwards. */
import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { DocumentEditorProvider, type DocumentEditorContextType } from '../components/document/DocumentEditorContext'
import { DocumentSidebar } from '../components/document/DocumentSidebar'

const { panel } = vi.hoisted(() => ({ panel: vi.fn((_props: Record<string, unknown>) => null) }))

vi.mock('@trokky/trokky/i18n', () => ({ useT: () => ({ t: (key: string) => key }) }))
vi.mock('react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/services/api-client', () => ({ apiClient: { get: vi.fn(async () => ({ success: false })) } }))
vi.mock('@/contexts/StudioContext', () => ({ useStudioContext: () => ({ utils: {} }) }))
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ canDeleteDocument: () => false }) }))
vi.mock('../components/document/DocumentHistoryPanel', () => ({ DocumentHistoryPanel: panel }))

describe('the History panel in the sidebar', () => {
  it.each([[false, true], [true, false]])('read-only %s: may restore %s', (isReadOnly, canRestore) => {
    const onReload = vi.fn(async () => undefined)
    const value = {
      schema: { name: 'posts', fields: {} },
      document: { id: 'first', _revision: 7 },
      documentState: 'draft',
      isNewDocument: false,
      isMobileSidebarOpen: false,
      onToggleMobileSidebar: vi.fn(),
      isReadOnly,
      hasUnsavedChanges: true,
      onReload,
    } as unknown as DocumentEditorContextType
    render(<DocumentEditorProvider value={value}><DocumentSidebar /></DocumentEditorProvider>)
    expect(panel.mock.lastCall?.[0]).toMatchObject({
      documentId: 'first', collection: 'posts', revision: 7, canRestore, hasUnsavedChanges: true, onRestored: onReload,
    })
  })
})
