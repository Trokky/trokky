/**
 * The part of a visitor's address to count by.
 *
 * One IPv6 customer holds at least a /64, so counting whole addresses would give them a new
 * counter for every try. An IPv4 address written as IPv6 counts as the IPv4 one it is.
 */
export function addressKey(ip: string | undefined): string | undefined {
  const address = ip?.trim().toLowerCase().split('%')[0]
  if (!address) return undefined
  // Some proxies add the port
  const withPort = /^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(address) ?? /^\[(.+)\](?::\d+)?$/.exec(address)
  if (withPort) return addressKey(withPort[1])
  const mapped = /^(?:0*:)*:?(?:0*:)*ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address)
  if (mapped) return mapped[1]
  if (!address.includes(':')) return address

  const [head, tail] = address.split('::')
  const groups = head ? head.split(':') : []
  if (tail !== undefined) {
    const after = tail ? tail.split(':') : []
    while (groups.length + after.length < 8) groups.push('0')
    groups.push(...after)
  }
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`
}
