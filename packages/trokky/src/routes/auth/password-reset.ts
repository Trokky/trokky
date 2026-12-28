/**
 * Password Reset Routes
 *
 * API routes for password reset functionality with email notifications.
 */

import type { HttpRequest, HttpResponse } from '../types.js'
import {
  TrokkyCore,
  SecurityValidator,
  InvalidInputError,
  RateLimitError,
  createLogger,
  type PasswordResetRequest,
  type PasswordResetVerification,
  type PasswordResetToken,
  type User,
} from '../../core/index.js'
import { addressKey, generateRandomHex } from '../../core/index.js'
import { retryAfterHeader } from './too-many-requests.js'

const logger = createLogger('routes', 'PasswordReset')

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Generate a secure password reset token
 */
function generateResetToken(): string {
  return generateRandomHex(32) // 32 bytes = 64 character hex string
}

/**
 * Hash a reset token for storage using SHA-256
 * Works in both Node.js and edge environments
 */
async function hashResetToken(token: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(token)

  // Try Web Crypto API first (works in modern Node, browsers, edge runtimes)
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
  }

  // Fallback to Node.js crypto (should be rare with modern Node)
  if (typeof process !== 'undefined' && process.versions && process.versions.node) {
    try {
      const requireFunc = typeof require !== 'undefined' ? require : null
      if (!requireFunc) throw new Error('require not available')
      const crypto = requireFunc('crypto')
      const hash = crypto.createHash('sha256')
      hash.update(token)
      return hash.digest('hex')
    } catch (err) {
      logger.error('Failed to hash token with Node crypto', err)
      throw new Error('Crypto not available for hashing')
    }
  }

  throw new Error('No crypto implementation available for hashing')
}

/**
 * Constant-time string comparison to prevent timing attacks
 * Compares two strings without leaking information through timing
 */
function constantTimeCompare(a: string, b: string): boolean {
  // If lengths differ, still perform a comparison to maintain constant time
  const aLen = a.length
  const bLen = b.length
  const maxLen = Math.max(aLen, bLen)

  let result = aLen === bLen ? 0 : 1

  for (let i = 0; i < maxLen; i++) {
    const aChar = i < aLen ? a.charCodeAt(i) : 0
    const bChar = i < bLen ? b.charCodeAt(i) : 0
    result |= aChar ^ bChar
  }

  return result === 0
}

/**
 * Find user by reset token
 */
async function findUserByResetToken(core: TrokkyCore, hashedToken: string): Promise<User | null> {
  const users = await core.listUsers()
  return users.find((u) => {
    const resetData = u.preferences?.passwordReset as PasswordResetToken | undefined
    return (
      resetData &&
      constantTimeCompare(resetData.token, hashedToken) &&
      resetData.expiresAt > Date.now()
    )
  }) || null
}

// =============================================================================
// ROUTE HANDLERS
// =============================================================================

/**
 * POST /auth/request-reset
 * Request a password reset email
 */
export async function requestPasswordReset(
  req: HttpRequest,
  core: TrokkyCore
): Promise<HttpResponse> {
  try {
    const body = req.body as PasswordResetRequest

    // Validate request
    if (!body.email) {
      throw new InvalidInputError('Email is required', 'email')
    }

    const email = typeof body.email === 'string' ? body.email.trim() : body.email
    SecurityValidator.validateEmail(email)

    // Validate CAPTCHA if required
    const { validateCaptcha, getClientIp } = await import('./captcha.js')
    await validateCaptcha(core, body.captchaToken, getClientIp(req), 'passwordResetRequest')

    // Before the account is looked up, so that the refusal says nothing about it.
    // Limits: DEFAULT_OPERATION_LIMITS in core/security/rate-limiter.ts
    const address = addressKey(req.ip)
    if (address) await core.checkRateLimit('password-reset-ip', { address })
    await core.checkRateLimit('password-reset', { email: email.toLowerCase() })

    logger.info('Password reset requested', { email })

    // Find user by email using public API
    const user = await core.getUserByEmail(email)

    // SECURITY: Don't reveal if user exists or not
    // Always return success to prevent email enumeration
    if (!user) {
      logger.debug('Password reset requested for non-existent user', {
        email,
      })
      return {
        status: 200,
        headers: {},
        body: {
          success: true,
          message: 'If the email exists, a reset link has been sent',
        },
      }
    }

    // Check if user is active
    if (!user.isActive) {
      logger.warn('Password reset requested for inactive user', {
        userId: user.id,
        email,
      })
      return {
        status: 200,
        headers: {},
        body: {
          success: true,
          message: 'If the email exists, a reset link has been sent',
        },
      }
    }

    // Generate reset token
    const plainToken = generateResetToken()
    const hashedToken = await hashResetToken(plainToken)

    // Store reset token in user preferences
    const expiresAt = Date.now() + 60 * 60 * 1000 // 1 hour from now

    const resetData: PasswordResetToken = {
      token: hashedToken,
      expiresAt,
      createdAt: Date.now(),
      ipAddress: body.ipAddress,
    }

    // Update user with reset token using public API
    await core.updateUser(user.id, {
      preferences: {
        ...user.preferences,
        passwordReset: resetData,
      },
    })

    // Emit event for email notification using public API
    await core.events.emitEvent({
      type: 'user.password_reset_requested',
      source: 'api',
      data: {
        user,
        resetToken: plainToken, // Send plain token for email link
        userId: user.id,
      },
    })

    logger.info('Password reset token generated', {
      userId: user.id,
      expiresAt: new Date(expiresAt),
    })

    return {
      status: 200,
      headers: {},
      body: {
        success: true,
        message: 'If the email exists, a reset link has been sent',
      },
    }
  } catch (error) {
    logger.error('Failed to process password reset request', error)

    if (error instanceof InvalidInputError) {
      return {
        status: 400,
        headers: {},
        body: {
          success: false,
          error: error.message,
        },
      }
    }

    if (error instanceof RateLimitError) {
      return {
        status: 429,
        headers: retryAfterHeader(error),
        body: {
          success: false,
          error: 'Too many requests. Please try again later.',
        },
      }
    }

    return {
      status: 500,
      headers: {},
      body: {
        success: false,
        error: 'Failed to process password reset request',
      },
    }
  }
}

