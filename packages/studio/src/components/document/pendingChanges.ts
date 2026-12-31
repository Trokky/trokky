/** Changes to a published document that wait until someone applies them. */

export interface PendingChanges {
  collection: string;
  documentId: string;
  data: Record<string, unknown>;
  baseRevision: number;
  revision: string;
  updatedAt: string;
  updatedBy?: string;
}

// Any other name is content, with an underscore too
const KEPT = new Set(['id', '_id', '_collection', '_type', '_status', '_revision', '_createdAt', '_updatedAt', '_createdBy', '_updatedBy', '_createdByType', '_updatedByType']);

/** The document as it will be: the content that waits, with what the server keeps about the published one. */
export function withPendingChanges(published: Record<string, any>, pending: PendingChanges | null): Record<string, any> {
  if (!pending) return published;
  const kept = Object.entries(published).filter(([key]) => KEPT.has(key));
  return { ...Object.fromEntries(kept), ...pending.data };
}
