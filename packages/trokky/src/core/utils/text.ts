/** Cleaning what a visitor typed, before it is saved or put in an email. */

// Format characters (zero-width space, soft hyphen, text direction) and code units that are no
// character. Not the two joiners: Persian and Indian languages, and some emoji, need them.
const INVISIBLE = /(?![\u200C\u200D])[\p{Cf}\p{Cs}\uFFFE\uFFFF]/gu

/** A joiner only means something between two characters */
function removeInvisible(value: string): string {
  return value
    .replace(INVISIBLE, '')
    .replace(/[\u200C\u200D]{2,}/g, '\u200D')
    .replace(/(?<!\S)[\u200C\u200D]|[\u200C\u200D](?!\S)/g, '')
}

/**
 * One line of text: line breaks, control characters and repeated spaces become one space, and
 * invisible characters are removed. Safe as the subject of an email.
 */
export function cleanLine(value: string): string {
  return removeInvisible(value).replace(/[\s\p{Cc}]+/gu, ' ').trim()
}

/** The same for text on several lines: line breaks, tabs and spaces are kept. */
export function cleanText(value: string): string {
  return removeInvisible(value).replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]+/gu, ' ').trim()
}

/**
 * A name made of letters only. Anyone can type somebody else's address in a form: a name with a
 * link or a phone number in it would then reach that person in an email from the site.
 */
export function plainName(value: string): string {
  return cleanLine(cleanLine(value).replace(/[^\p{L}\p{M}'’\u200C\u200D-]+/gu, ' '))
}

/** Whether this is one email address, and nothing a mail program could read as two */
export function isEmailAddress(value: string): boolean {
  return value.length <= 254 && /^[^\s\p{C}@<>()",;:\\[\]]+@[^\s\p{C}@<>()",;:\\[\].]+(\.[^\s\p{C}@<>()",;:\\[\].]+)+$/u.test(value)
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }

/** Text as it must be written inside HTML, in an element or a quoted attribute */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char])
}