/**
 * POST /auth/reset-password
 * Reset password using token
 */
export async function resetPassword(
  req: HttpRequest,
  core: TrokkyCore
): Promise<HttpResponse> {
  try {
    const body = req.body as PasswordResetVerification

    // Validate request
    if (!body.token) {
      throw new InvalidInputError('Reset token is required', 'token')
    }

    if (!body.newPassword) {
      throw new InvalidInputError('New password is required', 'newPassword')
    }

    // Validate password strength using SecurityValidator
    SecurityValidator.validatePassword(body.newPassword)

    // Validate CAPTCHA if required
    const { validateCaptcha, getClientIp } = await import('./captcha.js')
    await validateCaptcha(core, body.captchaToken, getClientIp(req), 'passwordResetVerify')

    await limitTokenChecks(core, req)

    logger.info('Password reset attempt')

    // Hash the provided token to compare with stored hash
    const hashedToken = await hashResetToken(body.token)

    // Find user with this reset token using public API
    const user = await findUserByResetToken(core, hashedToken)

    if (!user) {
      logger.warn('Invalid or expired reset token used')
      return {
        status: 400,
        headers: {},
        body: {
          success: false,
          error: 'Invalid or expired reset token',
        },
      }
    }

    // Hash the new password using TrokkyCore's crypto adapter to ensure consistency
    // This ensures the same crypto adapter configuration is used for both password
    // hashing (during reset) and password verification (during login)
    const passwordHash = await core.hashPassword(body.newPassword)

    // Update user password and clear reset token using public API
    await core.updateUser(user.id, {
      passwordHash,
      preferences: {
        ...user.preferences,
        passwordReset: undefined, // Clear reset token
      },
    })

    // Emit event for password changed notification using public API
    await core.events.emitEvent({
      type: 'user.password_changed',
      source: 'api',
      data: {
        user,
        userId: user.id,
      },
    })

    logger.info('Password reset successful', { userId: user.id })

    return {
      status: 200,
      headers: {},
      body: {
        success: true,
        message: 'Password has been reset successfully',
      },
    }
  } catch (error) {
    logger.error('Failed to reset password', error)

    if (error instanceof InvalidInputError) {
      return {
        status: 400,
        headers: {},
        body: {
          success: false,
          error: error.message,
        },
      }
    }

    if (error instanceof RateLimitError) {
      return {
        status: 429,
        headers: retryAfterHeader(error),
        body: {
          success: false,
          error: 'Too many requests. Please try again later.',
        },
      }
    }

    return {
      status: 500,
      headers: {},
      body: {
        success: false,
        error: 'Failed to reset password',
      },
    }
  }
}

/** One budget for both routes that look a reset token up: each reads the list of users */
async function limitTokenChecks(core: TrokkyCore, req: HttpRequest): Promise<void> {
  const address = addressKey(req.ip)
  if (address) await core.checkRateLimit('password-reset-verify', { address })
}

/**
 * POST /auth/verify-reset-token
 * Verify if a reset token is valid (for frontend validation)
 */
export async function verifyResetToken(
  req: HttpRequest,
  core: TrokkyCore
): Promise<HttpResponse> {
  try {
    const body = req.body as { token: string }

    if (!body.token) {
      throw new InvalidInputError('Reset token is required', 'token')
    }

    await limitTokenChecks(core, req)

    // Hash the provided token
    const hashedToken = await hashResetToken(body.token)

    // Find user with this reset token using public API
    const user = await findUserByResetToken(core, hashedToken)

    if (!user) {
      return {
        status: 200,
        headers: {},
        body: {
          valid: false,
          message: 'Invalid or expired reset token',
        },
      }
    }

    const resetData = user.preferences?.passwordReset as PasswordResetToken
    const expiresIn = Math.floor((resetData.expiresAt - Date.now()) / 1000 / 60) // minutes

    return {
      status: 200,
      headers: {},
      body: {
        valid: true,
        expiresIn,
        message: 'Reset token is valid',
      },
    }
  } catch (error) {
    if (error instanceof RateLimitError) {
      return {
        status: 429,
        headers: retryAfterHeader(error),
        body: { success: false, error: { message: error.message } },
      }
    }

    logger.error('Failed to verify reset token', error)

    return {
      status: 500,
      headers: {},
      body: {
        valid: false,
        error: 'Failed to verify reset token',
      },
    }
  }
}
