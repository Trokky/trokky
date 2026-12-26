/**
 * Trokky Express Server
 *
 * High-level server creation and lifecycle management.
 * This is the recommended entry point for Trokky applications.
 *
 * @example
 * ```typescript
 * import config from './trokky.config.js'
 * import { startServer } from '@trokky/express'
 *
 * await startServer(config)
 * ```
 */

import express, { Express, Router, type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express'
import { createLogger } from '../../core/index.js'
import { webhookSafeEvent } from '../../core/events/event-bus.js'
import { MailService, MailNotificationService, BuiltInTemplateRenderer } from '../../mail/index.js'
import { TrokkyExpress } from './integration.js'
import { protectForm } from './public-form.js'
import { withDefaults, resolveStudioUrl } from './config.js'
import type {
  TrokkyConfig,
  TrokkyConfigWithDefaults,
  CustomRoute,
  RouteGroup,
  HooksConfig,
  DocumentEvent,
  UserEvent,
  MiddlewareHandler,
} from './config.js'
import type { ExpressIntegration } from './types.js'
import type { Server } from 'http'

// =============================================================================
// SERVER RESULT INTERFACE
// =============================================================================

/**
 * Result of starting the Trokky server
 */
export interface TrokkyServerInstance {
  /** The Express application instance */
  app: Express
  /** The HTTP server instance */
  server: Server
  /** The Trokky Express integration */
  integration: ExpressIntegration
  /** Mail service instance (if configured) */
  mailService?: MailService
  /** Mail notification service instance (if configured) */
  mailNotificationService?: MailNotificationService
  /** Gracefully stop the server */
  stop: () => Promise<void>
  /** Get server info */
  getInfo: () => ServerInfo
}

export interface ServerInfo {
  port: number
  env: string
  apiPath: string
  mailEnabled: boolean
  customRoutesCount: number
  hooksCount: number
}

// =============================================================================
// MAIN SERVER FUNCTION
// =============================================================================

const logger = createLogger('express', 'Server')

/**
 * Start a Trokky server with the provided configuration.
 *
 * This is the recommended way to create a Trokky application.
 * It handles all initialization, including:
 * - Express app creation
 * - Trokky core initialization
 * - Mail service setup (if configured)
 * - Event hooks registration
 * - Custom routes mounting
 * - Server lifecycle management
 *
 * @param config - Trokky configuration object
 * @returns Server instance with control methods
 *
 * @example
 * ```typescript
 * const server = await startServer({
 *   schemas: mySchemas,
 *   storage: { data: {...}, media: {...} },
 *   security: { adminUser: {...} },
 *   mail: { adapter: resendAdapter },
 *   routes: [
 *     { path: '/api/contact', method: 'POST', handler: contactHandler }
 *   ]
 * })
 *
 * // Later, gracefully stop
 * await server.stop()
 * ```
 */
export async function startServer(
  config: TrokkyConfig
): Promise<TrokkyServerInstance> {
  logger.info('🚀 Starting Trokky server...')

  // Apply defaults
  const fullConfig = withDefaults(config)
  const env = fullConfig.env

  // Create Express app
  const app: Express = express()

  // Trust proxy if configured
  if (fullConfig.server.trustProxy !== undefined) {
    app.set('trust proxy', fullConfig.server.trustProxy)
    logger.debug('Trust proxy enabled', { value: fullConfig.server.trustProxy })
  }

  // Call beforeStart lifecycle hook
  if (fullConfig.server.lifecycle?.beforeStart) {
    logger.debug('Calling beforeStart lifecycle hook')
    await fullConfig.server.lifecycle.beforeStart(app)
  }

  // Create Trokky integration
  logger.info('Initializing Trokky core...')
  const integration = await TrokkyExpress.create(fullConfig)

  // Mount Trokky routes
  const apiPath = fullConfig.server.basePath || '/api'
  const forms = await ProtectedForms.prepare(fullConfig.routes ?? [], integration)

  integration.mount(app, {
    apiPath,
    // After CORS, so that a browser can read a refusal
    beforeApi: () => forms.mountGuards(app),
  })
  logger.info('Trokky routes mounted', { apiPath })

  // Initialize mail service if configured
  let mailService: MailService | undefined
  let mailNotificationService: MailNotificationService | undefined

  if (fullConfig.mail?.adapter) {
    const mailResult = await initializeMailService(fullConfig, integration)
    mailService = mailResult.mailService
    mailNotificationService = mailResult.mailNotificationService
  }

  // Register event hooks if configured
  if (fullConfig.hooks) {
    await registerHooks(fullConfig.hooks, integration)
  }

  // Mount custom routes if configured
  if (fullConfig.routes && fullConfig.routes.length > 0) {
    mountCustomRoutes(app, fullConfig.routes, integration, forms, fullConfig.server.lifecycle?.onError)
  }

  // Add health endpoint
  app.get('/health', (req, res) => {
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      env: fullConfig.env,
      version: '1.0.0',
    })
  })

  // Determine port
  const port = fullConfig.server.port || Number(process.env.PORT) || 3000

  // Start server
  const server = await new Promise<Server>((resolve, reject) => {
    const httpServer = app.listen(port, '0.0.0.0', () => {
      resolve(httpServer)
    })
    httpServer.on('error', reject)
  })

  logger.info(`Trokky server started on port ${port}`)

  // Call afterStart lifecycle hook
  if (fullConfig.server.lifecycle?.afterStart) {
    logger.debug('Calling afterStart lifecycle hook')
    await fullConfig.server.lifecycle.afterStart(app, port)
  }

  // Setup graceful shutdown
  const stop = createShutdownHandler(server, fullConfig, integration, mailService)

  // Register process handlers
  setupProcessHandlers(stop, fullConfig)

  // Create server instance
  const instance: TrokkyServerInstance = {
    app,
    server,
    integration,
    mailService,
    mailNotificationService,
    stop,
    getInfo: () => ({
      port,
      env: fullConfig.env,
      apiPath,
      mailEnabled: !!mailService,
      customRoutesCount: fullConfig.routes?.length ?? 0,
      hooksCount: countHooks(fullConfig.hooks),
    }),
  }

  // Log startup summary
  logStartupSummary(instance.getInfo())

  return instance
}

