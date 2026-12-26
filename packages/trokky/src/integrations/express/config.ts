/**
 * Professional Trokky Express Configuration System
 *
 * This provides a clean, type-safe configuration interface that can be used
 * both directly in TrokkyExpress.setup() and via trokky.config.ts files.
 */

import type { ContentSchema, UserRole, TrokkyStorageAdapters, DataStorageAdapter, MediaStorageAdapter, PasskeyConfig, PublicForm } from '../../core/index.js'
import type { MailAdapter, TemplateRenderer } from '../../mail/index.js'
import { SET_JWT_SECRET } from '../../core/security/jwt-secret.js'
import type { Request, Response, NextFunction, Express } from 'express'

// Environment-aware configuration
export type TrokkyEnvironment = 'development' | 'production' | 'test'

// Storage configuration (SPLIT-FIRST ARCHITECTURE)
export interface StorageConfig {
  /** Data storage adapter configuration */
  data: {
    adapter: 'filesystem-data' | 'cloudflare-d1' | 'dynamodb' | 'postgres-data'
    options?: {
      // Filesystem data options
      contentDir?: string
      usersDir?: string
      tokensDir?: string
      webhooksDir?: string
      settingsDir?: string
      auditLogsDir?: string
      /**
       * Sign-in state that spans two requests (Google sign-in, passkey challenges, OAuth2 device
       * and authorization codes). Default './auth-flow-state', relative to the working directory.
       */
      authFlowStateDir?: string
      createDirs?: boolean
      prettyJson?: boolean
      jsonSpaces?: number
      silent?: boolean
      // Cloudflare D1 options
      database?: any // D1Database binding
      databaseName?: string
      tablePrefix?: string
      debug?: boolean
      enableFTS?: boolean
      enableAuditLog?: boolean
      migrations?: string[]
      // DynamoDB options
      region?: string
      accessKeyId?: string
      secretAccessKey?: string
      // PostgreSQL data options
      connection?: string
      schema?: string
      pool?: {
        max?: number
        idleTimeoutMillis?: number
        connectionTimeoutMillis?: number
      }
      useMigrations?: boolean
      dropExisting?: boolean
    }
  }
  /** Media storage adapter configuration */
  media: {
    adapter: 'filesystem-media' | 'cloudflare-r2' | 's3-media'
    options?: {
      // Filesystem media options
      mediaDir?: string
      createDirs?: boolean
      prettyJson?: boolean
      jsonSpaces?: number
      mediaBaseUrl?: string
      silent?: boolean
      // Cloudflare R2 options
      bucket?: any // R2Bucket binding
      bucketName?: string
      keyPrefix?: string
      debug?: boolean
      cacheControl?: string
      defaultMetadata?: Record<string, string>
      autoContentType?: boolean
      maxFileSize?: number
      allowPublicUrls?: boolean
      customDomain?: string
      defaultUrlExpiry?: number
      maxUrlExpiry?: number
      accountId?: string
      accessKeyId?: string
      secretAccessKey?: string
      cspConfig?: {
        enabled?: boolean
        defaultPolicy?: string
        policies?: Record<string, string>
        additionalDirectives?: string[]
        reportUri?: string
      }
      // S3-compatible options (adapter: 's3-media')
      endpoint?: string
      region?: string
      forcePathStyle?: boolean
      prefix?: string
      publicBaseUrl?: string
      defaultUrlExpirySeconds?: number
    }
  }
}


// Media processing configuration
export interface MediaConfig {
  /** Image processing engine */
  processor: 'none' | 'sharp' | 'cloudflare-images' | 'imagekit' | 'imgix'
  /** Auto-generated image variants */
  variants?: ImageVariant[]
  /** Upload limits */
  upload?: {
    maxFileSize?: number // bytes
    maxFiles?: number
    allowedMimeTypes?: string[]
  }
  /** Media serving configuration */
  serving?: {
    mode?: 'api' | 'static'
    staticBasePath?: string
    customDomain?: string
  }
  /**
   * Custom media URL generator.
   * Can be either a function or a configuration object for Studio.
   */
  mediaUrlGenerator?:
    | ((media: { _id: string; filename?: string; mimeType?: string }) => string)
    | {
        options?: {
          apiBasePath?: string
          mediaConfig?: {
            serving?: {
              mode?: 'api' | 'static'
              baseUrl?: string
            }
          }
        }
      }
}

