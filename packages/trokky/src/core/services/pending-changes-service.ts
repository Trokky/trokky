import { AsyncLocalStorage } from 'async_hooks'
import { createHash, randomUUID } from 'crypto'
import { isDeepStrictEqual } from 'util'
import type { SchemaRegistry } from '../schema/registry.js'
import type { AuditContext, ContentSchema, DataStorageAdapter, Document, DocumentData } from '../types/index.js'
import { ConflictError, DocumentNotFoundError, InvalidInputError } from '../errors/index.js'
import { stripSystemFields, type DocumentService } from './document-service.js'

/**
 * Where the changes wait: one collection, apart from the content, so that no read of a
 * document can return what is not applied yet. Reserved: no schema can have this name.
 */
export const PENDING_COLLECTION = 'trokky-pending'

/** Changes prepared for a published document, which the site does not see until they are applied */
export interface PendingChanges {
  collection: string
  documentId: string
  /** The whole content the document will have */
  data: Record<string, unknown>
  /** Revision of the published document when the changes were started */
  baseRevision: number
  /** Another one after each save, never used twice, so that applying can name what was looked at */
  revision: string
  updatedAt: string
  /** Who saved them last */
  updatedBy?: string
}

export interface ApplyOptions {
  /** The revision of the changes the person looked at: refused when they changed since */
  revision?: string
  /** Apply even though the published document changed since the changes were started */
  force?: boolean
}

export interface PendingChangesServiceDependencies {
  dataStorage: DataStorageAdapter
  schemas: SchemaRegistry
  documents: DocumentService
}

export class PendingChangesService {
  private readonly running = new Map<string, Promise<void>>()
  /** The documents the current call already works on: an event listener that saves one again must not wait for itself */
  private readonly held = new AsyncLocalStorage<Set<string>>()

  constructor(private readonly deps: PendingChangesServiceDependencies) {}

  /** Whether changes to published documents of this collection wait until they are applied */
  public isEnabled(collection: string): boolean {
    return (this.deps.schemas.getSchema(collection) as ContentSchema | null)?.pendingChanges === true
  }

  public async get(collection: string, documentId: string): Promise<PendingChanges | null> {
    if (!this.isEnabled(collection)) return null
    const stored = await this.deps.dataStorage.getDocument(PENDING_COLLECTION, storageId(collection, documentId))
    return stored ? toPendingChanges(stored) : null
  }

