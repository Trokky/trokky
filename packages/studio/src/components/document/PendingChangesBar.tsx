/**
 * PendingChangesBar - Says that the site does not show these changes yet, and applies or discards them
 */

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog.js';
import { useStudioContext } from '@/contexts/StudioContext';
import { apiClient, ApiClientError } from '@/services/api-client';
import { createStudioLogger } from '@/utils/logger';
import { useT } from '@trokky/trokky/i18n';
import { ChangesDiff } from './ChangesDiff';
import { useDocumentEditor } from './DocumentEditorContext';
import { withPendingChanges } from './pendingChanges.js';

const logger = createStudioLogger('PendingChangesBar');

export function PendingChangesBar() {
  const { t } = useT('studio');
  const { schema, pendingChanges, publishedDocument, hasPublishPermission, isReadOnly, hasUnsavedChanges, saving, onReload } = useDocumentEditor();
  const showToast = useStudioContext()?.utils?.showToast;
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);

  if (!pendingChanges || !publishedDocument) return null;

  const publishedChanged = (publishedDocument._revision ?? 1) !== pendingChanges.baseRevision;
  // The editor adds `_type` to what it saves: not a change anyone made
  const after = withPendingChanges(publishedDocument, pendingChanges);
  const path = `/collections/${schema.name}/${pendingChanges.documentId}/pending`;

  const run = async (action: () => Promise<{ success: boolean; error?: { message?: string } }>, done: string) => {
    setWorking(true);
    try {
      const response = await action();
      if (!response.success) throw new Error(response.error?.message);
      showToast?.(done, 'success');
    } catch (err) {
      logger.error('Failed to apply or discard changes', err);
      const changedSince = err instanceof ApiClientError && err.code === 'CONFLICT';
      showToast?.(changedSince ? t('pendingChanges.conflict') : (err instanceof Error && err.message) || t('pendingChanges.error'), 'error');
    }
    // After a refusal too: something changed since this was read
    setOpen(false);
    setWorking(false);
    await onReload();
  };

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 px-6 py-2 border-b border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20"
    >
      <p className="text-sm text-amber-800 dark:text-amber-200">
        <span className="font-medium">{t('pendingChanges.title')}</span>{' '}
        {pendingChanges.updatedBy
          ? t('pendingChanges.explanationBy', { name: pendingChanges.updatedBy })
          : t('pendingChanges.explanation')}
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={hasUnsavedChanges || saving}
        title={hasUnsavedChanges ? t('pendingChanges.saveFirst') : undefined}
      >
        {hasPublishPermission ? t('pendingChanges.review') : t('pendingChanges.view')}
      </Button>

      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          size="lg"
          title={t('pendingChanges.dialogTitle')}
          description={hasPublishPermission ? t('pendingChanges.dialogApply') : t('pendingChanges.dialogWait')}
        >
          <Dialog.Body>
            {publishedChanged && (
              <p className="mb-3 text-sm text-red-600 dark:text-red-400">{t('pendingChanges.publishedChanged')}</p>
            )}
            <ChangesDiff
              before={{ ...publishedDocument, _type: after._type }}
              after={after}
              operation="update"
              contentOnly
              complete
            />
          </Dialog.Body>
          <Dialog.Footer>
            <Button
              variant="ghost"
              className="mr-auto text-red-600 dark:text-red-400"
              disabled={working || isReadOnly}
              onClick={() => run(() => apiClient.delete(path), t('pendingChanges.discarded'))}
            >
              {t('pendingChanges.discard')}
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            {hasPublishPermission && (
              <Button
                disabled={working || isReadOnly}
                onClick={() => run(
                  () => apiClient.post(`${path}/apply`, { revision: pendingChanges.revision, force: publishedChanged }),
                  t('pendingChanges.applied')
                )}
              >
                {publishedChanged ? t('pendingChanges.applyAnyway') : t('pendingChanges.apply')}
              </Button>
            )}
          </Dialog.Footer>
        </Dialog>
      )}
    </div>
  );
}
