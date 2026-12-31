/**
 * DocumentHistoryPanel - Shows audit history for a document
 * 
 * Displays chronological list of all changes made to a document
 * with details about who made what changes when
 */

import { useState, useEffect } from 'react';
import {
  ClockIcon,
  ArrowPathIcon
} from '@heroicons/react/24/outline';
import { apiClient } from '@/services/api-client';
import { createStudioLogger } from '@/utils/logger';
import { AuditLogEntry } from './AuditLogEntry';
import { ChangesDiff } from './ChangesDiff';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog.js';
import { useStudioContext } from '@/contexts/StudioContext';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useT } from '@trokky/trokky/i18n';

const logger = createStudioLogger('DocumentHistoryPanel');

interface AuditLog {
  id: string;
  documentId: string;
  collection: string;
  operation: 'create' | 'update' | 'delete' | 'publish' | 'unpublish' | 'restore';
  actorId: string;
  actorType: 'user' | 'api' | 'system' | 'webhook';
  actorUsername?: string;
  changes?: {
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    fields?: string[];
  };
  timestamp: string;
  revision: number;
  ipAddress?: string;
  userAgent?: string;
  sessionId?: string;
  metadata?: Record<string, unknown>;
}

interface DocumentHistoryPanelProps {
  documentId: string;
  collection: string;
  isVisible?: boolean;
  /** Changes with each save, so that the list follows */
  revision?: number;
  canRestore?: boolean;
  hasUnsavedChanges?: boolean;
  /** A restored version waits to be applied, as any change to this document */
  savesWait?: boolean;
  onRestored?: () => Promise<void>;
}

interface PendingRestore {
  auditId: string;
  version: 'after' | 'before';
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

const SHOWN_AT_FIRST = 10;
const PAGE = 50;

export function DocumentHistoryPanel({
  documentId,
  collection,
  isVisible = true,
  revision,
  canRestore = false,
  hasUnsavedChanges = false,
  savesWait = false,
  onRestored
}: DocumentHistoryPanelProps) {
  const { t } = useT('studio');
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedEntries, setExpandedEntries] = useState<Set<string>>(new Set());

  const [shown, setShown] = useState(SHOWN_AT_FIRST);
  const [hasOlder, setHasOlder] = useState(false);
  const limit = Math.max(PAGE, shown);
  const [pending, setPending] = useState<PendingRestore | null>(null);
  const [restoring, setRestoring] = useState(false);
  const showToast = useStudioContext()?.utils?.showToast;

  // Load audit logs when component mounts, documentId changes or the document is saved
  useEffect(() => {
    if (documentId && isVisible) {
      loadAuditLogs();
    }
  }, [documentId, isVisible, revision, limit]);

  // Resolve user ID to username
  const resolveUsername = async (userId: string, cache: Record<string, string>): Promise<string> => {
    if (cache[userId]) return cache[userId];
    if (userId === 'system') return 'System';

    try {
      const response = await apiClient.get(`/users/${userId}`);
      if (response.success && (response.data as any)?.user) {
        const user = (response.data as any).user;
        return user.username || user.name || user.email || 'User';
      }
    } catch {
      // Silently fail - will use fallback
    }

    return userId.startsWith('user-') ? 'User' : userId;
  };

  const loadAuditLogs = async () => {
    if (!documentId) return;

    setLoading(true);
    setError(null);

    try {
      logger.debug('Loading audit logs for document', { documentId, collection });

      const response = await apiClient.get(`/audit-logs/documents/${documentId}`, {
        params: {
          limit,
          offset: 0
        }
      });

      if (response.success && (response.data as any)?.auditLogs) {
        setHasOlder((response.data as any).pagination?.hasMore === true);
        // Another collection may have a document with the same id
        const logs = (response.data as any).auditLogs.filter((log: AuditLog) => log.collection === collection);

        // Look up the names the history did not record: reading accounts needs a right most editors lack
        const usernameCache: Record<string, string> = {};
        const uniqueActorIds = [...new Set(logs.filter((l: any) => !l.actorUsername).map((l: any) => l.actorId).filter(Boolean))];

        for (const actorId of uniqueActorIds) {
          usernameCache[actorId as string] = await resolveUsername(actorId as string, usernameCache);
        }

        // Enrich logs with resolved usernames
        const enrichedLogs = logs.map((log: any) => ({
          ...log,
          actorUsername: log.actorUsername || usernameCache[log.actorId]
        }));

        setAuditLogs(enrichedLogs);
        logger.info('Audit logs loaded successfully', {
          documentId,
          count: enrichedLogs.length
        });
      } else {
        logger.warn('Failed to load audit logs', response);
        setError(t('documentHistory.loadError'));
      }
    } catch (err: any) {
      logger.error('Error loading audit logs', err);

      if (err.response?.status === 501) {
        setError(t('documentHistory.notAvailable'));
      } else {
        setError(t('documentHistory.loadError'));
      }
    } finally {
      setLoading(false);
    }
  };

