import { SchemaRegistry } from '../schema/registry.js'
import type { ContentSchema, FieldDefinition } from '../types/index.js'
import { SecurityValidator } from '../security/validation.js'
import { RateLimiter } from '../security/rate-limiter.js'
import { IdGenerator } from '../utils/id-generator.js'
import type { TrokkyLogger } from '../utils/logger.js'
import { TrokkyEventBus } from '../events/index.js'
import {
  documentCreated,
  documentUpdated,
  documentDeleted,
  extractDocumentChanges
} from '../events/index.js'
import {
  SchemaNotFoundError,
  DocumentNotFoundError,
  InvalidInputError,
  ValidationError
} from '../errors/index.js'
import {
  DataStorageAdapter,
  Document,
  DocumentData,
  ListOptions,
  ValidationResult,
  AuditContext,
  AuditLog,
  AUDIT_OPERATIONS
} from '../types/index.js'

/** System fields that clients may send back but must never overwrite storage-managed values */
const PRESERVED_SYSTEM_FIELDS = new Set(['_status', '_type'])

function declaredFieldNames(schema?: ContentSchema | null): Set<string> {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields
  if (Array.isArray(fields)) return new Set(fields.map(f => (f as { name?: string }).name).filter((n): n is string => !!n))
  return new Set(Object.keys((fields as Record<string, unknown> | undefined) ?? {}))
}

/**
 * Remove client-sent system fields (keys starting with "_") from document data.
 *
 * `_status` and `_type` are content-level fields and are preserved, and so is any
 * underscore-prefixed key the collection's resolved schema declares as a field
 * (the registry injects `_thumbnail` for autoThumbnail). Those hold editor
 * content; only undeclared underscore keys are storage-managed metadata.
 */
export function stripSystemFields(data: Record<string, unknown>, schema?: ContentSchema | null): Record<string, unknown> {
  const declared = declaredFieldNames(schema)
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('_') && !PRESERVED_SYSTEM_FIELDS.has(key) && !declared.has(key)) {
      continue
    }
    result[key] = value
  }
  return result
}

export interface SaveDocumentOptions {
  /**
   * Save even though required fields are empty. For a document the system creates for an
   * editor to fill in (an auto-created singleton), never for what an API client sends.
   */
  allowMissingRequired?: boolean
  /** The history entry this content comes from: the save is recorded as a restore of it */
  restoredFrom?: string
  /** This content waited to be applied: the save is recorded as a publication of it */
  appliedFrom?: { preparedBy?: string }
}

/** The state of a document after the change a history entry records, or just before it */
export type HistoryVersion = 'after' | 'before'

export interface DocumentServiceDependencies {
  logger: TrokkyLogger
  auditLog: TrokkyLogger
  dataStorage: DataStorageAdapter
  schemas: SchemaRegistry
  idGenerator: IdGenerator
  rateLimiter?: RateLimiter
  securityEnabled: boolean
  eventBus: TrokkyEventBus
  eventsEnabled: boolean
  validateDocument: (collection: string, data: unknown, options?: { allowMissingRequired?: boolean }) => ValidationResult
}

/**
 * Document CRUD, document audit logging and audit log queries.
 */
export class DocumentService {
  constructor(private readonly deps: DocumentServiceDependencies) {}

  // Helper method to create audit logs
  public async createAuditLog(
    documentId: string,
    collection: string,
    operation: keyof typeof AUDIT_OPERATIONS,
    auditContext?: AuditContext,
    changes?: {
      before?: Record<string, unknown>
      after?: Record<string, unknown>
      fields?: string[]
    },
    revision?: number,
    metadata?: Record<string, unknown>
  ): Promise<void> {
    // Only create audit logs if the adapter supports it and we have audit context
    if (!this.deps.dataStorage.createAuditLog || !auditContext) {
      return
    }

    try {
      await this.deps.dataStorage.createAuditLog({
        documentId,
        collection,
        operation: AUDIT_OPERATIONS[operation],
        actorId: auditContext.userId,
        actorType: auditContext.userType,
        actorUsername: auditContext.username,
        changes,
        timestamp: new Date(),
        revision: revision || 1,
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
        sessionId: undefined, // Could be added later if needed
        // An application acting for the user: the history says "by <user> via <application>",
        // so a person can tell an agent's change from their own
        metadata: auditContext.clientId
          ? { ...metadata, via: { clientId: auditContext.clientId, clientName: auditContext.clientName ?? auditContext.clientId } }
          : metadata
      })

      this.deps.auditLog.info('Audit log created', {
        documentId,
        collection,
        operation: AUDIT_OPERATIONS[operation],
        actorId: auditContext.userId,
        actorType: auditContext.userType
      })
    } catch (error) {
      this.deps.logger.warn('Failed to create audit log', {
        error,
        documentId,
        collection,
        operation
      })
    }
  }