  /** Every document with changes waiting, last changed first */
  public async list(): Promise<PendingChanges[]> {
    const limit = 1000
    const all: PendingChanges[] = []
    for (let offset = 0; ; offset += limit) {
      const page = await this.deps.dataStorage.listDocuments(PENDING_COLLECTION, { limit, offset })
      all.push(...page.map(toPendingChanges))
      if (page.length < limit) break
    }
    return all
      .filter(({ collection }) => this.isEnabled(collection))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /**
   * Keep what `change` makes of the content as the content the document will have. It is given
   * what waits already, or else the published content. The published document does not change.
   * Null when the result is what is published: nothing waits then.
   */
  public async save(
    collection: string,
    documentId: string,
    change: (current: Record<string, unknown>) => Promise<Record<string, unknown>>,
    auditContext?: AuditContext,
    /** The changes the person started from, null for none: refused when others were saved since */
    startedFrom?: string | null
  ): Promise<PendingChanges | null> {
    if (!this.isEnabled(collection)) {
      throw new InvalidInputError(`Collection '${collection}' does not use pending changes`, 'collection')
    }
    return this.oneAtATime(collection, documentId, async () => {
      // Read once, so that the base revision is that of the content merged over
      const published = await this.deps.documents.getDocument(collection, documentId)
      if (!published) throw new DocumentNotFoundError(collection, documentId)
      if (published._status !== 'published') {
        throw new InvalidInputError('Only a published document can have pending changes: save this one directly', 'id')
      }
      const existing = await this.get(collection, documentId)
      if (startedFrom !== undefined && startedFrom !== (existing?.revision ?? null)) {
        throw new ConflictError('Other changes to this document were saved since you opened it')
      }

      const live = published as unknown as Record<string, unknown>
      // The status is the document's own: it does not wait
      const { id: _id, _status, ...data } = await change(existing?.data ?? live)
      this.deps.documents.assertValid(collection, data)
      const { id: _, _status: __, ...content } = stripSystemFields(live, this.deps.schemas.getSchema(collection))
      // `_type` is what the Studio adds to each save. Never set and empty are the same.
      if (Object.keys({ ...content, ...data }).every(key => key === '_type' || isDeepStrictEqual(data[key] ?? null, content[key] ?? null))) {
        await this.remove(collection, documentId)
        return null
      }

      const stored = await this.deps.dataStorage.saveDocument(
        PENDING_COLLECTION,
        storageId(collection, documentId),
        {
          collection,
          documentId,
          data,
          baseRevision: existing?.baseRevision ?? published._revision ?? 1,
          revision: randomUUID(),
          updatedAt: new Date().toISOString(),
          updatedBy: auditContext?.username,
        } as DocumentData,
        auditContext
      )
      return toPendingChanges(stored)
    })
  }

  /** Drop the changes. The published document stays as it is. */
  public async discard(collection: string, documentId: string): Promise<boolean> {
    return this.oneAtATime(collection, documentId, () => this.remove(collection, documentId))
  }

  /** Make the changes the content of the published document */
  public async apply(
    collection: string,
    documentId: string,
    auditContext?: AuditContext,
    { revision, force = false }: ApplyOptions = {},
    prepare: (data: Record<string, unknown>) => Promise<Record<string, unknown>> = async data => data
  ): Promise<Document> {
    return this.oneAtATime(collection, documentId, async () => {
      const published = await this.deps.documents.getDocument(collection, documentId)
      if (!published) throw new DocumentNotFoundError(collection, documentId)
      const pending = await this.get(collection, documentId)
      if (!pending) throw new InvalidInputError('There are no changes to apply', 'id')
      if (revision !== undefined && revision !== pending.revision) {
        throw new ConflictError('These changes were edited since you opened them. Look at them again before applying.')
      }
      if (!force && (published._revision ?? 1) !== pending.baseRevision) {
        throw new ConflictError('The published version changed since these changes were started')
      }

      const document = await this.deps.documents.saveDocument(
        collection,
        { ...(await prepare(pending.data)), _status: published._status, id: documentId },
        auditContext,
        { appliedFrom: { preparedBy: pending.updatedBy } }
      )
      // Others can have been saved meanwhile, by another process or after the longest wait
      if ((await this.get(collection, documentId))?.revision === pending.revision) await this.remove(collection, documentId)
      return document
    })
  }

  private async remove(collection: string, documentId: string): Promise<boolean> {
    const id = storageId(collection, documentId)
    if (!(await this.deps.dataStorage.getDocument(PENDING_COLLECTION, id))) return false
    await this.deps.dataStorage.deleteDocument(PENDING_COLLECTION, id)
    return true
  }

  /**
   * Work on the same document that waits its turn. A save that lands while changes are applied
   * would be removed with them, and a document deleted or unpublished meanwhile would come back.
   * Within this process only, since the storage adapters have no conditional write.
   */
  public async oneAtATime<T>(collection: string, documentId: string, work: () => Promise<T>): Promise<T> {
    const key = storageId(collection, documentId)
    const held = this.held.getStore()
    if (held?.has(key)) return work()
    const previous = this.running.get(key)
    const result = (async () => {
      if (previous) await atMost(MAX_WAIT_MS, previous)
      return this.held.run(new Set([...(held ?? []), key]), work)
    })()
    const settled = result.then(() => undefined, () => undefined)
    this.running.set(key, settled)
    try {
      return await result
    } finally {
      if (this.running.get(key) === settled) this.running.delete(key)
    }
  }
}

/**
 * How long work waits for the work before it. On Cloudflare Workers, a request whose client left
 * can stop halfway and never finish: whoever comes next must not wait for it forever.
 */
const MAX_WAIT_MS = 10_000

async function atMost(ms: number, work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work, new Promise<void>(resolve => { timer = setTimeout(resolve, ms) })])
  clearTimeout(timer)
}

/** Both names in one valid document id, whatever their length */
function storageId(collection: string, documentId: string): string {
  return createHash('sha256').update(`${collection}/${documentId}`).digest('hex')
}

function toPendingChanges(stored: Document): PendingChanges {
  const { collection, documentId, data, baseRevision, revision, updatedAt, updatedBy } = stored as unknown as PendingChanges
  return { collection, documentId, data, baseRevision, revision, updatedAt, updatedBy }
}