// =============================================================================
// MAIL SERVICE INITIALIZATION
// =============================================================================

async function initializeMailService(
  config: TrokkyConfigWithDefaults,
  integration: ExpressIntegration
): Promise<{
  mailService: MailService
  mailNotificationService?: MailNotificationService
}> {
  logger.info('Initializing mail service...')
  if (!resolveStudioUrl(config)) {
    logger.warn(
      'studio.url is not set (and STUDIO_URL is empty): links in system emails will point at localhost. Set studio.url to the public Studio URL.'
    )
  }

  const mailConfig = config.mail!

  // Use provided template renderer or create default BuiltInTemplateRenderer
  const templateRenderer = mailConfig.templateRenderer ?? new BuiltInTemplateRenderer({
    brandName: config.studio?.branding?.title || 'Trokky',
    brandColor: '#3B82F6',
    supportEmail: mailConfig.defaultFrom || 'noreply@localhost',
    baseUrl: resolveStudioUrl(config) || `http://localhost:${config.server.port || 3000}`,
  })

  // Create mail service
  const mailService = new MailService({
    adapter: mailConfig.adapter,
    templateRenderer,
    defaultFrom: mailConfig.defaultFrom || 'noreply@localhost',
    defaultFromName: mailConfig.defaultFromName,
    debug: mailConfig.debug ?? config.env === 'development',
  })

  await mailService.initialize()
  logger.info('Mail service initialized')

  // Setup mail notification service if core is available
  let mailNotificationService: MailNotificationService | undefined

  const core = integration.core
  if (core?.events) {
    const baseUrl = process.env.STUDIO_URL || `http://localhost:${config.server.port || 3000}`

    mailNotificationService = new MailNotificationService(core.events, {
      mailService,
      baseUrl,
      core,
      enabled: mailConfig.notifications,
      debug: mailConfig.debug ?? config.env === 'development',
    })

    await mailNotificationService.initialize()
    logger.info('Mail notification service initialized')
  } else {
    logger.warn('Core event bus not available - mail notifications disabled')
  }

  return { mailService, mailNotificationService }
}

