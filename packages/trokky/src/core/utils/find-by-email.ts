/** A to Z only, like lower() in SQLite and in Postgres' "C" collation: every storage must agree */
const fold = (email: string): string => email.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

/**
 * The account with this email address, whatever its capitals: people don't type them as they were
 * stored. Accounts that differ only by them could exist before 3.6.9: each is found by its exact
 * address, and any other spelling finds the oldest.
 */
export function findByEmail<T extends { id: string; email: string }>(
  users: T[],
  email: string,
  createdAt: (user: T) => string
): T | null {
  // Unreadable dates come last
  const born = (user: T): number => {
    const time = Date.parse(createdAt(user))
    return Number.isNaN(time) ? Number.MAX_VALUE : time
  }
  const matches = users
    .filter((user) => typeof user.email === 'string' && fold(user.email) === fold(email))
    .sort((a, b) => born(a) - born(b) || (a.id < b.id ? -1 : 1))
  return matches.find((user) => user.email === email) ?? matches[0] ?? null
}
