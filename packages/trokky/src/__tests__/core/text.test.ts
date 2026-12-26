import { describe, expect, it } from 'vitest'
import { cleanLine, cleanText, escapeHtml, isEmailAddress, plainName } from '../../core/index.js'

describe('text typed by a visitor', () => {
  it('is one line for a subject', () => {
    expect(cleanLine('  Hi\r\nBcc: x@example.com\u2028\u200B end\u0000 ')).toBe('Hi Bcc: x@example.com end')
  })

  it('keeps its lines, tabs and accents in a message', () => {
    expect(cleanText('\r\nZoé\r\n\tline\rend\u0007\u202E')).toBe('Zoé\n\tline\nend')
  })

  it('keeps the joiners that some languages and emoji need, between two characters only', () => {
    const persian = 'می\u200Cخواهم'
    expect([cleanLine(persian), plainName(persian), cleanText('👨\u200D👩\u200D👧')]).toEqual([persian, persian, '👨\u200D👩\u200D👧'])
    for (const empty of ['\u200D', '\u200C\u200D\u200C', ' \u200D \u200C ']) expect([cleanLine(empty), plainName(empty)]).toEqual(['', ''])
    expect(plainName('1\u200D2')).toBe('')
  })

  it('cannot carry a link or a number in a name', () => {
    expect(plainName("Jean-Pierre O’Neil")).toBe("Jean-Pierre O’Neil")
    expect(plainName('Call +33 1 23 www.evil.example/now')).toBe('Call www evil example now')
    expect(plainName('123')).toBe('')
  })

  it('is escaped in HTML', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#039;y&#039;&gt;&amp;&lt;/a&gt;')
  })

  it('is an email address only when it is a single one', () => {
    for (const good of ['a@example.com', 'first.last+tag@mail.example.co', 'é@exämple.com']) expect(isEmailAddress(good), good).toBe(true)
    for (const bad of ['', 'a', 'a@b', 'a@example.', 'a@.com', 'a@example..com', 'a@b.co,c@d.co', 'a@b.co\n', '<a@b.co>', 'a b@c.co', 'a@@b.co', `${'a'.repeat(250)}@b.co`]) {
      expect(isEmailAddress(bad), JSON.stringify(bad)).toBe(false)
    }
    const start = Date.now()
    isEmailAddress(`a@${'a.'.repeat(120)}@`)
    expect(Date.now() - start).toBeLessThan(50)
  })
})