  // Document operations
  public async getDocument<T extends Record<string, unknown> = Record<string, unknown>>(
    collection: string,
    id: string
  ): Promise<(Document & T) | null> {
    if (this.deps.rateLimiter) {
      await this.deps.rateLimiter.checkRateLimit('getDocument')
    }

    if (this.deps.securityEnabled) {
      SecurityValidator.validateCollectionName(collection)
      SecurityValidator.validateDocumentId(id)
    }

    if (!this.deps.schemas.hasSchema(collection)) {
      throw new SchemaNotFoundError(collection)
    }

    const document = await this.deps.dataStorage.getDocument(collection, id)
    return document as (Document & T) | null
  }

  /** Throws a ValidationError naming the fields the collection's schema does not accept */
  public assertValid(collection: string, data: unknown, { allowMissingRequired }: SaveDocumentOptions = {}): void {
    const validation = this.deps.validateDocument(collection, data, { allowMissingRequired })
    if (!validation.valid) {
      throw new ValidationError('Document validation failed', validation.errors)
    }
  }

  public async saveDocument<T extends Record<string, unknown> = Record<string, unknown>>(
    collection: string,
    data: DocumentData & T & { id?: string },
    auditContext?: AuditContext,
    options: SaveDocumentOptions = {}
  ): Promise<Document & T> {
    if (this.deps.rateLimiter) {
      await this.deps.rateLimiter.checkRateLimit('saveDocument')
    }

    if (this.deps.securityEnabled) {
      SecurityValidator.validateCollectionName(collection)
      SecurityValidator.validateDocumentData(data)

      if (data.id) {
        SecurityValidator.validateDocumentId(data.id)
      }
    }

    if (!this.deps.schemas.hasSchema(collection)) {
      throw new SchemaNotFoundError(collection)
    }

    this.assertValid(collection, data, options)

    // Generate ID if not provided
    const id = data.id || this.deps.idGenerator.generate({ prefix: collection })
    const { id: _, ...rest } = data
    const documentData = stripSystemFields(rest as Record<string, unknown>, this.deps.schemas.getSchema(collection))

    // Check if document already exists (for event emission)
    const existingDocument = await this.deps.dataStorage.getDocument(collection, id).catch(() => null)

    const savedDocument = await this.deps.dataStorage.saveDocument(collection, id, documentData, auditContext)

    // Create audit log entry
    if (existingDocument) {
      // Document was updated
      const changes = extractDocumentChanges(savedDocument, existingDocument)
      await this.createAuditLog(
        id,
        collection,
        options.restoredFrom ? 'RESTORE' : options.appliedFrom ? 'PUBLISH' : 'UPDATE',
        auditContext,
        {
          before: existingDocument as unknown as Record<string, unknown>,
          after: savedDocument as unknown as Record<string, unknown>,
          fields: changes
        },
        savedDocument._revision,
        options.restoredFrom ? { restoredFrom: options.restoredFrom } : options.appliedFrom
      )
    } else {
      // Document was created
      await this.createAuditLog(
        id,
        collection,
        'CREATE',
        auditContext,
        {
          after: savedDocument as unknown as Record<string, unknown>
        },
        savedDocument._revision
      )
    }

    // Emit document event
    if (this.deps.eventsEnabled) {
      try {
        if (existingDocument) {
          // Document updated
          const changes = extractDocumentChanges(savedDocument, existingDocument)
          await this.deps.eventBus.emitEvent(documentUpdated(
            collection,
            savedDocument,
            existingDocument,
            changes
          ))
        } else {
          // Document created
          await this.deps.eventBus.emitEvent(documentCreated(
            collection,
            savedDocument
          ))
        }
      } catch (error) {
        this.deps.logger.warn('Failed to emit document event', {
          error,
          collection,
          documentId: id,
          operation: existingDocument ? 'update' : 'create'
        })
      }
    }

    return savedDocument as Document & T
  }