export interface ImageVariant {
  name: string
  width?: number
  height?: number
  format?: 'jpeg' | 'png' | 'webp' | 'avif'
  quality?: number
  fit?: 'cover' | 'contain' | 'fill' | 'inside' | 'outside'
}

// Security configuration with environment awareness
export interface SecurityConfig {
  /** Enable JWT authentication (auto-enabled in production) */
  enabled?: boolean
  /** JWT secret key (required in production) */
  jwtSecret?: string
  /** Token expiration settings */
  tokens?: {
    accessTokenTtl?: string // e.g., '2h', '15m'
    refreshTokenTtl?: string // e.g., '7d', '30d'
    rememberMeTtl?: string // e.g., '30d', '90d'
  }
  /** Request validation */
  validation?: {
    input?: boolean
    schemas?: boolean
    permissions?: boolean
  }
  /**
   * Rate limiting. `windowMs` and `maxRequests` are the budget of each operation (reading a
   * document, listing media...), counted for all visitors together: a page rendered on the server
   * spends several, so a low number blocks the whole site. Default: 1000 a minute.
   *
   * Sign-in, password reset and two-factor codes have limits of their own, per person or address.
   */
  rateLimit?: {
    /** Default: true. Two-factor codes stay limited either way */
    enabled?: boolean
    windowMs?: number
    maxRequests?: number
    /** A different budget for some operations, by name */
    limits?: Record<string, { windowMs: number; maxRequests: number }>
    /** @deprecated Has never had any effect */
    skipSuccessfulRequests?: boolean
  }
  /** Admin user auto-creation */
  adminUser?: {
    username: string
    email: string
    password: string
    firstName: string
    lastName: string
    role?: UserRole
  }
  /** Crypto adapter options for password hashing */
  cryptoOptions?: {
    /** Force a specific adapter type: 'node' for bcrypt, 'webcrypto' for PBKDF2, 'auto' for auto-detect */
    adapterType?: 'node' | 'webcrypto' | 'auto'
    /** Salt rounds for password hashing (default: 12) */
    saltRounds?: number
    /**
     * PBKDF2 iteration count for the WebCrypto adapter (default: 100000).
     * Stored per hash, so changing it only affects new hashes; older hashes are
     * upgraded on next login.
     */
    pbkdf2Iterations?: number
  }
  /** Passkey/WebAuthn configuration for passwordless authentication */
  passkey?: PasskeyConfig
}

// =============================================================================
// SERVER LIFECYCLE CONFIGURATION
// =============================================================================

/**
 * Server lifecycle hooks for custom initialization and cleanup
 */
export interface ServerLifecycle {
  /**
   * Called before the server starts, after Express app is created
   * Use this to add custom middleware or configuration
   */
  beforeStart?: (app: Express) => Promise<void> | void
  /**
   * Called after the server starts listening
   * Use this for logging, health checks, or external service registration
   */
  afterStart?: (app: Express, port: number) => Promise<void> | void
  /**
   * Called before the server shuts down
   * Use this for cleanup, closing connections, etc.
   */
  beforeShutdown?: () => Promise<void> | void
  /**
   * Called on uncaught exceptions
   * Use this for error reporting/logging
   */
  onError?: (error: Error) => Promise<void> | void
}