// =============================================================================
// HOOKS REGISTRATION
// =============================================================================

async function registerHooks(
  hooks: HooksConfig,
  integration: ExpressIntegration
): Promise<void> {
  const core = integration.core
  if (!core?.events) {
    logger.warn('Core event bus not available - hooks will not be registered')
    return
  }

  const eventBus = core.events
  let registeredCount = 0

  // Document events
  const documentEvents = [
    'document.created',
    'document.updated',
    'document.deleted',
    'document.published',
    'document.unpublished',
  ] as const

  for (const eventName of documentEvents) {
    const handler = hooks[eventName]
    if (handler) {
      eventBus.on(eventName, async (data: any) => {
        const event: DocumentEvent = {
          type: eventName,
          collection: data.collection || data.schemaType,
          document: data.document || data,
          previousDocument: data.previousDocument,
          user: data.user,
          timestamp: new Date(),
        }
        await handler(event)
      })
      registeredCount++
      logger.debug(`Registered hook: ${eventName}`)
    }
  }

  // User events
  const userEvents = [
    'user.created',
    'user.updated',
    'user.deleted',
    'user.login',
    'user.logout',
  ] as const

  for (const eventName of userEvents) {
    const handler = hooks[eventName]
    if (handler) {
      eventBus.on(eventName, async (data: any) => {
        const event: UserEvent = {
          type: eventName,
          user: data.user || data,
          metadata: data.metadata,
          timestamp: new Date(),
        }
        await handler(event)
      })
      registeredCount++
      logger.debug(`Registered hook: ${eventName}`)
    }
  }

  // Media events
  const mediaEvents = ['media.uploaded', 'media.deleted'] as const

  for (const eventName of mediaEvents) {
    const handler = hooks[eventName]
    if (handler) {
      eventBus.on(eventName, async (data: any) => {
        const event: DocumentEvent = {
          type: eventName,
          collection: 'media',
          document: data.media || data,
          timestamp: new Date(),
        }
        await handler(event)
      })
      registeredCount++
      logger.debug(`Registered hook: ${eventName}`)
    }
  }

  // External webhooks
  if (hooks.webhooks && hooks.webhooks.length > 0) {
    for (const webhook of hooks.webhooks) {
      for (const eventName of webhook.events) {
        eventBus.on(eventName, async (data: any) => {
          await dispatchWebhook(webhook, eventName, webhookSafeEvent(data))
        })
        registeredCount++
      }
      logger.debug(`Registered webhook: ${webhook.url} for ${webhook.events.join(', ')}`)
    }
  }

  logger.info(`Registered ${registeredCount} event hooks`)
}

async function dispatchWebhook(
  webhook: NonNullable<HooksConfig['webhooks']>[number],
  eventName: string,
  data: any
): Promise<void> {
  const { url, secret, headers, retry } = webhook

  const payload = {
    event: eventName,
    data,
    timestamp: new Date().toISOString(),
  }

  const requestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Trokky-Event': eventName,
    ...headers,
  }

  // Add signature if secret is provided
  if (secret) {
    const crypto = await import('crypto')
    const signature = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(payload))
      .digest('hex')
    requestHeaders['X-Trokky-Signature'] = `sha256=${signature}`
  }

  const maxAttempts = retry?.maxAttempts ?? 3
  let lastError: Error | undefined

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify(payload),
      })

      if (response.ok) {
        logger.debug(`Webhook delivered: ${url}`, { eventName, attempt })
        return
      }

      lastError = new Error(`Webhook failed with status ${response.status}`)
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }

    if (attempt < maxAttempts) {
      const delay = (retry?.initialDelay ?? 1000) * Math.pow(retry?.backoffMultiplier ?? 2, attempt - 1)
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  logger.error(`Webhook delivery failed after ${maxAttempts} attempts: ${url}`, lastError)
}

// =============================================================================
// CUSTOM ROUTES MOUNTING
// =============================================================================

