import type { TrokkyLogger } from '../utils/logger.js'
import {
  createCaptchaProvider,
  type CaptchaProvider,
  type CaptchaProviderType,
  type CaptchaProtectedEndpoint,
  type CaptchaVerificationResult
} from '../security/captcha/index.js'
import { TrokkyConfig } from '../types/index.js'
import type { JwtSecretEnvironment } from '../security/jwt-secret.js'

export interface CaptchaServiceDependencies {
  config: TrokkyConfig
  logger: TrokkyLogger
  /** Where this runs: a missing captcha is refused in production and let through elsewhere */
  environment: JwtSecretEnvironment
}

/**
 * CAPTCHA provider configuration and token verification.
 */
export class CaptchaService {
  private captchaProvider: CaptchaProvider | null = null

  constructor(private readonly deps: CaptchaServiceDependencies) {
    if (deps.config.captcha && !this.isCaptchaConfigured()) {
      const { provider, siteKey, secretKey } = deps.config.captcha
      const missing = Object.entries({ provider, siteKey, secretKey }).filter(([, value]) => !value).map(([key]) => key)
      deps.logger.error(
        `CAPTCHA is set up but captcha.${missing.join(' and captcha.')} is empty: sign-in runs without it, and ` +
          'verifyCaptcha() refuses every form in production. Set the keys, or remove `captcha` from the config.'
      )
    }
  }

  /**
   * Get or create the CAPTCHA provider instance
   */
  public getCaptchaProvider(): CaptchaProvider | null {
    if (this.captchaProvider) return this.captchaProvider

    const config = this.deps.config.captcha
    if (!config?.siteKey || !config?.secretKey) return null

    try {
      this.captchaProvider = createCaptchaProvider(config.provider, {
        siteKey: config.siteKey,
        secretKey: config.secretKey,
        options: config.options,
      })
      return this.captchaProvider
    } catch (error) {
      this.deps.logger.error('Failed to create CAPTCHA provider', error)
      return null
    }
  }

  /**
   * Check if CAPTCHA is configured
   */
  public isCaptchaConfigured(): boolean {
    const config = this.deps.config.captcha
    return !!(config?.siteKey && config?.secretKey && config?.provider)
  }

  /**
   * Check if CAPTCHA is required for a specific endpoint
   * @param endpoint - The endpoint to check ('login', 'passwordResetRequest', 'passwordResetVerify')
   */
  public isCaptchaRequiredFor(endpoint: CaptchaProtectedEndpoint): boolean {
    if (!this.isCaptchaConfigured()) return false
    const protectedEndpoints = this.deps.config.captcha?.protectedEndpoints
    // Default: all endpoints are protected if no specific config
    if (!protectedEndpoints) return true
    return protectedEndpoints[endpoint] ?? true
  }

  /**
   * Get CAPTCHA configuration for frontend use
   * Returns public config (site key, provider, options) - never the secret key
   */
  public getCaptchaConfig(): { provider: CaptchaProviderType; siteKey: string; options?: Record<string, unknown> } | null {
    if (!this.isCaptchaConfigured()) return null
    const config = this.deps.config.captcha!
    return {
      provider: config.provider,
      siteKey: config.siteKey,
      options: config.options,
    }
  }

  /**
   * Verify a CAPTCHA token
   * @param token - The CAPTCHA token from the frontend widget
   * @param remoteIp - Optional client IP address for verification
   * @param options.required - Refuse outside production too when no CAPTCHA is configured
   *
   * Whoever calls this counts on it, so without a working provider the answer is no: a site that
   * lost its keys must not look protected. Outside production it passes, so that a form can be
   * tried locally without keys. A form that works without a CAPTCHA checks isCaptchaConfigured().
   */
  public async verifyCaptcha(
    token: string,
    remoteIp?: string,
    options: { required?: boolean } = {}
  ): Promise<CaptchaVerificationResult> {
    const provider = this.getCaptchaProvider()
    if (!provider) {
      if (options.required || this.isCaptchaConfigured() || this.deps.environment === 'production') {
        this.deps.logger.error('CAPTCHA verification refused: no CAPTCHA provider is configured')
        return { success: false, errorCodes: ['captcha-not-configured'] }
      }
      this.deps.logger.warn('CAPTCHA not checked: no provider is configured (refused in production)')
      return { success: true }
    }
    return provider.verify(token, remoteIp)
  }
}
