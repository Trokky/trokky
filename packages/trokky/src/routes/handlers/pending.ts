/**
 * PendingRoutes - Changes to published documents that wait until someone applies them
 */

import { SecurityValidator, InvalidInputError } from '../../core/index.js'
import type { HttpRequest, HttpResponse, RouteDefinition } from '../types.js'
import { processSlugFields } from '../slug-processor.js'
import { BaseRoutes } from './base.js'
import { stripSystemFields } from './documents.js'

export class PendingRoutes extends BaseRoutes {
  public getRoutes(): RouteDefinition[] {
    const basePath = this.config.basePath || ''
    const document = `${basePath}/collections/:collection/:id/pending`
    return this.defineRoutes([
      ['GET', `${basePath}/pending`, this.listPending.bind(this)],
      ['GET', document, this.getPending.bind(this)],
      ['PUT', document, this.savePending.bind(this)],
      ['DELETE', document, this.discardPending.bind(this)],
      ['POST', `${document}/apply`, this.applyPending.bind(this)]
    ])
  }

  /** The document of the request, for someone who may both read and edit it: the site does not show this content yet */
  private async target(request: HttpRequest): Promise<{ collection: string; id: string }> {
    await this.validateAuthentication(request)
    const { collection, id } = request.params
    await this.validateSchemaAccess(request, collection, 'read')
    await this.validateSchemaAccess(request, collection, 'write')
    SecurityValidator.validateCollectionName(collection)
    SecurityValidator.validateDocumentId(id)
    return { collection, id }
  }

  /** What waits, without its content, in the collections this person can edit */
  private async listPending(request: HttpRequest): Promise<HttpResponse> {
    await this.validateAuthentication(request)
    const session = await this.resolveSession(request)
    const mayEdit = (collection: string): boolean =>
      !session || (this.sessionCanAccessSchema(session, collection, 'read') && this.sessionCanAccessSchema(session, collection, 'write'))
    const pending = (await this.core.pendingChanges.list())
      .filter(({ collection }) => mayEdit(collection))
      .map(({ data, ...entry }) => ({
        ...entry,
        title: [data.title, data.name].find(name => typeof name === 'string' && name !== '') ?? this.core.getSchema(entry.collection)?.title ?? entry.documentId
      }))
    return this.successResponse({ pending })
  }

  private async getPending(request: HttpRequest): Promise<HttpResponse> {
    const { collection, id } = await this.target(request)
    return this.successResponse({ pending: await this.core.pendingChanges.get(collection, id) })
  }

  /** As a PUT on the document, merged over what already waits: a field left out does not change */
  private async savePending(request: HttpRequest): Promise<HttpResponse> {
    const { collection, id } = await this.target(request)
    const data = (request.body as { data?: unknown } | null | undefined)?.data
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new InvalidInputError('Document data is required', 'data')
    }
    SecurityValidator.validateDocumentData(data)

    const { revision } = request.body as { revision?: unknown }
    if (revision !== undefined && revision !== null && typeof revision !== 'string') {
      throw new InvalidInputError('revision must be the revision of the changes you started from, or null', 'revision')
    }

    const schema = this.core.getSchema(collection)
    const auditContext = this.auditContext(request, await this.getCurrentUser(request))
    const pending = await this.core.pendingChanges.save(
      collection, id,
      current => processSlugFields(
        this.core, collection, stripSystemFields({ ...current, ...(data as Record<string, unknown>) }, schema), id
      ),
      auditContext, revision
    )
    return this.successResponse({ pending })
  }

  private async discardPending(request: HttpRequest): Promise<HttpResponse> {
    const { collection, id } = await this.target(request)
    return this.successResponse({ discarded: await this.core.pendingChanges.discard(collection, id) })
  }

  private async applyPending(request: HttpRequest): Promise<HttpResponse> {
    const { collection, id } = await this.target(request)
    await this.validateSchemaAccess(request, collection, 'publish')

    const { revision, force } = (request.body ?? {}) as { revision?: unknown; force?: unknown }
    if (revision !== undefined && typeof revision !== 'string') {
      throw new InvalidInputError('revision must be a string', 'revision')
    }
    if (force !== undefined && typeof force !== 'boolean') {
      throw new InvalidInputError('force must be true or false', 'force')
    }

    const auditContext = this.auditContext(request, await this.getCurrentUser(request))
    const document = await this.core.pendingChanges.apply(
      collection, id, auditContext, { revision, force },
      // Another document may have taken the slug while the changes waited
      data => processSlugFields(this.core, collection, data, id)
    )
    return this.successResponse({ document })
  }
}