// HTTP server configuration
export interface ServerConfig {
  /** API base path */
  basePath?: string
  /** Port number (development only) */
  port?: number
  /** CORS configuration */
  cors?: {
    origin?: boolean | string | string[] | ((origin: string) => boolean) | ((origin: string | undefined, callback: (err: Error | null, allow?: boolean | string) => void) => void)
    methods?: string[]
    allowedHeaders?: string[]
    credentials?: boolean
    maxAge?: number
  }
  /** Static file serving */
  static?: {
    /** Serve media files */
    media?: {
      path: string
      directory: string
      maxAge?: number
    }
    /** Serve Studio assets */
    assets?: {
      path: string
      directory: string
      maxAge?: number
    }
    /** Custom static routes */
    custom?: Array<{
      path: string
      directory: string
      maxAge?: number
    }>
  }
  /** Request body parsing */
  parsing?: {
    json?: {
      limit?: string
      strict?: boolean
    }
    urlencoded?: {
      limit?: string
      extended?: boolean
    }
  }
  /** Server lifecycle hooks */
  lifecycle?: ServerLifecycle
  /**
   * Express's `trust proxy`: how many proxies are in front of the server. Default 1 with
   * `mount()`. Sign-in limits count by the address it gives, so set `false` for a server that
   * visitors reach directly, or they can make their address up, and 2 behind a CDN and a proxy.
   * Never `true`: it believes whatever address the visitor sends.
   */
  trustProxy?: boolean | number | string
}

// Studio integration configuration
/**
 * Studio configuration the server exposes to the admin UI over the API
 * (`GET /config/studio`). This is data the UI reads; it has nothing to do
 * with *serving* the UI. Since 3.0 the site mounts Studio itself:
 *
 *   import { studioRouter } from '@trokky/studio/express'
 *   app.use('/studio', studioRouter({ apiPath: '/api' }))
 *
 * The navigation structure is a core concern (singleton enforcement reads it)
 * and lives at the top level of the config as `structure`.
 */
export interface StudioConfig {
  /**
   * Public URL the Studio is reachable at, e.g. `https://cms.example.com/studio`.
   * This is the one thing the server needs to know about where the site mounted
   * the Studio: it derives the device-flow approval page (`<url>/auth/device`)
   * and the base of links in system emails from it. Defaults to the
   * `STUDIO_URL` environment variable.
   */
  url?: string
  /** Studio branding (also merged with the branding stored in settings) */
  branding?: {
    title?: string
    logo?: string
    theme?: 'light' | 'dark' | 'system'
    colors?: {
      primary?: string
      accent?: string
    }
  }
  /** Session management, served to the Studio over the API */
  session?: {
    refreshBuffer?: number // milliseconds before expiry to auto-refresh
    warningBuffer?: number // milliseconds before expiry to show warning
    checkInterval?: number // milliseconds between session checks
    inactivityTimeout?: number // milliseconds of inactivity before logout
  }
}

/**
 * Keys under `studio` that no longer do anything. They are accepted and reported
 * at boot rather than refused: nothing depended on them, so a site carrying
 * them keeps starting while its owner cleans them up.
 */
export const IGNORED_STUDIO_KEYS: Record<string, string> = {
  fields: "'studio.fields' is ignored: custom field types are registered in the Studio build, never read from the server config.",
  settings: "'studio.settings' is ignored: the Studio never read pageSize, enableDrafts, enableVersioning, autoSave or autosaveInterval from the server.",
}

/** Names the `studio` keys that are accepted but do nothing. */
export function ignoredStudioKeys(studio: unknown): string[] {
  if (!studio || typeof studio !== 'object') return []
  return Object.keys(studio).filter(key => key in IGNORED_STUDIO_KEYS)
}

/**
 * The Studio's public URL, from the config or the STUDIO_URL environment
 * variable, without a trailing slash. Undefined when neither is set.
 */
export function resolveStudioUrl(config: { studio?: { url?: string } } | undefined): string | undefined {
  const raw = config?.studio?.url ?? process.env.STUDIO_URL
  if (!raw) return undefined
  return raw.replace(/\/+$/, '')
}

/**
 * Keys that used to live under `studio` and are refused since 3.0, with the
 * message the server prints so the migration is obvious.
 */
export const REMOVED_STUDIO_KEYS: Record<string, string> = {
  enabled:
    "'studio.enabled' is gone: the server no longer serves Studio. Mount it yourself with studioRouter() from '@trokky/studio/express', or simply do not mount it.",
  path:
    "'studio.path' is gone: the mount path is wherever you app.use() the router from '@trokky/studio/express'.",
  structure:
    "'studio.structure' has moved to the top-level 'structure' key: the navigation structure is read by the server for singleton enforcement, not only by Studio.",
  requireAuth: "'studio.requireAuth' is gone: it was never enforced. Studio always requires a session.",
  apiUrl: "'studio.apiUrl' is gone: pass apiPath or backendUrl to studioRouter() instead.",
}