type FormProtection = ReturnType<typeof protectForm>
type ErrorHook = (error: Error) => void | Promise<void>
type AnyHandler = MiddlewareHandler | ErrorRequestHandler

function routeName(route: CustomRoute, group?: RouteGroup): string {
  return `${route.method} ${group?.prefix ?? ''}${route.path}`
}

/** The protected forms of a server: read before anything is mounted, so that a mistake stops the start */
class ProtectedForms {
  // By name: the same route object can be in two groups
  private readonly forms = new Map<string, FormProtection>()
  private readonly guarded = new WeakMap<Request, FormProtection | undefined>()

  private constructor(private readonly routes: (CustomRoute | RouteGroup)[]) {}

  static async prepare(routes: (CustomRoute | RouteGroup)[], integration: ExpressIntegration): Promise<ProtectedForms> {
    const result = new ProtectedForms(routes)
    for (const entry of routes) {
      if (!isRouteGroup(entry)) await result.add(entry, integration)
      else for (const route of entry.routes) await result.add(route, integration, entry)
    }
    return result
  }

  private async add(route: CustomRoute, integration: ExpressIntegration, group?: RouteGroup): Promise<void> {
    if (!route.form) return
    const name = routeName(route, group)
    if (route.method === 'GET') throw new Error(`Form ${name}: a form is sent with POST, PUT, PATCH or DELETE, not GET`)
    const core = integration.core
    if (!core) throw new Error(`Form ${name}: Trokky is not initialized`)
    if (this.forms.has(name)) throw new Error(`Form ${name} is declared twice`)
    this.forms.set(name, protectForm(route.form, name, core))

    // Without a provider the engine decides, by its environment, whether a form may go without
    if (route.form.captcha !== false && !core.getCaptchaProvider() && !(await core.verifyCaptcha('')).success) {
      logger.error(`Form ${name} refuses everyone: no working CAPTCHA is configured. Set \`captcha\`, or \`form.captcha: false\` to go without.`)
    }
  }

  get(route: CustomRoute, group?: RouteGroup): FormProtection | undefined {
    return route.form ? this.forms.get(routeName(route, group)) : undefined
  }

  /**
   * Put the guards in front of the API. The custom routes are all laid out again in their order,
   * in the same kind of routers: the guard that runs is the one of the route that will answer, and
   * no way of writing a path gets around it.
   */
  mountGuards(app: Express): void {
    if (this.forms.size === 0) return
    const guards = Router()
    for (const entry of this.routes) {
      if (!isRouteGroup(entry)) {
        this.guard(guards, entry)
        continue
      }
      const router = Router()
      for (const route of entry.routes) this.guard(router, route, entry)
      guards.use(entry.prefix, router)
    }
    // A router answers OPTIONS by itself, before the CORS middleware of the site has seen it
    app.use((req, res, next) => (req.method === 'OPTIONS' ? next() : guards(req, res, next)))
  }

  private guard(target: Router, route: CustomRoute, group?: RouteGroup): void {
    const protection = this.get(route, group)
    const first: MiddlewareHandler = (req, _res, next) => {
      if (this.guarded.has(req)) return next('route')
      this.guarded.set(req, protection)
      next()
    }
    const guard = (protection?.guard ?? []).map((handler) => catchErrors(handler))
    ;(target as any)[route.method.toLowerCase()](route.path, first, ...guard)
  }

  /** The guard again in the route itself, for a request that another route passed on to this one */
  passedOn(protection: FormProtection): AnyHandler[] {
    return protection.guard.map((handler) => {
      // Those that answer errors only run after one
      if (handler.length > 3) return handler
      return catchErrors((req: Request, res: Response, next: NextFunction) =>
        this.guarded.get(req) === protection ? next() : (handler as MiddlewareHandler)(req, res, next)
      )
    })
  }

  /** For the errors of a group's middleware: Express does not show those to the route */
  readonly onError: ErrorRequestHandler = (error, req, res, next) => {
    const protection = this.guarded.get(req)
    if (protection) protection.onError(error, req, res, next)
    else next(error)
  }
}

