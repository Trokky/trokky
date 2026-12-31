import { z } from 'zod'
import type {
  ConditionalConfig,
  FieldRegistry,
  FieldType
} from '../../types/index.js';
import { CORE_FIELD_TYPES } from '../../types/index.js';
import type { AuthFlowState, MediaListResult } from './storage-adapters.js';
import type {
  User,
  UserListOptions,
  AppToken,
  AppTokenListOptions,
  CreateAppTokenData,
  UpdateAppTokenData,
  AuthContext,
  AuthenticatedUser,
  AuthenticatedAppToken,
  // MFA types
  MFAMethodType,
  MFAMethod,
  TrustedDevice,
  MFAConfig,
  MFAPendingTokenPayload,
  MFASetupTokenPayload,
  TokenPayload,
  // Authentication result types
  AuthenticationResult,
  AuthenticationSuccessResult,
  AuthenticationMFARequiredResult,
  AuthenticationMFASetupRequiredResult
} from './user.js'
import type { PasskeyConfig } from '../../types/index.js'

// Audit actor types
export const AUDIT_ACTOR_TYPES = {
  USER: 'user',
  API: 'api',
  SYSTEM: 'system',
  WEBHOOK: 'webhook'
} as const;

export type AuditActorType = typeof AUDIT_ACTOR_TYPES[keyof typeof AUDIT_ACTOR_TYPES];

// Audit context for tracking who is performing actions
export interface AuditContext {
  userId: string
  userType: AuditActorType
  username?: string
  ipAddress?: string
  userAgent?: string
  /** The OAuth2 application acting for the user (e.g. the Trokky MCP server), if any */
  clientId?: string
  /** Its display name, recorded as it was at the time of the change */
  clientName?: string
}

// Audit log operations
export const AUDIT_OPERATIONS = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  PUBLISH: 'publish',
  UNPUBLISH: 'unpublish',
  RESTORE: 'restore'
} as const;

export type AuditOperation = typeof AUDIT_OPERATIONS[keyof typeof AUDIT_OPERATIONS];

// Comprehensive audit log entry
export interface AuditLog {
  id: string
  documentId: string
  collection: string
  operation: AuditOperation
  
  // Actor information
  actorId: string
  actorType: AuditActorType
  actorUsername?: string
  
  // Change details
  changes?: {
    before?: Record<string, unknown>
    after?: Record<string, unknown>
    fields?: string[] // List of changed field names
  }
  
  // Metadata
  timestamp: Date
  revision: number
  ipAddress?: string
  userAgent?: string
  sessionId?: string
  
  // Additional context
  metadata?: Record<string, unknown>
}

// Base document structure
export interface Document {
  id: string
  /**
   * The same value as `id`. Both spellings are always present: the filesystem adapter used to
   * return only `id` and the postgres adapter only `_id`, so consumers had to know which backend
   * they were on. Every adapter now returns both; prefer `id` in new code.
   */
  _id: string
  _collection: string
  _createdAt: Date
  _updatedAt: Date
  _revision?: number
  _status?: 'draft' | 'published'
  _createdBy?: string  // User ID who created the document
  _updatedBy?: string  // User ID who last updated the document
  _createdByType?: AuditActorType  // Type of actor who created
  _updatedByType?: AuditActorType  // Type of actor who updated
}

// Document with user content
export interface DocumentWithContent extends Document {
  [key: string]: unknown
}

// Document data without metadata
export type DocumentData = Omit<Document, 'id' | '_id' | '_collection' | '_createdAt' | '_updatedAt' | '_revision' | '_status'>

// Dynamic field type registry - allows @trokky/fields to register types at runtime
let _fieldRegistry: FieldRegistry | null = null;

export function setFieldRegistry(registry: FieldRegistry) {
  _fieldRegistry = registry;
}

export function getRegisteredFieldTypes(): string[] {
  if (_fieldRegistry) {
    return _fieldRegistry.getTypes();
  }
  // Fallback to core types
  return [...CORE_FIELD_TYPES];
}

// Field type schema - accepts any string to allow dynamic types
export const FieldTypeSchema = z.string();
export type { FieldType };

// Schema field definition interfaces
export interface FieldDefinition {
  type: FieldType
  required?: boolean
  description?: string
  validation?: Record<string, unknown>
  options?: Record<string, unknown> // For field-specific options (e.g., media field upload/browse settings)
  of?: FieldDefinition // For arrays  
  fields?: Record<string, FieldDefinition> | Array<{
    name: string
    type: string
    title: string
    description?: string
    required?: boolean
    validation?: any
    options?: any
    default?: any
    fields?: any
    to?: any
    of?: any
  }> // For objects - support both Record and Array formats
  to?: string // For references
  collection?: string // For references
  
