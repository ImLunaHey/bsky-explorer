export type Kind = 'follow' | 'repost'
export type Edge = {
  a: string
  b: string
  kind: Kind
  count: number
  first: number
  last: number
  example: string
}
export type Period = {
  start: number
  end: number
  minutes: number
  edges: Edge[]
}
export type History = { capacity: number; windows: Period[] }
export type Pair = {
  a: string
  b: string
  key: string
  events: (Edge & { at: number })[]
  count: number
}
export type Core = { members: string[]; periods: number[]; links: Set<string> }
export type Community = {
  members: string[]
  pairs: Pair[]
  core: Core
  active: Map<number, Set<string>>
  last: number
  first: number
  id: string
}

function components(edges: Pair[]) {
  const parent = new Map<string, string>()
  function find(id: string): string {
    let root = id
    while (parent.has(root) && parent.get(root) !== root)
      root = parent.get(root)!
    parent.set(id, root)
    return root
  }
  for (const { a, b } of edges) {
    const x = find(a),
      y = find(b)
    if (x !== y) parent.set(x, y)
  }
  const groups = new Map<string, Pair[]>()
  for (const edge of edges) {
    const k = find(edge.a)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(edge)
  }
  return [...groups.values()].filter((g) => g.length > 1)
}

function rankedMembers(edges: Pair[]) {
  const degree = new Map<string, number>()
  for (const { a, b } of edges)
    for (const id of [a, b]) degree.set(id, (degree.get(id) ?? 0) + 1)
  return [...degree.keys()].sort(
    (a, b) => degree.get(b)! - degree.get(a)! || a.localeCompare(b),
  )
}

// Find a connected set of identical pair links in at least two distinct
// six-hour windows. One shared member or even one shared pair is insufficient.
function recurring(pairs: Pair[]): Core {
  const intersections = new Map<string, Pair[]>()
  const appearances = new Map<string, Set<number>>()
  for (const pair of pairs) {
    const windows = [...new Set(pair.events.map((e) => e.at))]
    appearances.set(pair.key, new Set(windows))
    windows.forEach((t, i) => {
      for (const other of windows.slice(i + 1)) {
        const key = t + '-' + other
        if (!intersections.has(key)) intersections.set(key, [])
        intersections.get(key)!.push(pair)
      }
    })
  }
  let best: Core = { members: [], periods: [], links: new Set() }
  for (const common of intersections.values())
    for (const g of components(common)) {
      const members = rankedMembers(g)
      if (members.length < best.members.length) continue
      const periods = [...appearances.get(g[0].key)!].filter((t) =>
        g.every((p) => appearances.get(p.key)!.has(t)),
      )
      if (
        members.length > best.members.length ||
        periods.length > best.periods.length
      )
        best = { members, periods, links: new Set(g.map((p) => p.key)) }
    }
  return best
}

export function networks(
  history: History,
  kind: Kind | 'all' = 'all',
): Community[] {
  const byPair = new Map<string, Pair>()
  for (const w of history.windows)
    for (const e of w.edges) {
      if (kind !== 'all' && e.kind !== kind) continue
      const [a, b] = [e.a, e.b].sort()
      if (a === b) continue
      const key = a + ' ' + b
      let pair = byPair.get(key)
      if (!pair) {
        pair = { a, b, key, count: 0, events: [] }
        byPair.set(key, pair)
      }
      pair.events.push({ ...e, at: w.start })
      pair.count += e.count
    }
  return components([...byPair.values()])
    .map((pairs) => {
      pairs.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
      const members = rankedMembers(pairs)
      let first = Infinity,
        last = 0
      const active = new Map<number, Set<string>>()
      for (const pair of pairs)
        for (const e of pair.events) {
          if (!active.has(e.at)) active.set(e.at, new Set())
          active.get(e.at)!.add(pair.a).add(pair.b)
          first = Math.min(first, e.first)
          last = Math.max(last, e.last)
        }
      return {
        members,
        pairs,
        first,
        last,
        core: recurring(pairs),
        active,
        id: pairs[0].key,
      }
    })
    .sort(
      (a, b) =>
        b.core.members.length - a.core.members.length ||
        b.members.length - a.members.length ||
        b.last - a.last,
    )
}