  const toggleEntryExpansion = (entryId: string) => {
    const newExpanded = new Set(expandedEntries);
    if (newExpanded.has(entryId)) {
      newExpanded.delete(entryId);
    } else {
      newExpanded.add(entryId);
    }
    setExpandedEntries(newExpanded);
  };

  const restore = async (auditId: string, version: 'after' | 'before', dryRun: boolean) => {
    setRestoring(true);
    try {
      const response = await apiClient.post<Pick<PendingRestore, 'before' | 'after'> & { pending?: unknown }>(
        `/collections/${collection}/${documentId}/restore`,
        { auditId, version, dryRun }
      );
      if (!response.success || !response.data) throw new Error(response.error?.message);
      if (dryRun) {
        setPending({ auditId, version, before: response.data.before, after: response.data.after });
        return;
      }
      setPending(null);
      showToast?.(response.data.pending ? t('pendingChanges.saved') : t('documentHistory.restored'), 'success');
      await onRestored?.();
    } catch (err) {
      logger.error('Failed to restore a version', err);
      showToast?.((err instanceof Error && err.message) || t('documentHistory.restoreError'), 'error');
    } finally {
      setRestoring(false);
    }
  };

  const handleRefresh = () => {
    loadAuditLogs();
  };

  if (!isVisible) {
    return null;
  }

  return (
    <div>
      {/* Compact Header */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center">
          <ClockIcon className="h-4 w-4 mr-1.5 text-gray-500 dark:text-gray-400" />
          <h3 className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            {t('documentHistory.title')}
          </h3>
        </div>
        <button
          onClick={handleRefresh}
          disabled={loading}
          className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50"
          title={t('documentHistory.refreshHistory')}
        >
          <ArrowPathIcon className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Content */}
      <div>
        {loading && auditLogs.length === 0 && (
          <div className="flex items-center py-4">
            <LoadingSpinner />
            <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
              {t('documentHistory.loading')}
            </span>
          </div>
        )}

        {error && (
          <div className="py-4">
            <div className="text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          </div>
        )}

        {!loading && !error && auditLogs.length === 0 && !hasOlder && (
          <div className="text-center py-4">
            <ClockIcon className="h-6 w-6 mx-auto text-gray-300 dark:text-gray-600 mb-1" />
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {t('documentHistory.noHistory')}
            </div>
          </div>
        )}

        {!error && (auditLogs.length > 0 || hasOlder) && (
          <div className="space-y-1.5">
            {auditLogs.slice(0, shown).map((auditLog, index) => (
              <AuditLogEntry
                key={auditLog.id}
                auditLog={auditLog}
                isExpanded={expandedEntries.has(auditLog.id)}
                onToggleExpansion={() => toggleEntryExpansion(auditLog.id)}
                isLatest={index === 0}
                onRestore={canRestore && !restoring ? version => restore(auditLog.id, version, true) : undefined}
                offerBefore={index === 0 || (!hasOlder && index === auditLogs.length - 1)}
              />
            ))}

            {(auditLogs.length > shown || hasOlder) && (
              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => setShown(shown + PAGE)}
                  className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                >
                  {t('documentHistory.moreChanges')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {pending && (
        <Dialog
          open
          onClose={() => setPending(null)}
          size="lg"
          title={t('documentHistory.restoreTitle')}
          description={savesWait ? t('documentHistory.restoreDescriptionWaits') : t('documentHistory.restoreDescription')}
        >
          <Dialog.Body>
            {hasUnsavedChanges && (
              <p className="mb-3 text-sm text-red-600 dark:text-red-400">{t('documentHistory.restoreUnsaved')}</p>
            )}
            <ChangesDiff before={pending.before} after={pending.after} operation="restore" contentOnly />
          </Dialog.Body>
          <Dialog.Footer>
            <Button variant="outline" onClick={() => setPending(null)}>{t('common.cancel')}</Button>
            <Button onClick={() => restore(pending.auditId, pending.version, false)} disabled={restoring}>
              {t('documentHistory.restoreConfirm')}
            </Button>
          </Dialog.Footer>
        </Dialog>
      )}
    </div>
  );
}