  // Slug field specific properties
  source?: string | string[] // Source field(s) for auto-generation
  autoGenerate?: boolean // Enable auto-generation
  unique?: boolean // Require uniqueness
  maxLength?: number // Maximum length
  minLength?: number // Minimum length
  allowEmpty?: boolean // Allow empty values
  readOnly?: boolean // Read-only field
  preserveCase?: boolean // Preserve case in slugs
  allowedChars?: string // Additional allowed characters
  allowSlashes?: boolean // Allow slashes in slugs (for hierarchical paths)
  prefix?: string // Slug prefix
  suffix?: string // Slug suffix

  // Shown in the Studio only while this holds; the server validates the field only while shown
  conditional?: ConditionalConfig
  hidden?: boolean | ((values: Record<string, unknown>) => boolean)
}

// Schema field definition Zod schema
export const FieldDefinitionSchema: z.ZodSchema<any> = z.object({
  type: FieldTypeSchema,
  required: z.boolean().optional().default(false),
  description: z.string().optional(),
  validation: z.record(z.unknown()).optional(),
  options: z.record(z.unknown()).optional(), // For field-specific options
  of: z.lazy(() => FieldDefinitionSchema).optional(), // For arrays
  fields: z.union([
    z.record(z.lazy(() => FieldDefinitionSchema)),
    z.array(z.object({
      name: z.string(),
      type: z.string(),
      title: z.string(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      validation: z.any().optional(),
      options: z.any().optional(),
      default: z.any().optional(),
      fields: z.any().optional(),
      to: z.any().optional(),
      of: z.any().optional()
    }).passthrough()) // Keep conditional, hidden and other field keys, as the Record form does
  ]).optional(), // For objects - support both Record and Array formats
  to: z.string().optional(), // For references
  collection: z.string().optional(), // For references
  
  // Slug field specific properties
  source: z.union([z.string(), z.array(z.string())]).optional(), // Source field(s) for auto-generation
  autoGenerate: z.boolean().optional(), // Enable auto-generation
  unique: z.boolean().optional(), // Require uniqueness
  maxLength: z.number().optional(), // Maximum length
  minLength: z.number().optional(), // Minimum length
  allowEmpty: z.boolean().optional(), // Allow empty values
  readOnly: z.boolean().optional(), // Read-only field
  preserveCase: z.boolean().optional(), // Preserve case in slugs
  allowedChars: z.string().optional(), // Additional allowed characters
  prefix: z.string().optional(), // Slug prefix
  suffix: z.string().optional() // Slug suffix
}).passthrough() // Allow additional properties for extensibility

// Content schema definition
export const ContentSchemaSchema: z.ZodSchema<any> = z.object({
  name: z.string(),
  type: z.enum(['document', 'singleton']),
  title: z.string().optional(),
  description: z.string().optional(),
  singleton: z.boolean().optional(), // Allow singleton property
  // Changes to a published document wait until someone applies them
  pendingChanges: z.boolean().optional(),
  fields: z.record(FieldDefinitionSchema)
})

export type ContentSchema = z.infer<typeof ContentSchemaSchema>

// List options for queries
export interface ListOptions {
  limit?: number
  offset?: number
  filter?: Record<string, unknown>
  sort?: string | string[]
}

// Validation result
export interface ValidationResult {
  valid: boolean
  errors: ValidationErrorDetail[]
}

export interface ValidationErrorDetail {
  field: string
  message: string
  code: string
}

// Media file structure
export interface MediaFile {
  id: string
  url?: string  // Optional - frontend will construct URLs
  filename: string
  contentType: string
  size: number
  metadata?: Record<string, unknown>
  _createdAt: Date
}

export interface MediaMetadata {
  id: string
  filename: string
  contentType: string
  size: number
  extension: string
}

// Migration interface
export interface Migration {
  version: string
  description: string
  up: () => Promise<void>
  down: () => Promise<void>
}

// Storage adapter interface
export interface StorageAdapter {
  // Document operations
  getDocument(collection: string, id: string): Promise<Document | null>
  saveDocument(collection: string, id: string, data: DocumentData, auditContext?: AuditContext): Promise<Document>
  listDocuments(collection: string, options?: ListOptions): Promise<Document[]>
  deleteDocument(collection: string, id: string): Promise<void>

  // Media operations
  uploadFile(file: File, metadata: MediaMetadata): Promise<MediaFile>
  getFile(id: string): Promise<MediaFile | null>
  updateFile?(id: string, metadata: Record<string, any>): Promise<MediaFile>
  getFileContent(id: string): Promise<ArrayBuffer | null>
  listMedia?(options?: { limit?: number; offset?: number }): Promise<MediaListResult>
  deleteFile(id: string): Promise<void>
  
  // Variant operations (for image processing)
  saveVariantFile?(parentId: string, variantName: string, buffer: Buffer, format: string): Promise<string>
  getVariantContent?(parentId: string, variantName: string): Promise<ArrayBuffer | null>
  getVariantUrl?(parentId: string, variantName: string): string
  deleteVariantFiles?(parentId: string): Promise<void>

  // User operations (system entities)
  getUser?(id: string): Promise<User | null>
  saveUser?(id: string, userData: Partial<User>): Promise<User>
  /** Update a user only while the stored password hash still matches (atomic compare-and-set) */
  saveUserIf?(id: string, userData: Partial<User>, condition: { passwordHash: string }): Promise<User | null>
  listUsers?(options?: UserListOptions): Promise<User[]>
  deleteUser?(id: string): Promise<void>
  getUserByUsername?(username: string): Promise<User | null>
  getUserByEmail?(email: string): Promise<User | null>

  // App token operations
  getAppToken?(id: string): Promise<AppToken | null>
  saveAppToken?(id: string, tokenData: Partial<AppToken>): Promise<AppToken>
  listAppTokens?(options?: AppTokenListOptions): Promise<AppToken[]>
  deleteAppToken?(id: string): Promise<void>
  getAppTokenByHash?(hash: string): Promise<AppToken | null>

  // Sign-ins that span two requests, and ended sessions: see DataStorageAdapter
  saveAuthFlowState?(state: AuthFlowState): Promise<void>
  getAuthFlowState?(id: string, kind: AuthFlowState['kind']): Promise<AuthFlowState | null>
  consumeAuthFlowState?(id: string, kind: AuthFlowState['kind']): Promise<AuthFlowState | null>
  deleteExpiredAuthFlowStates?(): Promise<number>

  // Utility operations
  healthCheck(): Promise<boolean>
  migrate(migrations: Migration[]): Promise<void>
}

// Configuration types
export interface StorageAdapterOptions {
  [key: string]: string | number | boolean | undefined
}

export interface ApiConfig {
  basePath?: string
  cors?: boolean
  /** Budget of each operation, counted for all callers together. Default: 1000 a minute */
  rateLimit?: {
    windowMs?: number
    maxRequests?: number
    /** A different budget for some operations, by name */
    limits?: Record<string, { windowMs: number; maxRequests: number }>
  }
}

export interface TrokkyConfig {
  storage: {
    adapter: string
    options: StorageAdapterOptions
  }
  schemas: string | ContentSchema[]
  api?: ApiConfig
  media?: {
    imageProcessor?: 'none' | 'sharp' | 'cloudflare-images' | 'imagekit' | 'imgix' | 'custom'
    imageVariants?: Array<{
      name: string
      width?: number
      height?: number
      format?: 'jpeg' | 'png' | 'webp' | 'avif'
      quality?: number
      fit?: 'cover' | 'contain' | 'fill' | 'inside' | 'outside'
    }>
    imageProcessorOptions?: Record<string, unknown>
    // File validation configuration
    validation?: {
      maxFileSize?: number
      maxFiles?: number
      allowedTypes?: string[]
      allowedExtensions?: string[]
      forbiddenExtensions?: string[]
    }
  }
  // Schema enhancement features
  features?: {
    autoThumbnail?: {
      enabled?: boolean
      fieldName?: string
      skipSingletons?: boolean
      skipSchemas?: string[]
      maxFileSize?: number
      allowedTypes?: string[]
    }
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
  security?: {
    validateInput?: boolean
    /** `false` also turns off the limits on sign-in attempts; those on two-factor codes stay */
    rateLimitEnabled?: boolean
    tokens?: {
      accessTokenTtl?: string
      refreshTokenTtl?: string
      rememberMeTtl?: string
    }
    /** Passkey/WebAuthn configuration for passwordless authentication */
    passkey?: PasskeyConfig
    /** Multi-factor authentication settings */
    mfa?: {
      /**
       * Name shown beside a TOTP enrolment in an authenticator app, and used in
       * the email OTP subject and body. Falls back to the passkey `rpName`,
       * then the Studio branding title, then 'Trokky'.
       */
      issuer?: string
    }
  }
  // OAuth configuration (auto-enabled when credentials are set)
  oauth?: {
    google?: {
      clientId: string
      clientSecret: string
      redirectUri: string
    }
  }
  // CAPTCHA configuration (auto-enabled when credentials are set)
  captcha?: {
    provider: 'turnstile' | 'hcaptcha' | 'recaptcha'
    siteKey: string       // Public key for frontend widget
    secretKey: string     // Private key for backend verification
    options?: {
      theme?: 'light' | 'dark' | 'auto'
      size?: 'normal' | 'compact' | 'invisible'
      action?: string           // reCAPTCHA v3 action
      scoreThreshold?: number   // reCAPTCHA v3 threshold (0.0 - 1.0)
    }
    protectedEndpoints?: {
      login?: boolean                 // Default: true
      passwordResetRequest?: boolean  // Default: true
      passwordResetVerify?: boolean   // Default: true
    }
  }
  // Mail configuration
  mail?: import('./mail.js').MailConfig
}

// User management types (system entities, not user-defined schemas)
export type {
  User,
  UserRole,
  Permission,
  UserPreferences,
  CreateUserData,
  UpdateUserData,
  UserListOptions,
  LoginCredentials,
  UserSession,
  AppToken,
  AppTokenListOptions,
  CreateAppTokenData,
  UpdateAppTokenData,
  AuthContext,
  AuthenticatedUser,
  AuthenticatedAppToken,
  OAuthProvider,
  OAuthProviderType,
  // MFA types
  MFAMethodType,
  MFAMethod,
  TrustedDevice,
  MFAConfig,
  MFAPendingTokenPayload,
  MFASetupTokenPayload,
  TokenPayload,
  // Authentication result types
  AuthenticationResult,
  AuthenticationSuccessResult,
  AuthenticationMFARequiredResult,
  AuthenticationMFASetupRequiredResult
} from './user.js'

export { ROLE_PERMISSIONS } from './user.js'

// Re-export media types from @trokky/types
export type {
  MediaAssetReference,
  MediaFieldValue,
  MediaType,
  MediaAsset,
  MediaBrowserConfig
} from '../../types/index.js';

// Re-export passkey types from @trokky/types
export type {
  PasskeyConfig,
  PasskeyCredential,
  PasskeyAuthenticatorSelection,
  PasskeyCredentialDescriptor,
  PasskeyRegistrationOptions,
  PasskeyRegistrationOptionsRequest,
  PasskeyRegistrationVerifyRequest,
  PasskeyAuthenticationOptions,
  PasskeyAuthenticationOptionsRequest,
  PasskeyAuthenticationVerifyRequest,
  PasskeyUpdateRequest,
  PasskeyCredentialListResponse,
  PasskeySession,
  AuthenticatorTransportType
} from '../../types/index.js';

// Split storage adapter types
export type {
  DataStorageAdapter,
  MediaStorageAdapter,
  DataTransaction,
  MediaListOptions,
  MediaListResult,
  MediaVariant,
  SplitStorageConfig,
  TrokkyStorageAdapters,
  WebhookListOptions,
  AuthFlowState,
  SettingsConfig
} from './storage-adapters.js'

// Mail types
export type {
  MailConfig,
  PasswordResetToken,
  PasswordResetRequest,
  PasswordResetVerification
} from './mail.js'

// OAuth2 Authorization Server types
export type {
  OAuth2GrantType,
  OAuth2ClientType,
  OAuth2Client,
  OAuth2Scope,
  DeviceAuthorizationRequest,
  DeviceAuthorizationResponse,
  DeviceCodeState,
  DeviceTokenRequest,
  AuthorizationRequest,
  AuthorizationCodeState,
  AuthorizationCodeTokenRequest,
  RefreshTokenRequest,
  TokenResponse,
  OAuth2ErrorResponse,
  OAuth2ErrorCode,
  UserConsent,
  OAuth2AccessToken,
  OAuth2RefreshToken,
  CreateOAuth2ClientData,
  UpdateOAuth2ClientData
} from './oauth2.js'

export { SCOPE_TO_PERMISSIONS, BUILTIN_CLI_CLIENT } from './oauth2.js'