/**
 * Fail loudly on a pre-3.0 `studio` block instead of silently ignoring keys that used to
 * decide whether and where Studio was served.
 */
export function assertStudioConfigShape(studio: unknown): void {
  if (!studio || typeof studio !== 'object') return
  const offending = Object.keys(studio).filter(key => key in REMOVED_STUDIO_KEYS)
  if (offending.length === 0) return
  const lines = offending.map(key => `  - ${REMOVED_STUDIO_KEYS[key]}`)
  throw new Error(
    `Unsupported 'studio' configuration (Trokky 3.0 moved Studio mounting out of the server):\n${lines.join('\n')}\n\nSee the 3.0 migration notes.`
  )
}

// =============================================================================
// MAIL CONFIGURATION
// =============================================================================

/**
 * Mail service configuration for system emails
 * Handles password reset, user invitations, notifications, etc.
 */
export interface MailConfig {
  /** Mail adapter instance (Resend, SMTP, SES, etc.) */
  adapter: MailAdapter
  /** Custom template renderer for email templates */
  templateRenderer?: TemplateRenderer
  /** Default sender email address */
  defaultFrom?: string
  /** Default sender display name */
  defaultFromName?: string
  /** Enable/disable specific notification types */
  notifications?: {
    /** Send email on password reset request */
    passwordReset?: boolean
    /** Send email when password is changed */
    passwordChanged?: boolean
    /** Send welcome email when user is created */
    userCreated?: boolean
    /** Send invitation email when user is invited */
    userInvited?: boolean
    /** Send security alerts (suspicious login, etc.) */
    securityAlerts?: boolean
  }
  /** Enable debug logging for mail operations */
  debug?: boolean
}

// =============================================================================
// HOOKS & EVENTS CONFIGURATION
// =============================================================================

/**
 * Event payload for document-related events
 */
export interface DocumentEvent {
  /** Event type identifier */
  type: string
  /** Schema/collection name */
  collection: string
  /** The document data */
  document: Record<string, unknown>
  /** Previous document state (for updates) */
  previousDocument?: Record<string, unknown>
  /** User who triggered the event */
  user?: {
    id: string
    username: string
    email: string
  }
  /** Event timestamp */
  timestamp: Date
}

/**
 * Event payload for user-related events
 */
export interface UserEvent {
  /** Event type identifier */
  type: string
  /** User data */
  user: {
    id: string
    username: string
    email: string
    firstName?: string
    lastName?: string
    role: string
  }
  /** Additional event metadata */
  metadata?: Record<string, unknown>
  /** Event timestamp */
  timestamp: Date
}

/**
 * Webhook configuration for external integrations
 */
export interface WebhookConfig {
  /** Webhook endpoint URL */
  url: string
  /** Events to trigger this webhook */
  events: string[]
  /** Secret for webhook signature verification */
  secret?: string
  /** Custom headers to include in webhook requests */
  headers?: Record<string, string>
  /** Retry configuration */
  retry?: {
    /** Maximum retry attempts */
    maxAttempts?: number
    /** Initial delay in milliseconds */
    initialDelay?: number
    /** Backoff multiplier */
    backoffMultiplier?: number
  }
}

/**
 * Event hook handler type
 */
export type EventHookHandler<T = DocumentEvent | UserEvent> = (event: T) => Promise<void> | void

/**
 * Hooks configuration for event handling
 */
export interface HooksConfig {
  // Document lifecycle events
  'document.created'?: EventHookHandler<DocumentEvent>
  'document.updated'?: EventHookHandler<DocumentEvent>
  'document.deleted'?: EventHookHandler<DocumentEvent>
  'document.published'?: EventHookHandler<DocumentEvent>
  'document.unpublished'?: EventHookHandler<DocumentEvent>

  // User lifecycle events
  'user.created'?: EventHookHandler<UserEvent>
  'user.updated'?: EventHookHandler<UserEvent>
  'user.deleted'?: EventHookHandler<UserEvent>
  'user.login'?: EventHookHandler<UserEvent>
  'user.logout'?: EventHookHandler<UserEvent>

