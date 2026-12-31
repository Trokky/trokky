/**
 * PendingChangesList - Published documents whose changes wait to be applied. Nothing when there are none.
 */

import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { apiClient } from '@/services/api-client';
import { useT } from '@trokky/trokky/i18n';
import type { PendingChanges } from '@/components/document/pendingChanges.js';

type Entry = Omit<PendingChanges, 'data'> & { title: string };

export function PendingChangesList() {
  const { t } = useT('studio');
  const { data: entries = [] } = useQuery({
    queryKey: ['pending-changes'],
    queryFn: async () => (await apiClient.get<{ pending: Entry[] }>('/pending')).data?.pending ?? [],
    staleTime: 0,
    retry: false,
  });

  if (entries.length === 0) return null;

  return (
    <section className="px-4 py-4 border-b border-gray-200 dark:border-gray-700">
      <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{t('pendingChanges.listTitle')}</h2>
      <ul className="mt-2 space-y-1.5">
        {entries.map(entry => (
          <li key={`${entry.collection}/${entry.documentId}`}>
            <Link
              to={`/content/${entry.collection}/${entry.documentId}`}
              className="block rounded-md px-3 py-2 bg-amber-50 dark:bg-amber-900/20 hover:bg-amber-100 dark:hover:bg-amber-900/40"
            >
              <span className="block truncate text-sm text-gray-900 dark:text-white">{entry.title}</span>
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                {[entry.updatedBy, formatDistanceToNow(new Date(entry.updatedAt), { addSuffix: true })].filter(Boolean).join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