  public async listDocuments<T extends Record<string, unknown> = Record<string, unknown>>(
    collection: string,
    options?: ListOptions
  ): Promise<(Document & T)[]> {
    if (this.deps.rateLimiter) {
      await this.deps.rateLimiter.checkRateLimit('listDocuments')
    }

    if (this.deps.securityEnabled) {
      SecurityValidator.validateCollectionName(collection)
    }

    if (!this.deps.schemas.hasSchema(collection)) {
      throw new SchemaNotFoundError(collection)
    }

    const sanitizedOptions = this.deps.securityEnabled
      ? SecurityValidator.sanitizeListOptions(options)
      : options

    const documents = await this.deps.dataStorage.listDocuments(collection, sanitizedOptions)
    return documents as (Document & T)[]
  }

  public async countDocuments(collection: string, filter?: Record<string, unknown>): Promise<number> {
    if (this.deps.securityEnabled) {
      SecurityValidator.validateCollectionName(collection)
    }

    if (!this.deps.schemas.hasSchema(collection)) {
      throw new SchemaNotFoundError(collection)
    }

    if (this.deps.dataStorage.countDocuments) {
      return this.deps.dataStorage.countDocuments(collection, filter)
    }

    // Fallback: list and count
    const documents = await this.deps.dataStorage.listDocuments(collection, { filter })
    return documents.length
  }

  public async deleteDocument(collection: string, id: string, auditContext?: AuditContext): Promise<void> {
    if (this.deps.rateLimiter) {
      await this.deps.rateLimiter.checkRateLimit('deleteDocument')
    }

    if (this.deps.securityEnabled) {
      SecurityValidator.validateCollectionName(collection)
      SecurityValidator.validateDocumentId(id)
    }

    if (!this.deps.schemas.hasSchema(collection)) {
      throw new SchemaNotFoundError(collection)
    }

    // Check if document exists
    const existingDocument = await this.deps.dataStorage.getDocument(collection, id)
    if (!existingDocument) {
      throw new DocumentNotFoundError(collection, id)
    }

    await this.deps.dataStorage.deleteDocument(collection, id)

    // Create audit log entry
    await this.createAuditLog(
      id,
      collection,
      'DELETE',
      auditContext,
      {
        before: existingDocument as unknown as Record<string, unknown>
      },
      existingDocument._revision
    )

    // Emit document deleted event
    if (this.deps.eventsEnabled) {
      try {
        await this.deps.eventBus.emitEvent(documentDeleted(
          collection,
          id,
          existingDocument
        ))
      } catch (error) {
        this.deps.logger.warn('Failed to emit document deleted event', {
          error,
          collection,
          documentId: id
        })
      }
    }
  }

  // ==========================================================================
  // AUDIT LOG OPERATIONS
  // ==========================================================================

  /**
   * Get audit logs for a specific document
   */
  public async getDocumentAuditLogs(documentId: string, options?: { limit?: number; offset?: number }): Promise<AuditLog[]> {
    if (this.deps.rateLimiter) {
      await this.deps.rateLimiter.checkRateLimit('getDocumentAuditLogs')
    }

    if (this.deps.securityEnabled) {
      SecurityValidator.validateDocumentId(documentId)
    }

    // Only allow access if adapter supports audit logs
    if (!this.deps.dataStorage.getDocumentAuditLogs) {
      throw new Error('Audit logs not supported by storage adapter')
    }

    return await this.deps.dataStorage.getDocumentAuditLogs(documentId, options)
  }