  // Media events
  'media.uploaded'?: EventHookHandler<DocumentEvent>
  'media.deleted'?: EventHookHandler<DocumentEvent>

  // External webhooks (outbound HTTP calls)
  webhooks?: WebhookConfig[]
}

// =============================================================================
// CUSTOM ROUTES CONFIGURATION
// =============================================================================

/**
 * Route handler function type
 */
export type RouteHandler = (
  req: Request,
  res: Response,
  next: NextFunction
) => Promise<void> | void

/**
 * Middleware function type
 */
export type MiddlewareHandler = (
  req: Request,
  res: Response,
  next: NextFunction
) => Promise<void> | void

/**
 * Custom route definition
 */
export interface CustomRoute {
  /** Route path (Express-style, e.g., '/api/forms/contact') */
  path: string
  /** HTTP method */
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
  /** Route handler function */
  handler: RouteHandler
  /** Middleware to apply to this route */
  middleware?: MiddlewareHandler[]
  /**
   * Authentication requirement:
   * - true: Requires any authenticated user
   * - 'admin': Requires admin role
   * - 'public': No authentication required (default)
   */
  auth?: boolean | 'admin' | 'public'
  /**
   * Protect a form that anyone can send: CAPTCHA, limits per visitor and email address, and
   * checks on its fields. `{}` is enough to start. `false` says that this route protects itself
   * another way (a signed webhook, for example), and silences the warning at start.
   */
  form?: PublicForm | false
  /** Route description (for documentation) */
  description?: string
}

/**
 * Route group for organizing related routes
 */
export interface RouteGroup {
  /** Base path prefix for all routes in this group */
  prefix: string
  /** Middleware to apply to all routes in this group */
  middleware?: MiddlewareHandler[]
  /** Authentication requirement for all routes in this group */
  auth?: boolean | 'admin' | 'public'
  /** Routes in this group */
  routes: CustomRoute[]
}

// Main configuration interface
/** OAuth provider configuration */
export interface OAuthConfig {
  google?: {
    clientId: string
    clientSecret: string
    redirectUri: string
  }
}

/** CAPTCHA provider configuration */
export interface CaptchaConfig {
  provider: 'turnstile' | 'hcaptcha' | 'recaptcha'
  siteKey: string
  secretKey: string
  options?: {
    theme?: 'light' | 'dark' | 'auto'
    size?: 'normal' | 'compact' | 'invisible'
    /** Language code for CAPTCHA widget (e.g., 'fr', 'en'). Defaults to i18n.defaultLocale or 'auto' */
    language?: string
  }
  protectedEndpoints?: {
    login?: boolean
    passwordResetRequest?: boolean
    passwordResetVerify?: boolean
  }
}

/** Features configuration for enhanced content management */
export interface FeaturesConfig {
  /** Auto-generate thumbnails for documents */
  autoThumbnail?: {
    enabled?: boolean
    fieldName?: string
    skipSingletons?: boolean
    skipSchemas?: string[]
    maxFileSize?: number
    allowedTypes?: string[]
  }
  /** Auto-generate slugs for documents */
  autoSlug?: {
    enabled?: boolean
    sourceFields?: string[]
    unique?: boolean
  }
  /**
   * Field types beyond the built-in ones, such as custom Studio fields. Listing them stops the
   * startup warning for a type the server does not know.
   */
  customFieldTypes?: string[]
  /**
   * Refuse to start on schema mistakes the server would otherwise only warn about: an unknown
   * top-level key (silently dropped) or a field type that is neither built in nor listed in
   * customFieldTypes.
   */
  strictSchemas?: boolean
}

/** Internationalization (i18n) configuration */
export interface I18nConfig {
  /** Default locale for the CMS (default: 'en') */
  defaultLocale?: string
  /** Supported locales for content and UI (default: ['en', 'fr']) */
  supportedLocales?: string[]
  /** Fallback locale when translation is missing (default: 'en') */
  fallbackLocale?: string
  /** Detect browser language automatically (default: true) */
  detectBrowserLanguage?: boolean
  /** Enable debug logging for missing translations (default: false in production) */
  debug?: boolean
}