function mountCustomRoutes(
  app: Express,
  routes: (CustomRoute | RouteGroup)[],
  integration: ExpressIntegration,
  forms: ProtectedForms,
  onError?: ErrorHook
): void {
  let mountedCount = 0
  const unprotected: string[] = []
  const mount = (target: Express | Router, route: CustomRoute, group?: RouteGroup): void => {
    if (!mountRoute(target, route, integration, forms, forms.get(route, group), onError, group?.auth)) unprotected.push(routeName(route, group))
    mountedCount++
  }

  for (const routeOrGroup of routes) {
    if (isRouteGroup(routeOrGroup)) {
      // Handle route group
      const router = Router()

      // Apply group middleware
      if (routeOrGroup.middleware) {
        for (const mw of flatten(routeOrGroup.middleware)) {
          router.use(catchErrors(mw, onError))
        }
      }

      // Mount routes in group
      for (const route of routeOrGroup.routes) {
        mount(router, route, routeOrGroup)
      }

      router.use(forms.onError)

      app.use(routeOrGroup.prefix, router)
      logger.debug(`Mounted route group: ${routeOrGroup.prefix}`)
    } else {
      // Handle individual route
      mount(app, routeOrGroup)
    }
  }

  logger.info(`Mounted ${mountedCount} custom routes`)
  if (unprotected.length > 0) {
    logger.warn(
      `Anyone can call these routes, as often as they like: ${unprotected.join(', ')}. Add \`form: {}\` to a public ` +
        'form for a CAPTCHA and limits, `auth` to a route for signed-in users, or `form: false` when the route protects itself.'
    )
  }
}

/**
 * Express 4 does not see a promise that fails, and Node then stops the process: one request
 * could take the whole site down.
 */
function catchErrors(handler: AnyHandler, onError?: ErrorHook): AnyHandler {
  const run = (result: unknown, req: Request, res: Response, next: NextFunction): void => {
    if (typeof (result as Promise<void> | undefined)?.then !== 'function') return
    (result as Promise<void>).then(undefined, (reason) => {
      const error = asError(reason)
      // The site's own hook heard of these when they were unhandled rejections
      Promise.resolve()
        .then(() => onError?.(error))
        .catch((failure) => logger.error('server.lifecycle.onError failed', failure))
      // Answered already: nobody is waiting for this one
      if (res.writableEnded) logger.error(`${req.method} ${req.path} failed after its answer`, error)
      else next(error)
    })
  }

  // Four arguments make an error handler: Express recognises them by their number
  if (handler.length > 3) {
    return (error: unknown, req: Request, res: Response, next: NextFunction) => {
      try {
        run((handler as ErrorRequestHandler)(error, req, res, next), req, res, next)
      } catch (reason) {
        next(asError(reason))
      }
    }
  }
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      run((handler as MiddlewareHandler)(req, res, next), req, res, next)
    } catch (reason) {
      next(asError(reason))
    }
  }
}

/** Express goes on to the next handler when an error is empty, or the word 'route' */
function asError(reason: unknown): Error {
  return typeof reason === 'object' && reason !== null ? (reason as Error) : new Error(String(reason ?? 'Failed without a reason'))
}

/** Express takes lists in lists, so sites may have some */
function flatten(handlers: MiddlewareHandler[]): MiddlewareHandler[] {
  const flat = handlers.flat(Infinity) as MiddlewareHandler[]
  if (flat.some((handler) => typeof handler !== 'function')) throw new Error('A custom route or its group has a middleware or handler that is not a function')
  return flat
}

