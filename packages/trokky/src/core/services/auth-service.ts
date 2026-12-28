import type { CryptoAdapter } from '../crypto/adapter.js'
import { InvalidInputError } from '../errors/index.js'
import { scopedPermissions } from '../security/oauth2/scoped-permissions.js'
import type { TrokkyLogger } from '../utils/logger.js'
import type { AuditEvent } from '../core/engine.js'
import type { MFARequirement } from './mfa-service.js'
import type { AuthFlowState } from '../types/storage-adapters.js'
import { generateRandomHex } from '../utils/universal-crypto.js'
import { lifetimeMs, passwordFingerprint } from '../security/session.js'
import type {
  AppToken,
  AuthenticationResult,
  AuthenticationSuccessResult,
  MFAMethodType,
  TrokkyConfig,
  TrustedDevice,
  UpdateUserData,
  User,
  UserSession
} from '../types/index.js'

export interface AuthServiceDependencies {
  cryptoAdapter: CryptoAdapter
  jwtSecret: string
  config: TrokkyConfig
  logger: TrokkyLogger
  getUser: (id: string) => Promise<User | null>
  /** By username or email */
  getUserByLogin: (login: string) => Promise<User | null>
  updateUser: (id: string, userData: UpdateUserData) => Promise<User>
  /** Whether the grant an OAuth2 token was issued under still stands (not revoked, not lapsed) */
  isOAuth2GrantLive?: (user: User, grantId: string) => Promise<boolean>
  /** Conditional update, present only when the data adapter supports saveUserIf */
  updateUserIf?: (
    id: string,
    userData: Partial<UpdateUserData>,
    condition: { passwordHash: string }
  ) => Promise<User | null>
  validateAppToken: (token: string) => Promise<{ valid: boolean; appToken?: AppToken; error?: string }>
  /** Whether an OAuth2 client is configured as trusted (first-party) */
  isTrustedOAuth2Client?: (clientId: string) => boolean
  logAuditEvent: (event: AuditEvent) => void
  checkMFARequired: (userId: string) => Promise<MFARequirement>
  isDeviceTrusted: (userId: string, deviceId: string) => Promise<boolean>
  trustDevice: (
    userId: string,
    deviceId: string,
    deviceName: string,
    options?: { ipAddress?: string; userAgent?: string }
  ) => Promise<TrustedDevice>
  /** Count an attempt at a second factor or throw RateLimitError; call the result when it was right */
  reserveMFAAttempt: (user: User) => Promise<() => Promise<void>>
  /** Takes a backup code off the user's list, if it is on it */
  spendBackupCode: (userId: string, code: string) => Promise<{ valid: boolean; remainingCodes: string[] }>
  /** Short-lived records shared by every process: ended sessions, open two-factor challenges */
  flowStates: {
    save: (state: AuthFlowState) => Promise<void>
    get: (id: string, kind: AuthFlowState['kind']) => Promise<AuthFlowState | null>
    consume: (id: string, kind: AuthFlowState['kind']) => Promise<AuthFlowState | null>
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Lifetime of a refresh token when the person chose to stay signed in */
const REMEMBERED_REFRESH_TTL = '30d'

type MFATokenPayload = {
  type: 'mfa_pending' | 'mfa_setup'
  jti: string
  userId: string
  username: string
  mfaMethods?: MFAMethodType[]
  allowedMethods?: MFAMethodType[]
}

/**
 * Authentication service: password verification, JWT issuance and the
 * login flows (including MFA hand-off). Extracted from TrokkyCore.
 */
export class AuthService {
  constructor(private readonly deps: AuthServiceDependencies) {}

  // Authentication utilities
  public async verifyPassword(plainPassword: string, hashedPassword: string): Promise<boolean> {
    return await this.deps.cryptoAdapter.verifyPassword(plainPassword, hashedPassword)
  }

  /**
   * Hash a password using the configured crypto adapter
   * Exposed publicly to ensure consistent hashing across all password operations
   */
  public async hashPassword(password: string): Promise<string> {
    return await this.deps.cryptoAdapter.hashPassword(password)
  }

  public checkWeakPassword(password: string): { isWeak: boolean; reason?: string } {
    // Common weak passwords
    const commonPasswords = [
      'password', 'admin', 'changeme', 'changeme123', '123456',
      'qwerty', 'abc123', 'password123', 'admin123', 'letmein',
      'welcome', 'monkey', 'dragon', 'master', 'secret'
    ]

    // Check if password is too short
    if (password.length < 8) {
      return { isWeak: true, reason: 'Password is too short (minimum 8 characters)' }
    }

    // Check for common weak passwords
    if (commonPasswords.includes(password.toLowerCase())) {
      return { isWeak: true, reason: 'Password is a common weak password' }
    }

    // Check for simple patterns
    if (/^(.)\1+$/.test(password)) {
      return { isWeak: true, reason: 'Password contains only repeated characters' }
    }

    if (/^(012|123|234|345|456|567|678|789|890|abc|def|qwe|asd|zxc)/i.test(password)) {
      return { isWeak: true, reason: 'Password contains sequential characters' }
    }

    // Warn if password is short (8-11 characters) even if not technically weak
    if (password.length < 12) {
      return { isWeak: true, reason: 'Password is shorter than recommended (12+ characters)' }
    }

    // Check password complexity
    const hasLower = /[a-z]/.test(password)
    const hasUpper = /[A-Z]/.test(password)
    const hasNumber = /\d/.test(password)
    const hasSpecial = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)

    const complexityCount = [hasLower, hasUpper, hasNumber, hasSpecial].filter(Boolean).length

    if (complexityCount < 3) {
      return { isWeak: true, reason: 'Password lacks complexity (needs lowercase, uppercase, numbers, and/or symbols)' }
    }

    return { isWeak: false }
  }

  /**
   * The fingerprint a token for this user carries. A user record that went through an API answer
   * has lost its password hash, so it is read again: a token made without it would never work.
   */
  private async fingerprintOf(user: User): Promise<string> {
    const passwordHash = user.passwordHash || (await this.deps.getUser(user.id))?.passwordHash
    return passwordFingerprint(passwordHash, this.deps.jwtSecret)
  }

  /** Whether a token was made with the password this user has now */
  private matchesPassword(decoded: Record<string, unknown>, user: User): boolean {
    return decoded.pwd === passwordFingerprint(user.passwordHash, this.deps.jwtSecret)
  }

  // JWT Token Management
  /**
   * A session token for a user. Pass the same `sessionId` for the tokens of one sign-in, so that
   * signing out ends them together.
   */
  public async generateAuthToken(
    user: User,
    expiresIn: string = '24h',
    rememberMe?: boolean,
    sessionId: string = generateRandomHex(16),
    longestLifetimeMs: number = lifetimeMs(expiresIn)
  ): Promise<string> {
    const payload: Omit<UserSession, 'loginAt' | 'expiresAt'> &
      { rememberMe?: boolean; sid: string; sml: number; pwd: string } = {
      sid: sessionId,
      // How long any token of this session may last: what ending it has to outlive, whatever the
      // settings say by then
      sml: longestLifetimeMs,
      pwd: await this.fingerprintOf(user),
      userId: user.id,
      username: user.username,
      role: user.role,
      permissions: user.permissions,
      rememberMe: rememberMe // Store rememberMe flag in JWT payload
    }

    return await this.deps.cryptoAdapter.generateJWT(payload, this.deps.jwtSecret, { expiresIn })
  }

  public async verifyAuthToken(token: string): Promise<UserSession | null> {
    const decoded = await this.deps.cryptoAdapter.verifyJWT(token, this.deps.jwtSecret)

    // Handle both standard 'userId' claim and OAuth2 'sub' claim
    const userId = decoded?.userId || decoded?.sub
    const username = decoded?.username

    if (!decoded || !userId || !username) {
      return null
    }

    // Every JWT this server signs has one job. A Studio session token carries no `type`; an
    // OAuth2 access token is `oauth2_access`. Anything else — an OAuth2 refresh token, an MFA
    // pending or setup token — must not work as a bearer credential, or an MFA-pending token
    // would be a login that skipped the second factor.
    const tokenType = decoded.type as string | undefined
    if (tokenType !== undefined && tokenType !== 'oauth2_access') {
      return null
    }
    const scopes = tokenType === 'oauth2_access' && Array.isArray(decoded.scopes)
      ? (decoded.scopes as string[])
      : undefined
    if (tokenType === 'oauth2_access' && !scopes) {
      return null
    }

    const loginAt = decoded.iat ? new Date(decoded.iat * 1000).toISOString() : new Date().toISOString()
    const expiresAt = decoded.exp ? new Date(decoded.exp * 1000).toISOString() : undefined

    // Fetch fresh user data from storage to get current permissions
    try {
      const currentUser = await this.deps.getUser(userId)
      if (!currentUser || !currentUser.isActive) {
        return null // User no longer exists or is inactive
      }

      // A session ends when the password changes, or when it is signed out. One from before
      // sessions could be ended carries neither mark, and is refused: signing in again is cheap.
      if (!scopes) {
        if (!this.matchesPassword(decoded, currentUser) || typeof decoded.sid !== 'string') {
          return null
        }
        if (await this.deps.flowStates.get(decoded.sid, 'session_revoked')) {
          return null
        }
      }

      if (scopes) {
        // Valid only while the approval behind it stands: revoking it in Studio ends every
        // token issued under it, this one included
        const grantId = typeof decoded.grantId === 'string' ? decoded.grantId : undefined
        if (!grantId || !this.deps.isOAuth2GrantLive || !(await this.deps.isOAuth2GrantLive(currentUser, grantId))) {
          return null
        }
        const clientId = typeof decoded.clientId === 'string' ? decoded.clientId : undefined
        // A trusted (first-party) client acts as the user outright. Its session carries the
        // client id and no scopes: routes treat it as the user, the account routes still
        // refuse it because it is an OAuth2 token.
        if (clientId && this.deps.isTrustedOAuth2Client?.(clientId)) {
          return {
            userId,
            username,
            role: currentUser.role,
            permissions: currentUser.permissions,
            loginAt,
            expiresAt,
            clientId
          }
        }
        // Acts for the user, holds only what the user granted, and is never an admin: the
        // `api` role routes every check through `permissions` alone.
        return {
          userId,
          username,
          role: 'api',
          permissions: scopedPermissions(currentUser, scopes),
          loginAt,
          expiresAt,
          scopes,
          clientId
        }
      }

      return {
        userId,
        username,
        role: currentUser.role, // Use fresh role from storage
        permissions: currentUser.permissions, // Use fresh permissions from storage
        loginAt,
        expiresAt
      }
    } catch (error) {
      // A scoped token's rights depend on the user's current ones: without them, refuse
      if (scopes) {
        return null
      }
      // Whether this session was ended, or its user deactivated, cannot be known now. That is an
      // error and not a "no", which would sign people out whenever storage hiccups.
      throw error
    }
  }

  /**
   * Unified token validation that handles both JWT and API tokens
   * Returns a consistent UserSession interface for both token types
   */
  public async verifyAnyToken(token: string): Promise<UserSession | null> {
    // Check if it's a JWT token (3 parts separated by dots)
    const parts = token.split('.')
    if (parts.length === 3) {
      // JWT token - use existing verification
      return await this.verifyAuthToken(token)
    } else if (token.length === 64 && /^[a-f0-9]{64}$/.test(token)) {
      // API token - validate and get permissions
      const result = await this.deps.validateAppToken(token)
      if (result.valid && result.appToken) {
        // Create a session-like object for API tokens
        // The session is the token, never its creator: a token id that resolved to a
        // real user would let every route that acts on "the signed-in user" (/auth/me,
        // passkey and MFA enrolment, device-flow approval) act on that user's account.
        return {
          userId: `api-token:${result.appToken.id}`,
          username: `api-token-${result.appToken.name}`,
          role: 'api', // Special role for API tokens
          permissions: result.appToken.permissions,
          loginAt: new Date().toISOString(),
          expiresAt: result.appToken.expiresAt
        }
      }
    }

    return null
  }

  /**
   * Authentication result types for MFA support
   */
  public async authenticateUser(
    login: string,
    password: string,
    options: { rememberMe?: boolean; deviceId?: string } = {}
  ): Promise<AuthenticationResult | null> {
    try {
      let user = await this.deps.getUserByLogin(login)
      if (!user || !user.isActive) {
        // As much work as for a real account, or the time taken would tell who has one (it still
        // does for a hash in an older format, until its owner's next sign-in upgrades it)
        await this.hashPassword(password).catch(() => undefined)
        return null
      }

      // Verify password
      const isPasswordValid = await this.verifyPassword(password, user.passwordHash)
      if (!isPasswordValid) {
        return null
      }

      // Upgrade the stored hash if it uses an outdated format or work factor.
      // Never blocks login: any failure below is logged and ignored.
      const loginUpdate: UpdateUserData = { lastLoginAt: new Date().toISOString() }
      let loginUpdatePersisted = false
      if (this.deps.cryptoAdapter.needsRehash(user.passwordHash)) {
        try {
          const upgradedHash = await this.hashPassword(password)
          const updateUserIf = this.deps.updateUserIf
          if (updateUserIf) {
            // Atomic compare-and-set: the write only applies while the stored
            // hash is still the one we verified, so a password change/reset that
            // commits in between cannot be overwritten.
            const conditionalUpdate: Partial<UpdateUserData> = { ...loginUpdate, passwordHash: upgradedHash }
            const updated = await updateUserIf(
              user.id,
              conditionalUpdate,
              { passwordHash: user.passwordHash }
            )
            if (updated) {
              loginUpdatePersisted = true
              // Mirror the audit event updateUser would have emitted for this write
              this.deps.logAuditEvent({
                type: 'user_updated',
                targetUserId: user.id,
                username: user.username,
                action: `User updated`,
                timestamp: new Date().toISOString(),
                success: true,
                details: {
                  updatedFields: Object.keys(conditionalUpdate),
                  previousRole: user.role,
                  newRole: user.role
                }
              })
              this.deps.logger.debug('Password hash upgraded to current format', { userId: user.id })
            } else {
              this.deps.logger.debug('Skipped password hash upgrade: hash changed during login', { userId: user.id })
            }
          } else {
            // Adapter has no conditional update: guard with a re-read, which
            // narrows but does not close the race.
            const current = await this.deps.getUser(user.id)
            if (current && current.passwordHash === user.passwordHash) {
              loginUpdate.passwordHash = upgradedHash
            } else {
              this.deps.logger.debug('Skipped password hash upgrade: hash changed during login', { userId: user.id })
            }
          }
        } catch (error) {
          this.deps.logger.warn('Failed to upgrade password hash', { userId: user.id })
        }
      }

      // Persist last login time (and upgraded hash, if any) in a single write.
      // A storage failure here must not turn a correct password into a 401.
      if (!loginUpdatePersisted) {
        try {
          await this.deps.updateUser(user.id, loginUpdate)
          if (loginUpdate.passwordHash) {
            this.deps.logger.debug('Password hash upgraded to current format', { userId: user.id })
          }
        } catch (error) {
          this.deps.logger.warn('Failed to persist login update', { userId: user.id })
        }
      }

      // The tokens below are tied to the password as stored now, which the upgrade above, a
      // parallel sign-in or a reset may have just rewritten. Only the first two still match.
      const current = await this.deps.getUser(user.id)
      if (!current || !current.isActive) {
        return null
      }
      if (current.passwordHash !== user.passwordHash && !(await this.verifyPassword(password, current.passwordHash))) {
        return null
      }
      user = current

      // Check MFA requirements
      const mfaStatus = await this.deps.checkMFARequired(user.id)

      // If MFA is required
      if (mfaStatus.required) {
        // Check if device is trusted (can skip MFA)
        if (options.deviceId && mfaStatus.userHasMFA) {
          const isTrusted = await this.deps.isDeviceTrusted(user.id, options.deviceId)
          if (isTrusted) {
            // Device is trusted, issue full tokens
            return this.issueFullTokens(user, options)
          }
        }

        // User has MFA set up - require verification
        if (mfaStatus.userHasMFA) {
          // Generate MFA pending token (short-lived)
          const mfaToken = await this.generateMFAPendingToken(user, mfaStatus.methods)

          this.deps.logAuditEvent({
            type: 'user_login',
            userId: user.id,
            username: user.username,
            action: 'MFA verification required',
            timestamp: new Date().toISOString(),
            success: true,
            details: {
              mfaRequired: true,
              methods: mfaStatus.methods
            }
          })

          return {
            type: 'mfa_required',
            requiresMFA: true,
            mfaToken,
            methods: mfaStatus.methods,
            expiresIn: 300 // 5 minutes
          }
        }

        // Org or role requires MFA but user hasn't set it up
        if (mfaStatus.reason === 'org_required' || mfaStatus.reason === 'role_required') {
          const setupToken = await this.generateMFASetupToken(user, mfaStatus.methods)

          const message = mfaStatus.reason === 'role_required'
            ? `Your role (${user.role}) requires MFA. Please set up multi-factor authentication.`
            : 'Your organization requires MFA. Please set up multi-factor authentication.'

          this.deps.logAuditEvent({
            type: 'user_login',
            userId: user.id,
            username: user.username,
            action: 'MFA setup required',
            timestamp: new Date().toISOString(),
            success: true,
            details: {
              mfaSetupRequired: true,
              allowedMethods: mfaStatus.methods,
              reason: mfaStatus.reason
            }
          })

          return {
            type: 'mfa_setup_required',
            requiresMFASetup: true,
            setupToken,
            allowedMethods: mfaStatus.methods,
            message,
            expiresIn: 900 // 15 minutes
          }
        }
      }

      // No MFA required - issue full tokens
      return this.issueFullTokens(user, options)
    } catch (error) {
      // A name nobody can have
      if (error instanceof InvalidInputError) return null
      // Not a wrong password, so not answered as one
      this.deps.logger.error('Authentication failed', { error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  /**
   * Issue full authentication tokens after successful login (including MFA if required)
   */
  public async issueFullTokens(
    user: User,
    options: { rememberMe?: boolean } = {}
  ): Promise<AuthenticationSuccessResult> {
    const { token, refreshToken, expiresAt } = await this.issueTokenPair(user, options.rememberMe)

    // Log successful login
    this.deps.logAuditEvent({
      type: 'user_login',
      userId: user.id,
      username: user.username,
      action: 'User authenticated successfully',
      timestamp: new Date().toISOString(),
      success: true,
      details: {
        role: user.role,
        lastLoginAt: new Date().toISOString(),
        rememberMe: options.rememberMe
      }
    })

    // Return user without password hash
    const { passwordHash, ...safeUser } = user
    return {
      type: 'success',
      user: { ...safeUser, passwordHash: '' } as User,
      token,
      refreshToken,
      expiresAt
    }
  }

  /** The access and refresh tokens of one session, new unless its id is given */
  private async issueTokenPair(
    user: User,
    rememberMe?: boolean,
    sessionId: string = generateRandomHex(16),
    earlierLifetimeMs = 0
  ): Promise<{ token: string; refreshToken: string; expiresAt: string }> {
    const ttl = this.deps.config.security?.tokens
    const accessTtl = rememberMe ? (ttl?.rememberMeTtl || '7d') : (ttl?.accessTokenTtl || '2h')
    const refreshTtl = rememberMe ? REMEMBERED_REFRESH_TTL : (ttl?.refreshTokenTtl || '7d')

    const longest = Math.max(earlierLifetimeMs, lifetimeMs(accessTtl), lifetimeMs(refreshTtl))
    const token = await this.generateAuthToken(user, accessTtl, rememberMe, sessionId, longest)
    const refreshToken = await this.generateAuthToken(user, refreshTtl, rememberMe, sessionId, longest)
    const decoded = await this.deps.cryptoAdapter.verifyJWT(token, this.deps.jwtSecret)
    const expiresAt = new Date(decoded?.exp ? decoded.exp * 1000 : Date.now() + 2 * 60 * 60 * 1000).toISOString()
    return { token, refreshToken, expiresAt }
  }

  /** Start a new session, keeping "stay signed in" as `previousToken` had it */
  public async startSession(
    user: User,
    previousToken?: string
  ): Promise<{ token: string; refreshToken: string; expiresAt: string }> {
    const previous = previousToken
      ? await this.deps.cryptoAdapter.verifyJWT(previousToken, this.deps.jwtSecret).catch(() => null)
      : null
    return this.issueTokenPair(user, previous?.rememberMe === true)
  }

  /**
   * End the session a token belongs to. Holding the token is enough to end it. The record is kept
   * for as long as any token of the session can still be valid.
   */
  public async revokeSession(token: string): Promise<boolean> {
    const decoded = await this.deps.cryptoAdapter.verifyJWT(token, this.deps.jwtSecret).catch(() => null)
    // Only a session token: an application's grant is revoked, not signed out
    if (!decoded || decoded.type !== undefined || typeof decoded.sid !== 'string') {
      return false
    }
    const ttl = this.deps.config.security?.tokens
    const longest = Math.max(
      ...[REMEMBERED_REFRESH_TTL, ttl?.accessTokenTtl, ttl?.refreshTokenTtl, ttl?.rememberMeTtl]
        .map(lifetimeMs),
      typeof decoded.sml === 'number' ? decoded.sml : 0,
      decoded.exp ? decoded.exp * 1000 - Date.now() : 0
    )
    const expiresAt = Date.now() + longest + DAY_MS
    // Ended before, for longer: leave that
    const earlier = await this.deps.flowStates.get(decoded.sid, 'session_revoked')
    if (earlier && new Date(earlier.expiresAt).getTime() >= expiresAt) return true
    await this.deps.flowStates.save({
      id: decoded.sid,
      kind: 'session_revoked',
      data: {},
      expiresAt: new Date(expiresAt).toISOString()
    })
    return true
  }

  /**
   * A token for the step between the password and a full session. It works once: the record saved
   * with it is taken when the step completes. Like a session, it dies with the password.
   */
  private async generateMFAToken(
    user: User,
    claims: Omit<MFATokenPayload, 'jti' | 'userId' | 'username'>,
    minutes: number
  ): Promise<string> {
    const jti = generateRandomHex(16)
    const payload = { ...claims, jti, pwd: await this.fingerprintOf(user), userId: user.id, username: user.username }
    const token = await this.deps.cryptoAdapter.generateJWT(payload, this.deps.jwtSecret, { expiresIn: `${minutes}m` })
    await this.deps.flowStates.save({
      id: jti,
      kind: 'mfa_challenge',
      data: {},
      expiresAt: new Date(Date.now() + minutes * 60 * 1000).toISOString()
    })
    return token
  }

  /** The payload of an MFA token that can still be used, with its user as stored now */
  private async readMFAToken(token: string): Promise<{ payload: MFATokenPayload; user: User } | null> {
    const payload = await this.deps.cryptoAdapter.verifyJWT(token, this.deps.jwtSecret) as
      (MFATokenPayload & Record<string, unknown>) | null
    if (!payload || (payload.type !== 'mfa_pending' && payload.type !== 'mfa_setup') || typeof payload.jti !== 'string') {
      return null
    }
    const user = await this.deps.getUser(payload.userId)
    if (!user || !user.isActive || !this.matchesPassword(payload, user)) {
      return null
    }
    return (await this.deps.flowStates.get(payload.jti, 'mfa_challenge')) ? { payload, user } : null
  }

  /**
   * Generate MFA pending token (used when MFA verification is needed)
   */
  public async generateMFAPendingToken(user: User, methods: MFAMethodType[]): Promise<string> {
    return this.generateMFAToken(user, { type: 'mfa_pending', mfaMethods: methods }, 5)
  }

  /**
   * Generate MFA setup token (used when org requires MFA but user hasn't set it up)
   */
  public async generateMFASetupToken(user: User, allowedMethods: MFAMethodType[]): Promise<string> {
    return this.generateMFAToken(user, { type: 'mfa_setup', allowedMethods }, 15)
  }

  /**
   * Complete MFA verification and issue full tokens
   * Call this after verifyMFACode returns true
   */
  public async completeMFAAuthentication(
    mfaToken: string,
    options: { rememberMe?: boolean; trustDevice?: boolean; deviceId?: string; deviceName?: string } = {}
  ): Promise<AuthenticationSuccessResult | null> {
    try {
      const pending = await this.readMFAToken(mfaToken)
      if (!pending || pending.payload.type !== 'mfa_pending') {
        return null
      }
      const { payload, user } = pending
      // Taken in one step, so two answers at once open one session
      if (!(await this.deps.flowStates.consume(payload.jti, 'mfa_challenge'))) {
        return null
      }

      // Trust device if requested
      if (options.trustDevice && options.deviceId) {
        await this.deps.trustDevice(
          user.id,
          options.deviceId,
          options.deviceName || 'Unknown Device'
        )
      }

      // Issue full tokens
      return this.issueFullTokens(user, options)
    } catch (error) {
      this.deps.logger.error('MFA authentication completion failed', {
        error: error instanceof Error ? error.message : String(error)
      })
      return null
    }
  }

  /**
   * Verify MFA setup token and return user info
   */
  public async verifyMFASetupToken(setupToken: string): Promise<{
    userId: string
    username: string
    allowedMethods: MFAMethodType[]
  } | null> {
    try {
      const payload = (await this.readMFAToken(setupToken))?.payload
      if (!payload || payload.type !== 'mfa_setup') {
        return null
      }

      return {
        userId: payload.userId,
        username: payload.username,
        allowedMethods: payload.allowedMethods ?? []
      }
    } catch {
      return null
    }
  }

  /**
   * Verify any MFA token (pending or setup) and return payload
   */
  public async verifyMFAToken(token: string): Promise<{
    type: 'mfa_pending' | 'mfa_setup'
    userId: string
    username: string
    mfaMethods?: MFAMethodType[]
    allowedMethods?: MFAMethodType[]
  } | null> {
    try {
      const payload = (await this.readMFAToken(token))?.payload
      if (!payload) {
        return null
      }

      return {
        type: payload.type,
        userId: payload.userId,
        username: payload.username,
        mfaMethods: payload.mfaMethods,
        allowedMethods: payload.allowedMethods
      }
    } catch {
      return null
    }
  }

  /**
   * Complete MFA setup and issue full authentication tokens
   * Used when a user sets up MFA during the login flow (when org requires MFA)
   */
  public async completeMFASetupAndLogin(
    setupToken: string,
    options: { rememberMe?: boolean } = {}
  ): Promise<AuthenticationSuccessResult | null> {
    try {
      const setup = await this.readMFAToken(setupToken)
      if (!setup || setup.payload.type !== 'mfa_setup') {
        return null
      }
      const { payload, user } = setup

      // Verify user now has MFA enabled
      if (!user.mfa?.enabled || !user.mfa.methods?.some(m => m.enabled && m.verified)) {
        this.deps.logger.warn('MFA setup completion attempted but MFA not enabled', {
          userId: user.id
        })
        return null
      }

      if (!(await this.deps.flowStates.consume(payload.jti, 'mfa_challenge'))) {
        return null
      }

      this.deps.logger.info('MFA setup completed, issuing auth tokens', {
        userId: user.id,
        username: user.username
      })

      // Issue full tokens
      return this.issueFullTokens(user, options)
    } catch (error) {
      this.deps.logger.error('MFA setup completion failed', {
        error: error instanceof Error ? error.message : String(error)
      })
      return null
    }
  }

  /**
   * Verify a backup code for a user
   * Returns result with remaining codes if valid
   */
  public async verifyBackupCode(userId: string, code: string): Promise<{
    valid: boolean
    remainingCodes: string[]
  }> {
    const user = await this.deps.getUser(userId)
    if (!user || !user.mfa?.backupCodes) {
      return { valid: false, remainingCodes: [] }
    }

    const attemptWasRight = await this.deps.reserveMFAAttempt(user)
    const result = await this.deps.spendBackupCode(userId, code)
    if (result.valid) await attemptWasRight()
    return result
  }

  /**
   * New tokens for the session of a refresh token, or null when it is over. Throws when storage
   * cannot be read: answering null would tell the client to sign the person out.
   */
  public async refreshAuthToken(refreshToken: string): Promise<{ token: string; refreshToken: string; user: User; expiresAt: string } | null> {
    // Verify the refresh token
    const session = await this.verifyAuthToken(refreshToken)
    // Only a Studio session renews into a Studio session. An OAuth2 access token must not:
    // that would turn a scoped grant into the user's full rights.
    if (!session || session.clientId) {
      return null
    }

    const decoded = await this.deps.cryptoAdapter.verifyJWT(refreshToken, this.deps.jwtSecret)
    const user = await this.deps.getUser(session.userId)
    // Compared again on this copy: the new tokens are tied to its password, and a reset since
    // the check above must not be handed on to the old session
    if (!decoded || !user || !user.isActive || !this.matchesPassword(decoded, user)) {
      return null
    }

    // Same session, same "stay signed in"
    const tokens = await this.issueTokenPair(user, decoded.rememberMe === true, decoded.sid as string,
      typeof decoded.sml === 'number' ? decoded.sml : 0)
    return { ...tokens, user }
  }
}
