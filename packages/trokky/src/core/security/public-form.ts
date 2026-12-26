/**
 * What a public form accepts: which fields, how long, and how often. Reading the request and
 * answering it belong to the HTTP integration.
 */

import { cleanLine, cleanText, isEmailAddress, plainName } from '../utils/text.js'

interface TextField {
  /**
   * - `line`: one line of text (default)
   * - `text`: several lines
   * - `name`: a person's name, letters only, so that it can't carry a link into an email
   * - `email`: one email address, counted by `limits.email`
   */
  type?: 'line' | 'text' | 'name' | 'email'
  required?: boolean
  /** Longest accepted value, in characters. Default 200 for a line, 100 for a name, 5000 for text */
  max?: number
  /**
   * A check of your own on the cleaned value: return the message to show when it is refused. It
   * runs after the CAPTCHA, so it may read the database.
   */
  check?: (value: string) => CheckResult | Promise<CheckResult>
}

interface CheckboxField {
  type: 'boolean'
  /** It must be ticked */
  required?: boolean
  max?: undefined
  check?: (value: boolean) => CheckResult | Promise<CheckResult>
}

type CheckResult = string | undefined | void

export type FormField = TextField | CheckboxField

type FormValues = Record<string, string | boolean | undefined>

export interface FormLimit {
  max: number
  /** Default one hour */
  windowMs?: number
}

export interface PublicForm {
  /**
   * The fields the form has. `req.body` then holds these only, checked and cleaned. Without it
   * the body reaches your handler as it was sent, and nothing is counted per email address.
   */
  fields?: Record<string, FormField>
  /**
   * Refuse a request whose CAPTCHA token is missing, wrong or already used (default true). It is
   * read from `captchaToken`, or from the field the provider's own widget fills. The keys are the
   * ones in `captcha`; in production a form without them refuses everything.
   */
  captcha?: boolean
  /** Largest body when it is JSON or URL-encoded, for example '100kb'. Default '1mb' */
  maxBodySize?: string
  /** How often, per form. `false` turns one off */
  limits?: {
    /** Everything one visitor sends, before it is read. Default 300 an hour */
    request?: FormLimit | false
    /** What one visitor sends that passed every check. Default 30 an hour */
    visitor?: FormLimit | false
    /** The same, for each email address typed in the form. Default 5 an hour */
    email?: FormLimit | false
  }
  /** Your own words for a refusal, in the visitor's language. Return undefined for the default */
  message?: (problem: FormProblem) => string | undefined
}

export interface FormProblem {
  code: 'REQUIRED' | 'INVALID' | 'TOO_LONG' | 'CAPTCHA_FAILED' | 'CAPTCHA_UNAVAILABLE' | 'RATE_LIMITED' | 'BAD_REQUEST' | 'FAILED'
  /** The field refused, for the first three */
  field?: string
  /** Its longest accepted length, for `TOO_LONG` */
  max?: number
}

export const DEFAULT_FORM_LIMITS = { request: 300, visitor: 30, email: 5 } as const

const HOUR_MS = 60 * 60 * 1000
const MAX_LENGTH = { line: 200, text: 5000, name: 100, email: 254, boolean: 0 } as const

/** A form with its defaults, or an error that names what is wrong: called when the server starts */
export function resolveForm(form: PublicForm, name: string): {
  captcha: boolean
  limits: Record<'request' | 'visitor' | 'email', Required<FormLimit> | null>
} {
  const fields = Object.entries(form.fields ?? {})
  for (const [field, { type = 'line', max }] of fields) {
    if (field === '__proto__') throw new Error(`${name}: a field can't be named '__proto__'`)
    if (!Object.hasOwn(MAX_LENGTH, type)) throw new Error(`${name}: field '${field}' has an unknown type '${type}'`)
    if (max !== undefined && !(max >= 1)) throw new Error(`${name}: 'max' of field '${field}' must be 1 or more`)
  }
  if (form.limits?.email && !fields.some(([, { type }]) => type === 'email')) {
    throw new Error(`${name}: limits.email needs a field of type 'email'`)
  }

  const limit = (kind: 'request' | 'visitor' | 'email'): Required<FormLimit> | null => {
    const value = form.limits?.[kind]
    if (value === false) return null
    const { max, windowMs = HOUR_MS } = value ?? { max: DEFAULT_FORM_LIMITS[kind] }
    // NaN, from an empty environment variable, would mean no limit at all
    if (!(max >= 1) || !(windowMs >= 1)) throw new Error(`${name}: limits.${kind} needs a 'max' and a 'windowMs' of 1 or more`)
    return { max, windowMs }
  }
  return {
    captcha: form.captcha !== false,
    limits: { request: limit('request'), visitor: limit('visitor'), email: limit('email') }
  }
}

/** The fields of a form, cleaned and of the right type and length, or the first problem found */
export function readForm(
  fields: Record<string, FormField>,
  body: unknown
): { values: FormValues; emails: string[] } | { problem: FormProblem } {
  const sent = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const values: FormValues = {}
  const emails: string[] = []

  for (const [field, { type = 'line', required, max = MAX_LENGTH[type] }] of Object.entries(fields)) {
    const value = (Object.hasOwn(sent, field) ? sent[field] : undefined) ?? undefined

    if (type === 'boolean') {
      const ticked = value === true || value === 'true' || value === 'on' || value === '1'
      if (!ticked && value !== undefined && value !== false && value !== 'false' && value !== '' && value !== '0') {
        return { problem: { code: 'INVALID', field } }
      }
      if (required && !ticked) return { problem: { code: 'REQUIRED', field } }
      values[field] = ticked
      continue
    }

    if (value !== undefined && typeof value !== 'string') return { problem: { code: 'INVALID', field } }
    const text = value === undefined ? '' : type === 'text' ? cleanText(value) : cleanLine(value)
    if (text.length > max) return { problem: { code: 'TOO_LONG', field, max } }
    if (type === 'email' && text && !isEmailAddress(text)) return { problem: { code: 'INVALID', field } }
    const kept = type === 'name' ? plainName(text) : text
    // A name of digits and signs only is not missing, it is refused
    if (text && !kept) return { problem: { code: 'INVALID', field } }
    if (required && !kept) return { problem: { code: 'REQUIRED', field } }
    if (type === 'email' && kept) emails.push(kept.toLowerCase())
    values[field] = kept || undefined
  }

  return { values, emails: [...new Set(emails)] }
}

/** The first field that a check of the site refuses, with the message to show */
export async function checkForm(
  fields: Record<string, FormField>,
  values: FormValues
): Promise<{ problem: FormProblem; message: string } | null> {
  for (const [field, { check }] of Object.entries(fields)) {
    const value = values[field]
    if (!check || value === undefined) continue
    const message = await (check as (value: string | boolean) => CheckResult | Promise<CheckResult>)(value)
    if (message) return { problem: { code: 'INVALID', field }, message }
  }
  return null
}