/** Returns false when anyone can call the route and nothing limits it */
function mountRoute(
  target: Express | Router,
  route: CustomRoute,
  integration: ExpressIntegration,
  forms: ProtectedForms,
  protection: FormProtection | undefined,
  onError: ErrorHook | undefined,
  groupAuth?: boolean | 'admin' | 'public'
): boolean {
  const { path, method, handler, middleware = [], auth, form } = route

  // Determine auth requirement (route-level overrides group-level)
  const authRequirement = auth ?? groupAuth ?? 'public'

  // Build middleware chain
  const middlewareChain: AnyHandler[] = flatten(middleware).map((mw) => catchErrors(mw, onError))
  const handlers: AnyHandler[] = flatten([handler as MiddlewareHandler]).map((each) => catchErrors(each, onError))

  if (protection) {
    middlewareChain.unshift(...forms.passedOn(protection))
    handlers.unshift(catchErrors(protection.check, onError))
    handlers.push(protection.onError)
  }

  // Add auth middleware if required
  if (authRequirement === true || authRequirement === 'admin') {
    const core = (integration as any).config?.core
    const authMiddleware: MiddlewareHandler = async (req, res, next) => {
      const authHeader = req.headers.authorization
      if (!authHeader) {
        res.status(401).json({ error: 'Authentication required' })
        return
      }

      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader

      try {
        if (!core) {
          res.status(500).json({ error: 'Authentication not configured' })
          return
        }

        const session = await core.verifyAnyToken(token)
        if (!session) {
          res.status(401).json({ error: 'Invalid or expired token' })
          return
        }

        // For admin-only routes, verify admin role
        if (authRequirement === 'admin' && session.role !== 'admin') {
          res.status(403).json({ error: 'Admin access required' })
          return
        }

        // Attach user info to request
        ;(req as any).user = session
        next()
      } catch (error) {
        res.status(401).json({ error: 'Authentication failed' })
      }
    }
    middlewareChain.unshift(authMiddleware as any)
  }

  handlers.unshift(...middlewareChain)

  // Mount based on method
  const lowerMethod = method.toLowerCase() as 'get' | 'post' | 'put' | 'delete' | 'patch'
  ;(target as any)[lowerMethod](path, ...handlers)

  logger.debug(`Mounted route: ${method} ${path}`, { auth: authRequirement })
  return method === 'GET' || form !== undefined || authRequirement === true || authRequirement === 'admin'
}

function isRouteGroup(route: CustomRoute | RouteGroup): route is RouteGroup {
  return 'prefix' in route && 'routes' in route
}

// =============================================================================
// SHUTDOWN HANDLING
// =============================================================================

/**
 * Exported for tests only — the package index deliberately exposes just `startServer` and
 * `createServer`, and the ordering this function enforces (drain, then release handles) is
 * worth asserting directly.
 */
export function createShutdownHandler(
  server: Server,
  config: TrokkyConfigWithDefaults,
  integration: ExpressIntegration,
  mailService?: MailService
): () => Promise<void> {
  let isShuttingDown = false

  return async () => {
    if (isShuttingDown) {
      logger.warn('Shutdown already in progress')
      return
    }
    isShuttingDown = true

    logger.info('Shutting down Trokky server...')

    // Call beforeShutdown lifecycle hook
    if (config.server.lifecycle?.beforeShutdown) {
      try {
        await config.server.lifecycle.beforeShutdown()
      } catch (error) {
        logger.error('Error in beforeShutdown hook', error)
      }
    }

    // Close HTTP server
    await new Promise<void>((resolve) => {
      server.close(() => {
        logger.info('HTTP server closed')
        resolve()
      })
    })

    // Closing the HTTP server only stops it accepting connections. The core still holds the
    // handles that keep the process alive — the data adapter's connection pool, the event
    // storage's cleanup interval — so release them here, after the last request has drained.
    // Each teardown is caught on its own: the SMTP pool is exactly as capable of holding the
    // process open as the database pool is, so a core that fails to close must not take the
    // mail transport down with it, or the other way round.
    try {
      await integration.core?.shutdown?.()
    } catch (error) {
      logger.error('Error during core shutdown', error)
    }

    try {
      await mailService?.close()
    } catch (error) {
      logger.error('Error closing mail service', error)
    }

    logger.info('Trokky server stopped')
  }
}

