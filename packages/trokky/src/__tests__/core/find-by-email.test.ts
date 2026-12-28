import { describe, expect, it } from 'vitest'
import { findByEmail } from '../../core/utils/find-by-email.js'

const user = (id: string, email: string, createdAt: string): { id: string; email: string; createdAt: string } => ({ id, email, createdAt })
const find = (users: ReturnType<typeof user>[], email: string): string | undefined =>
  findByEmail(users, email, (found) => found.createdAt)?.id

describe('findByEmail', () => {
  it('should find the exact address first, then the oldest account, in any order and time zone', () => {
    const older = user('b', 'A@example.com', '2026-01-01T00:30:00+01:00')
    const newer = user('a', 'a@example.com', '2026-01-01T00:00:00Z')
    for (const users of [[older, newer], [newer, older]]) {
      expect(find(users, 'a@example.com')).toBe('a')
      expect(find(users, 'A@example.com')).toBe('b')
      expect(find(users, 'a@EXAMPLE.com')).toBe('b')
    }
  })

  it('should answer the same whatever the order when the dates are equal or unreadable', () => {
    for (const date of ['2026-01-01T00:00:00Z', '']) {
      const twins = [user('a', 'A@example.com', date), user('b', 'a@example.com', date)]
      expect(find(twins, 'a@EXAMPLE.com')).toBe('a')
      expect(find([...twins].reverse(), 'a@EXAMPLE.com')).toBe('a')
    }
    const [x, y, z] = [user('a', 'A@x.com', '2026-02-01T00:00:00Z'), user('b', 'a@X.com', ''), user('c', 'a@x.Com', '2026-01-01T00:00:00Z')]
    for (const users of [[x, y, z], [x, z, y], [y, x, z], [y, z, x], [z, x, y], [z, y, x]]) expect(find(users, 'a@x.com')).toBe('c')
    expect(find([], 'a@example.com')).toBeUndefined()
  })
})