  /**
   * The content to save to bring a document back to a version in its history.
   *
   * Only the fields the schema has today are taken from that version, so content a newer
   * schema dropped does not come back, and values stored outside the schema stay as they are.
   * The status and its date stay too: restoring text must not publish a draft, take a page
   * offline or move it in a list sorted by date.
   */
  public async getVersionToRestore(
    collection: string,
    id: string,
    auditId: string,
    version: HistoryVersion = 'after'
  ): Promise<Record<string, unknown>> {
    const current = await this.getDocument(collection, id)
    if (!current) {
      throw new DocumentNotFoundError(collection, id)
    }

    if (!this.deps.dataStorage.getDocumentAuditLogs) {
      throw new InvalidInputError('The storage of this site keeps no document history', 'auditId')
    }
    const entry = await this.findAuditLog(collection, id, auditId)
    const snapshot = entry?.changes?.[version]
    if (!snapshot) {
      throw new InvalidInputError('This version is not in the history of this document', 'auditId')
    }

    const schema = this.deps.schemas.getSchema(collection)
    const { id: _, ...content } = stripSystemFields(current as Record<string, unknown>, schema)
    const { publishedAt: __, ...fields } = (schema?.fields ?? {}) as Record<string, FieldDefinition>
    return this.takeFields(content, snapshot, fields)
  }

  /** `current` with the given fields as they are in `snapshot`, down into nested objects */
  private takeFields(
    current: Record<string, unknown>,
    snapshot: Record<string, unknown>,
    fields: FieldDefinition['fields']
  ): Record<string, unknown> {
    const isObject = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
    // Nested fields may be in array form ([{ name, type }])
    const definitions: Array<[string, FieldDefinition]> = Array.isArray(fields)
      ? (fields as Array<FieldDefinition & { name: string }>).map(field => [field.name, field])
      : Object.entries((fields ?? {}) as Record<string, FieldDefinition>)

    const result = { ...current }
    for (const [name, field] of definitions) {
      const value = snapshot[name]
      if (value === undefined || value === null) {
        // Made required since then: what it holds now is the only value there is
        if (field.required) continue
        if (value === undefined) delete result[name]
        else result[name] = value
      } else if (field.type === 'object' && field.fields && isObject(value)) {
        const now = current[name]
        result[name] = this.takeFields(isObject(now) ? now : {}, value, field.fields)
      } else {
        result[name] = value
      }
    }
    return result
  }

  /** Storage finds history by document, and an id can be used in more than one collection */
  private async findAuditLog(collection: string, documentId: string, auditId: string): Promise<AuditLog | null> {
    const limit = 100
    for (let offset = 0; ; offset += limit) {
      const page = await this.getDocumentAuditLogs(documentId, { limit, offset })
      const entry = page.find(log => log.id === auditId)
      if (entry) return entry.collection === collection ? entry : null
      if (page.length < limit) return null
    }
  }

  /**
   * Get audit logs for a collection
   */
  public async getCollectionAuditLogs(collection: string, options?: { limit?: number; offset?: number }): Promise<AuditLog[]> {
    if (this.deps.rateLimiter) {
      await this.deps.rateLimiter.checkRateLimit('getCollectionAuditLogs')
    }

    if (this.deps.securityEnabled) {
      SecurityValidator.validateCollectionName(collection)
    }

    if (!this.deps.schemas.hasSchema(collection)) {
      throw new SchemaNotFoundError(collection)
    }

    // Only allow access if adapter supports audit logs
    if (!this.deps.dataStorage.getCollectionAuditLogs) {
      throw new Error('Audit logs not supported by storage adapter')
    }

    return await this.deps.dataStorage.getCollectionAuditLogs(collection, options)
  }

  /**
   * Get audit logs for a specific actor
   */
  public async getActorAuditLogs(actorId: string, options?: { limit?: number; offset?: number }): Promise<AuditLog[]> {
    if (this.deps.rateLimiter) {
      await this.deps.rateLimiter.checkRateLimit('getActorAuditLogs')
    }

    if (this.deps.securityEnabled) {
      SecurityValidator.validateDocumentId(actorId) // Reuse document ID validation for actor ID
    }

    // Only allow access if adapter supports audit logs
    if (!this.deps.dataStorage.getActorAuditLogs) {
      throw new Error('Audit logs not supported by storage adapter')
    }

    return await this.deps.dataStorage.getActorAuditLogs(actorId, options)
  }
}