function setupProcessHandlers(
  stop: () => Promise<void>,
  config: TrokkyConfigWithDefaults
): void {
  const handleSignal = async (signal: string) => {
    logger.info(`Received ${signal}, initiating graceful shutdown...`)
    await stop()
    process.exit(0)
  }

  process.on('SIGTERM', () => handleSignal('SIGTERM'))
  process.on('SIGINT', () => handleSignal('SIGINT'))

  // Handle uncaught errors
  if (config.server.lifecycle?.onError) {
    process.on('uncaughtException', async (error) => {
      logger.error('Uncaught exception', error)
      await config.server.lifecycle!.onError!(error)
    })

    process.on('unhandledRejection', async (reason) => {
      const error = reason instanceof Error ? reason : new Error(String(reason))
      logger.error('Unhandled rejection', error)
      await config.server.lifecycle!.onError!(error)
    })
  }
}

// =============================================================================
// UTILITIES
// =============================================================================

function countHooks(hooks?: HooksConfig): number {
  if (!hooks) return 0

  let count = 0
  const hookKeys = [
    'document.created',
    'document.updated',
    'document.deleted',
    'document.published',
    'document.unpublished',
    'user.created',
    'user.updated',
    'user.deleted',
    'user.login',
    'user.logout',
    'media.uploaded',
    'media.deleted',
  ] as const

  for (const key of hookKeys) {
    if (hooks[key]) count++
  }

  if (hooks.webhooks) {
    count += hooks.webhooks.length
  }

  return count
}

function logStartupSummary(info: ServerInfo): void {
  console.log('')
  console.log('╔════════════════════════════════════════════════════════════╗')
  console.log('║                    🚀 Trokky Server                        ║')
  console.log('╠════════════════════════════════════════════════════════════╣')
  console.log(`║  Environment:    ${info.env.padEnd(42)}║`)
  console.log(`║  Port:           ${String(info.port).padEnd(42)}║`)
  console.log(`║  API:            http://localhost:${info.port}${info.apiPath.padEnd(22)}║`)
  console.log(`║  Health:         http://localhost:${info.port}/health${' '.repeat(17)}║`)
  console.log('╠════════════════════════════════════════════════════════════╣')
  console.log(`║  Mail:           ${(info.mailEnabled ? 'Enabled' : 'Disabled').padEnd(42)}║`)
  console.log(`║  Custom Routes:  ${String(info.customRoutesCount).padEnd(42)}║`)
  console.log(`║  Event Hooks:    ${String(info.hooksCount).padEnd(42)}║`)
  console.log('╚════════════════════════════════════════════════════════════╝')
  console.log('')
}

// =============================================================================
// ALTERNATIVE: CREATE WITHOUT STARTING
// =============================================================================

/**
 * Create a Trokky server without starting it.
 * Useful for testing or custom server management.
 *
 * @param config - Trokky configuration object
 * @returns Object with app, integration, and start function
 */
export async function createServer(config: TrokkyConfig): Promise<{
  app: Express
  integration: ExpressIntegration
  start: (port?: number) => Promise<TrokkyServerInstance>
}> {
  const fullConfig = withDefaults(config)

  // Create Express app
  const app: Express = express()

  if (fullConfig.server.trustProxy !== undefined) {
    app.set('trust proxy', fullConfig.server.trustProxy)
  }

  // Call beforeStart lifecycle hook
  if (fullConfig.server.lifecycle?.beforeStart) {
    await fullConfig.server.lifecycle.beforeStart(app)
  }

  // Create Trokky integration
  const integration = await TrokkyExpress.create(fullConfig)

  return {
    app,
    integration,
    start: async (port?: number) => {
      const actualPort = port || fullConfig.server.port || Number(process.env.PORT) || 3000

      // Mount routes
      integration.mount(app, {
        apiPath: fullConfig.server.basePath || '/api',
      })

      // Initialize mail, hooks, routes...
      // (Similar to startServer but allows custom port)

      const server = await new Promise<Server>((resolve, reject) => {
        const httpServer = app.listen(actualPort, '0.0.0.0', () => {
          resolve(httpServer)
        })
        httpServer.on('error', reject)
      })

      const stop = createShutdownHandler(server, fullConfig, integration)

      return {
        app,
        server,
        integration,
        stop,
        getInfo: () => ({
          port: actualPort,
          env: fullConfig.env,
          apiPath: fullConfig.server.basePath || '/api',
          mailEnabled: false,
          customRoutesCount: 0,
          hooksCount: 0,
        }),
      }
    },
  }
}
