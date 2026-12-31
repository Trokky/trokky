/**
 * ChangesDiff - Visual diff component for showing document changes
 *
 * Displays before/after comparison of document fields
 */

import { useState } from 'react';
import {
  PlusIcon,
  EyeIcon,
  EyeSlashIcon
} from '@heroicons/react/24/outline';
import { useT } from '@trokky/trokky/i18n';

interface ChangesDiffProps {
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  operation: string;
  /** The two sides hold content and nothing else: a field starting with `_` is content too */
  contentOnly?: boolean;
  /** Show everything that differs, however long: someone decides on it */
  complete?: boolean;
}

export function ChangesDiff({ before, after, operation, contentOnly = false, complete = false }: ChangesDiffProps) {
  const { t } = useT('studio');
  const [showSystemFields, setShowSystemFields] = useState(false);

  // Get all changed fields by comparing before and after
  const getChangedFields = () => {
    const changes: {
      field: string;
      beforeValue: unknown;
      afterValue: unknown;
      changeType: 'added' | 'removed' | 'modified';
    }[] = [];

    // Handle creation case (no before data)
    if (operation === 'create' && after) {
      Object.entries(after).forEach(([field, value]) => {
        // Skip system fields unless explicitly shown
        if (!contentOnly && !showSystemFields && field.startsWith('_')) {
          return;
        }

        changes.push({
          field,
          beforeValue: undefined,
          afterValue: value,
          changeType: 'added'
        });
      });
      return changes;
    }

    // Handle deletion case (no after data)
    if (operation === 'delete' && before) {
      Object.entries(before).forEach(([field, value]) => {
        // Skip system fields unless explicitly shown
        if (!contentOnly && !showSystemFields && field.startsWith('_')) {
          return;
        }

        changes.push({
          field,
          beforeValue: value,
          afterValue: undefined,
          changeType: 'removed'
        });
      });
      return changes;
    }

    // Handle update case (compare before and after)
    if (before && after) {
      const allFields = new Set([...Object.keys(before), ...Object.keys(after)]);
      
      allFields.forEach(field => {
        // Skip system fields unless explicitly shown
        if (!contentOnly && !showSystemFields && field.startsWith('_')) {
          return;
        }

        const beforeValue = before[field];
        const afterValue = after[field];

        // Check if values are different
        if (!isEqual(beforeValue, afterValue)) {
          let changeType: 'added' | 'removed' | 'modified';
          
          if (beforeValue === undefined) {
            changeType = 'added';
          } else if (afterValue === undefined) {
            changeType = 'removed';
          } else {
            changeType = 'modified';
          }

          changes.push({
            field,
            beforeValue,
            afterValue,
            changeType
          });
        }
      });
    }

    return changes;
  };

  // Simple deep equality check
  const isEqual = (a: unknown, b: unknown): boolean => {
    if (a === b) return true;
    if (a == null || b == null) return a == null && b == null;
    if (typeof a !== typeof b) return false;
    
    if (typeof a === 'object') {
      try {
        return JSON.stringify(a) === JSON.stringify(b);
      } catch {
        return false;
      }
    }
    
    return false;
  };

  // Rich text closes its tags. `a <b and c> d` is text.
  const parse = (value: unknown): Document | null => {
    if (typeof value !== 'string' || !/<\/[a-z]|<(br|hr|img)\b/i.test(value)) return null;
    // A space where a paragraph ends, or its last word joins the next one
    const spaced = value.replace(/<(?=\/(?:p|h[1-6]|li|blockquote|td|th|div)>|br)/gi, ' <');
    const html = new DOMParser().parseFromString(spaced, 'text/html');
    // `Jean <jean@example.com>` is text
    return Array.from(html.querySelectorAll('*')).some(element => element instanceof HTMLUnknownElement) ? null : html;
  };

  // Links, images, scripts: what a tag does beyond the look of its words
  const PLAIN = /^(html|head|body|p|h[1-6]|ul|ol|li|blockquote|br|hr|strong|em|b|i|u|s|span|div|code|pre|table|thead|tbody|tr|td|th)$/;
  const tagsOf = (html: Document): string[] =>
    Array.from(html.querySelectorAll('*'))
      .filter(element => element.attributes.length > 0 || !PLAIN.test(element.localName))
      .map(element => (element.localName === 'a' ? element : element.cloneNode(false) as Element).outerHTML);

  // Rich text is stored as HTML. Its words are what people compare, with the tags that matter when
  // those differ. Unless only the look differs: then the markup is all there is to show.
  const readable = (before: unknown, after: unknown): [unknown, unknown] => {
    // Text on one side and something else on the other: shown as stored
    if ([before, after].some(value => value != null && typeof value !== 'string')) return [before, after];
    const sides = [before, after].map(value => {
      const html = parse(value);
      return {
        words: html ? (html.documentElement.textContent ?? '').replace(/\s+/g, ' ').trim() : value,
        tags: html ? tagsOf(html) : [],
      };
    });
    const [a, b] = sides;
    if (a.words === b.words) return [before, after];
    if (a.tags.join() === b.tags.join()) return [a.words, b.words];
    return [a, b].map(({ words, tags }) => [words ?? '', ...tags].join('\n')) as [string, string];
  };

  const toText = (value: unknown): string => {
    if (typeof value !== 'object' || value === null) return String(value);
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return '[Object]';
    }
  };

  // Long values are cut, from where the two begin to differ: a change further down would
  // otherwise show as twice the same words
  const excerpts = (before: unknown, after: unknown): string[] => {
    [before, after] = readable(before, after);
    const texts = [toText(before), toText(after)];
    let start = 0;
    while (start < texts[0].length && texts[0][start] === texts[1][start]) start++;
    start = Math.max(0, start - 30);
    if (complete) {
      let end = 0;
      const shortest = Math.min(...texts.map(text => text.length)) - start;
      while (end < shortest && texts[0].at(-1 - end) === texts[1].at(-1 - end)) end++;
      end = Math.max(0, end - 30);
      return texts.map(text => `${start > 0 ? '...' : ''}${text.slice(start, text.length - end)}${end > 0 ? '...' : ''}`);
    }
    return [before, after].map((value, side) => {
      const text = texts[side];
      const max = typeof value === 'object' ? 200 : 100;
      if (text.length <= max) return text;
      return `${start > 0 ? '...' : ''}${text.slice(start, start + max)}${text.length > start + max ? '...' : ''}`;
    });
  };

  // Get styling for change type
  const getChangeStyles = (changeType: 'added' | 'removed' | 'modified') => {
    switch (changeType) {
      case 'added':
        return {
          icon: PlusIcon,
          bgColor: 'bg-green-50 dark:bg-green-900/20',
          textColor: 'text-green-800 dark:text-green-200',
          borderColor: 'border-green-200 dark:border-green-800'
        };
      case 'removed':
        return {
          icon: PlusIcon, // Use PlusIcon for consistency (we'll show minus in text)
          bgColor: 'bg-red-50 dark:bg-red-900/20',
          textColor: 'text-red-800 dark:text-red-200',
          borderColor: 'border-red-200 dark:border-red-800'
        };
      case 'modified':
        return {
          icon: PlusIcon, // We'll show both - and + for modified
          bgColor: 'bg-blue-50 dark:bg-blue-900/20',
          textColor: 'text-blue-800 dark:text-blue-200',
          borderColor: 'border-blue-200 dark:border-blue-800'
        };
    }
  };

  const changes = getChangedFields();

  if (changes.length === 0) {
    return (
      <div className="text-xs text-gray-500 dark:text-gray-400 text-center py-2">
        {t('changesDiff.noVisibleChanges')}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Show/hide system fields toggle */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
          {t('changesDiff.changesCount', { count: changes.length })}
        </span>
        {!contentOnly && <button
          onClick={() => setShowSystemFields(!showSystemFields)}
          className="flex items-center space-x-1 text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          {showSystemFields ? (
            <EyeSlashIcon className="h-3 w-3" />
          ) : (
            <EyeIcon className="h-3 w-3" />
          )}
          <span>{showSystemFields ? t('changesDiff.hideSystemFields') : t('changesDiff.showSystemFields')}</span>
        </button>}
      </div>

      {/* Changes list */}
      <div className="space-y-2">
        {changes.map((change, index) => {
          const styles = getChangeStyles(change.changeType);
          const Icon = styles.icon;
          const [beforeText, afterText] = excerpts(change.beforeValue, change.afterValue);

          return (
            <div
              key={`${change.field}-${index}`}
              className={`border rounded p-2 ${styles.bgColor} ${styles.borderColor}`}
            >
              <div className="flex items-start space-x-2">
                <Icon className={`h-4 w-4 mt-0.5 flex-shrink-0 ${styles.textColor}`} />
                <div className="flex-1 min-w-0">
                  <div className={`text-xs font-medium ${styles.textColor}`}>
                    {change.field}
                  </div>
                  
                  {/* Show before value for removed/modified */}
                  {(change.changeType === 'removed' || change.changeType === 'modified') && change.beforeValue !== undefined && (
                    <div className="mt-1">
                      <div className="text-xs text-red-600 dark:text-red-400 font-medium">
                        - {t('changesDiff.before')}
                      </div>
                      <div className="text-xs text-gray-600 dark:text-gray-400 bg-red-100 dark:bg-red-900/30 rounded px-2 py-1 mt-1 font-mono whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
                        {beforeText}
                      </div>
                    </div>
                  )}

                  {/* Show after value for added/modified */}
                  {(change.changeType === 'added' || change.changeType === 'modified') && change.afterValue !== undefined && (
                    <div className="mt-1">
                      <div className="text-xs text-green-600 dark:text-green-400 font-medium">
                        + {t('changesDiff.after')}
                      </div>
                      <div className="text-xs text-gray-600 dark:text-gray-400 bg-green-100 dark:bg-green-900/30 rounded px-2 py-1 mt-1 font-mono whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
                        {afterText}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}