export interface TrokkyConfig {
  /** Environment mode */
  env?: TrokkyEnvironment
  /** Content schemas */
  schemas: ContentSchema[]
  /** Storage configuration */
  storage: StorageConfig
  /** Media processing */
  media?: MediaConfig
  /** Security and authentication */
  security?: SecurityConfig
  /** OAuth configuration */
  oauth?: OAuthConfig
  /** CAPTCHA configuration */
  captcha?: CaptchaConfig
  /** OAuth2 Authorization Server configuration (for CLI login and SSO) */
  oauth2?: {
    enabled?: boolean
    issuer?: string
    /**
     * Where the device-code flow sends a person to approve a sign-in (RFC 8628
     * `verification_uri`). Rarely needed: it is derived from `studio.url` as
     * `<studio.url>/auth/device`, falling back to `${issuer}/studio/auth/device`.
     */
    verificationUri?: string
    accessTokenTtl?: number
    refreshTokenTtl?: number
    deviceCodeTtl?: number
    authCodeTtl?: number
    pollingInterval?: number
    /** External OAuth2 clients for SSO */
    clients?: Array<{
      /** Unique client identifier */
      id: string
      /** Human-readable client name */
      name: string
      /** Client description */
      description?: string
      /** Client type: 'public' for SPAs/native apps, 'confidential' for server-side apps */
      type?: 'public' | 'confidential'
      /** Client secret (required for confidential clients) */
      secret?: string
      /** Allowed redirect URIs */
      redirectUris: string[]
      /** Allowed scopes */
      allowedScopes?: string[]
      /** Allowed grant types */
      grantTypes?: string[]
      /**
       * First-party application: its tokens act as the signed-in user with the user's own
       * role and permissions, whatever scopes they carry. For an organisation's own admin
       * tools built on Trokky sign-in. Still barred from account and security routes.
       * Default false: tokens hold only their scopes.
       */
      trusted?: boolean
    }>
  }
  /** Features configuration */
  features?: FeaturesConfig
  /** Internationalization (i18n) configuration */
  i18n?: I18nConfig
  /** HTTP server settings */
  server?: ServerConfig
  /**
   * Navigation structure: a structure object, or a function of
   * `{ user, schemas, core, config }` returning one. The server uses it to
   * enforce singletons and to serve `GET /config/structure`; Studio renders it.
   */
  structure?: any
  /** Studio configuration served to the admin UI over the API */
  studio?: StudioConfig
  /** Mail service configuration */
  mail?: MailConfig
  /** Event hooks and webhooks */
  hooks?: HooksConfig
  /** Custom API routes */
  routes?: (CustomRoute | RouteGroup)[]
}

// Configuration with smart defaults
export interface TrokkyConfigWithDefaults extends TrokkyConfig {
  env: TrokkyEnvironment
  media: Required<Omit<MediaConfig, 'mediaUrlGenerator'>> & {
    mediaUrlGenerator?: MediaConfig['mediaUrlGenerator']
  }
  security: Required<Omit<SecurityConfig, 'jwtSecret' | 'adminUser' | 'passkey'>> & {
    jwtSecret?: string
    adminUser?: SecurityConfig['adminUser']
    passkey?: SecurityConfig['passkey']
  }
  server: Required<Omit<ServerConfig, 'port' | 'lifecycle' | 'trustProxy'>> & {
    port?: number
    lifecycle?: ServerLifecycle
    trustProxy?: boolean | number | string
  }
  structure?: any
  studio: Required<Omit<StudioConfig, 'url'>> & { url?: string }
  /** i18n configuration with defaults applied */
  i18n: Required<I18nConfig>
  // These remain optional as they're truly opt-in features
  mail?: MailConfig
  hooks?: HooksConfig
  routes?: (CustomRoute | RouteGroup)[]
}

/**
 * Apply environment-aware defaults to configuration
 */
