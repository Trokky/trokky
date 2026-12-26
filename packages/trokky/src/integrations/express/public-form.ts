/**
 * The protection of a public form, around its handler: limits, CAPTCHA, and the checks on its fields.
 */

import bodyParser from 'body-parser'
import type { ErrorRequestHandler, Request, Response } from 'express'
import { addressKey, checkForm, createLogger, RateLimitError, readForm, resolveForm } from '../../core/index.js'
import type { AttemptLimit, FormLimit, FormProblem, PublicForm, TrokkyCore } from '../../core/index.js'
import { retryAfterHeader } from '../../routes/auth/too-many-requests.js'
import type { MiddlewareHandler } from './config.js'

const logger = createLogger('express', 'PublicForm')

const STATUS: Record<FormProblem['code'], number> = {
  REQUIRED: 400,
  INVALID: 400,
  TOO_LONG: 400,
  CAPTCHA_FAILED: 400,
  CAPTCHA_UNAVAILABLE: 503,
  RATE_LIMITED: 429,
  BAD_REQUEST: 400,
  FAILED: 500
}

function defaultMessage({ code, field, max }: FormProblem): string {
  switch (code) {
    case 'REQUIRED': return `The field "${field}" is required.`
    case 'INVALID': return `The field "${field}" is not valid.`
    case 'TOO_LONG': return `The field "${field}" is longer than ${max} characters.`
    case 'CAPTCHA_FAILED': return 'The anti-robot check did not pass. Please try again.'
    case 'CAPTCHA_UNAVAILABLE': return 'The anti-robot check is not available. Please try again later.'
    case 'RATE_LIMITED': return 'Too many attempts. Please try again later.'
    case 'BAD_REQUEST': return 'The form could not be read.'
    case 'FAILED': return 'The form could not be sent. Please try again later.'
  }
}

// `captchaToken` is what Trokky's own sign-in takes; the others are what each widget adds to a form
const TOKEN_FIELDS = ['captchaToken', 'cf-turnstile-response', 'g-recaptcha-response']
// Not the visitor's fault: the provider did not answer, or the keys are wrong
const UNAVAILABLE = ['network-error', 'internal-error', 'captcha-not-configured', 'missing-input-secret', 'invalid-input-secret']

function captchaToken(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  for (const field of TOKEN_FIELDS) {
    const token = (body as Record<string, unknown>)[field]
    if (typeof token === 'string' && token !== '') return token.length <= 8192 ? token : null
  }
  return null
}

/**
 * `guard` goes in front of everything else on the path, the API's own body parser and the uploads
 * included: a flood is refused before it is read. `check` goes just before the handler, and
 * `onError` answers when one of them fails.
 */
export function protectForm(
  form: PublicForm,
  name: string,
  core: TrokkyCore
): { guard: (MiddlewareHandler | ErrorRequestHandler)[]; check: MiddlewareHandler; onError: ErrorRequestHandler } {
  const { captcha, limits } = resolveForm(form, `Form ${name}`)

  const refuse = (res: Response, problem: FormProblem, message?: string): void => {
    res.status(STATUS[problem.code]).json({
      success: false,
      error: message ?? form.message?.(problem) ?? defaultMessage(problem),
      code: problem.code,
      ...(problem.field === undefined ? {} : { field: problem.field })
    })
  }

  /** Take one use from each limit, or answer 429 and take none */
  const take = async (res: Response, uses: AttemptLimit[]): Promise<(() => Promise<void>) | null> => {
    try {
      return await core.reserveAttempt(`form:${name}`, uses)
    } catch (error) {
      if (!(error instanceof RateLimitError)) throw error
      res.set(retryAfterHeader(error))
      refuse(res, { code: 'RATE_LIMITED' })
      return null
    }
  }
  const use = (kind: string, who: string, { max, windowMs }: Required<FormLimit>): AttemptLimit =>
    ({ key: `${kind}:${who}`, windowMs, maxRequests: max })
  // Without an address, everybody shares one counter rather than having none
  const visitor = (req: Request): string => addressKey(req.ip) ?? 'unknown'

  const limitRequests: MiddlewareHandler = async (req, res, next) => {
    if (limits.request && !(await take(res, [use('request', visitor(req), limits.request)]))) return
    next()
  }

  const check: MiddlewareHandler = async (req, res, next) => {
    const token = captchaToken(req.body)
    let emails: string[] = []

    // The fields first: a token works once, and a typing error should not cost a new one
    if (form.fields) {
      const read = readForm(form.fields, req.body)
      if ('problem' in read) return refuse(res, read.problem)
      req.body = read.values
      emails = read.emails
    }

    if (captcha) {
      if (!token && core.isCaptchaConfigured()) return refuse(res, { code: 'CAPTCHA_FAILED' })
      const result = await core.verifyCaptcha(token ?? '')
      if (!result.success) {
        const unavailable = result.errorCodes?.some((code) => UNAVAILABLE.includes(code))
        return refuse(res, { code: unavailable ? 'CAPTCHA_UNAVAILABLE' : 'CAPTCHA_FAILED' })
      }
    }

    const refused = form.fields && (await checkForm(form.fields, req.body))
    if (refused) return refuse(res, refused.problem, refused.message)

    const uses: AttemptLimit[] = []
    const { visitor: perVisitor, email: perEmail } = limits
    if (perVisitor) uses.push(use('visitor', visitor(req), perVisitor))
    if (perEmail) uses.push(...emails.map((email) => use('email', email, perEmail)))
    const giveBack = await take(res, uses)
    if (!giveBack) return
    // When the failure is ours, the visitor may try again. Not for ever: the handler may have sent
    // an email before it failed, so each limit gives back as many uses as it allows, no more.
    res.once('close', () => {
      if (res.statusCode < 500) return
      core.reserveAttempt(`form-returned:${name}`, uses).then(giveBack).catch((error) => {
        if (!(error instanceof RateLimitError)) logger.error(`Form ${name}: a use could not be given back`, error)
      })
    })
    next()
  }

  /** A body that can't be read, or is too large, has a status of its own */
  const unreadable: ErrorRequestHandler = (error, _req, res, next) => {
    const status = Number(error?.status)
    if (res.headersSent || !(status >= 400 && status < 500)) return next(error)
    const problem: FormProblem = { code: 'BAD_REQUEST' }
    res.status(status).json({ success: false, error: form.message?.(problem) ?? defaultMessage(problem), code: problem.code })
  }

  const onError: ErrorRequestHandler = (error, _req, res, next) => {
    // Answered in part already, or an answer the site chose (http-errors sets `expose`): Express
    // deals with both. An SDK's error can have a 4xx too, about a key of ours for example.
    const status = error?.status ?? error?.statusCode
    if (res.headersSent || (error?.expose === true && status >= 400 && status < 500)) return next(error)
    // Uploads that multer refuses: too large, too many
    if (error?.name === 'MulterError') return refuse(res, { code: 'BAD_REQUEST' })
    logger.error(`Form ${name} failed`, error)
    refuse(res, { code: 'FAILED' })
  }

  const limit = form.maxBodySize ?? '1mb'
  return {
    guard: [limitRequests, bodyParser.json({ limit }), bodyParser.urlencoded({ limit, extended: true }), unreadable, onError],
    check,
    onError
  }
}