export function withDefaults(config: TrokkyConfig): TrokkyConfigWithDefaults {
  const env = config.env || (process.env.NODE_ENV as TrokkyEnvironment) || 'development'
  const isDev = env === 'development'
  const isProd = env === 'production'

  return {
    ...config,
    env,
    
    media: {
      processor: 'sharp',
      variants: [],
      upload: {
        maxFileSize: 50 * 1024 * 1024, // 50MB
        maxFiles: 10,
        allowedMimeTypes: [
          'image/jpeg', 'image/png', 'image/webp', 'image/svg+xml',
          'video/mp4', 'video/webm',
          'application/pdf', 'text/plain'
        ]
      },
      serving: {
        mode: 'api',
        staticBasePath: '/media'
      },
      ...config.media
    },
    
    security: {
      enabled: config.security?.enabled ?? true, // Secure by default - explicit opt-out required
      // No fixed development key: a known key lets anyone sign tokens on a site that forgot
      // NODE_ENV. Without one the engine uses a random key and says so.
      jwtSecret: config.security?.jwtSecret,
      tokens: {
        accessTokenTtl: '2h',
        refreshTokenTtl: '7d',
        rememberMeTtl: '30d',
        ...config.security?.tokens
      },
      validation: {
        input: true,
        schemas: true,
        permissions: true, // Secure by default - enable permissions everywhere
        ...config.security?.validation
      },
      rateLimit: {
        enabled: config.security?.rateLimit?.enabled ?? true, // Rate limiting on by default
        windowMs: 60 * 1000,
        maxRequests: 1000,
        ...config.security?.rateLimit
      },
      cryptoOptions: {
        adapterType: 'auto', // Auto-detect best crypto adapter (webcrypto in modern Node, bcrypt fallback)
        saltRounds: 12,
        pbkdf2Iterations: 100_000,
        ...config.security?.cryptoOptions
      },
      adminUser: config.security?.adminUser,
      passkey: config.security?.passkey
    },
    
    server: {
      basePath: '',
      port: isDev ? 3000 : undefined,
      cors: {
        origin: isDev ? ['http://localhost:5173', 'http://localhost:3000'] : false,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        credentials: true
      },
      static: {
        media: undefined, // Use API-based serving by default
        assets: undefined,
        custom: []
      },
      parsing: {
        json: { limit: '50mb', strict: false },
        urlencoded: { limit: '50mb', extended: true }
      },
      ...config.server
    },
    
    structure: config.structure,

    studio: {
      branding: {
        title: 'Trokky CMS',
        theme: 'system'
      },
      session: {
        refreshBuffer: 5 * 60 * 1000,    // 5 minutes
        warningBuffer: 10 * 60 * 1000,   // 10 minutes
        checkInterval: 30 * 1000,        // 30 seconds
        inactivityTimeout: 30 * 60 * 1000 // 30 minutes
      },
      ...config.studio
    },


    i18n: {
      defaultLocale: 'en',
      supportedLocales: ['en', 'fr'],
      fallbackLocale: 'en',
      detectBrowserLanguage: true,
      debug: isDev,
      ...config.i18n
    },

    // Pass through optional features (no defaults needed)
    mail: config.mail,
    hooks: config.hooks,
    routes: config.routes,
  }
}


/**
 * Define configuration with type safety and validation
 */
export function defineConfig(config: TrokkyConfig): TrokkyConfig {
  // Validate configuration
  if (!config.schemas || config.schemas.length === 0) {
    throw new Error('At least one schema must be defined')
  }
  
  if (!config.storage) {
    throw new Error('Storage configuration must be specified')
  }
  
  // Validate split storage configuration
  if (!config.storage.data?.adapter) {
    throw new Error('Data adapter must be specified')
  }
  if (!config.storage.media?.adapter) {
    throw new Error('Media adapter must be specified')
  }
  
  const env = config.env || process.env.NODE_ENV || 'development'
  if (env === 'production' && !config.security?.jwtSecret && !process.env.TROKKY_JWT_SECRET) {
    throw new Error(`No JWT secret, and this is production. ${SET_JWT_SECRET}`)
  }

  assertStudioConfigShape(config.studio)

  return config
}

/**
 * Load configuration from a TypeScript config file
 */
export async function loadConfig(configPath: string): Promise<TrokkyConfig> {
  try {
    // Dynamic import to load the config file
    const configModule = await import(configPath)
    const config = configModule.default || configModule
    
    if (!config) {
      throw new Error(`No default export found in ${configPath}`)
    }
    
    return config
  } catch (error) {
    throw new Error(`Failed to load config from ${configPath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

