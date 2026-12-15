import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  UsersRound,
  Repeat2,
  ChartNoAxesCombined,
  Network,
  Clock3,
} from 'lucide-react'
import { api } from './api'
import { identityQueryOptions } from './identityQueries'
import { IdentityLink } from './identities'
import {
  networks,
  type History,
  type Community,
  type Kind,
  type Pair,
  type Period,
} from './networks'
import Timing from './Timing'
import './investigations.css'

const stamp = (s: number) =>
  new Date(s * 1000).toLocaleString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
const clock = (s: number) => new Date(s * 1000).toISOString().slice(11, 19)
const number = (n: number) => n.toLocaleString('en-GB')
function sampleText(p: Period) {
  return stamp(p.start) + ' – ' + clock(p.end).slice(0, 5) + ' UTC'
}

// Spread connected accounts together. Bound layout work for very large
// components, always including the selected account and its closest links.
function position(group: Community, ids: string[]) {
  const points = ids.map((id, i) => {
    const angle = i * 2.39996,
      r = Math.sqrt(i / ids.length)
    return {
      id,
      x: 320 + Math.cos(angle) * 280 * r,
      y: 172 + Math.sin(angle) * 140 * r,
    }
  })
  const lookup = new Map(points.map((p) => [p.id, p]))
  const edges = group.pairs.flatMap((pair) => {
    const a = lookup.get(pair.a),
      b = lookup.get(pair.b)
    return a && b ? [{ a, b, pair }] : []
  })
  for (let iter = 0; iter < 88; iter++) {
    const cool = 1 - iter / 100
    for (const { a, b } of edges) {
      const x = a.x - b.x,
        y = a.y - b.y
      const w = 0.052 * cool * (1 - 58 / Math.max(1, Math.hypot(x, y)))
      a.x -= x * w
      a.y -= y * w
      b.x += x * w
      b.y += y * w
    }
    for (let i = 0; i < points.length; i++) {
      const a = points[i]
      for (let j = i + 1; j < points.length; j++) {
        const b = points[j],
          x = a.x - b.x,
          y = a.y - b.y,
          d = Math.max(1, Math.hypot(x, y))
        const force =
          (cool * (Math.min(2.5, 82 / d / d) + Math.max(0, 25 - d) * 0.32)) / d
        a.x += x * force
        a.y += y * force
        b.x -= x * force
        b.y -= y * force
      }
      a.x = Math.min(618, Math.max(22, a.x + (320 - a.x) * 0.005))
      a.y = Math.min(322, Math.max(22, a.y + (172 - a.y) * 0.011))
    }
  }

  for (const axis of ['x', 'y'] as const) {
    const values = points.map((p) => p[axis]),
      min = Math.min(...values),
      max = Math.max(...values)
    const center = axis === 'x' ? 320 : 172
    for (const p of points)
      p[axis] =
        center +
        ((p[axis] - (min + max) / 2) * (2 * center - 56)) /
          Math.max(40, max - min)
  }
  // Separate dense hubs after scaling so nearby nodes remain clickable.
  for (let pass = 0; pass < 20; pass++)
    for (let i = 0; i < points.length; i++) {
      const a = points[i]
      for (const b of points.slice(i + 1)) {
        const dx = a.x - b.x,
          dy = a.y - b.y,
          d = Math.hypot(dx, dy)
        if (d >= 20) continue
        const push = (20 - d) / 2 / (d || 1)
        a.x += (dx || 0.01) * push
        b.x -= (dx || 0.01) * push
        a.y += dy * push
        b.y -= dy * push
      }
      a.x = Math.min(620, Math.max(20, a.x))
      a.y = Math.min(324, Math.max(20, a.y))
    }
  return { points, edges }
}

function NetworkMap({
  group,
  selected,
  choose,
  period,
}: {
  group: Community
  selected: string
  choose: (id: string) => void
  period?: number
}) {
  const base = useMemo(
    () => [...new Set([...group.core.members, ...group.members])].slice(0, 140),
    [group],
  )
  const extra = base.includes(selected) ? '' : selected
  const { points, edges } = useMemo(() => {
    const ids = extra
      ? [
          ...new Set([
            extra,
            ...group.pairs.flatMap((p) =>
              p.a === extra ? [p.b] : p.b === extra ? [p.a] : [],
            ),
            ...base,
          ]),
        ].slice(0, 140)
      : base
    return position(group, ids)
  }, [base, group, extra])
  const active =
    period === undefined ? null : (group.active.get(period) ?? new Set())
  return (
    <div className="network-canvas">
      <svg
        role="group"
        aria-label="Interactive network of repeated actions"
        viewBox="0 0 640 344"
      >
        {edges.map(({ a, b, pair }) => {
          const visible =
            period === undefined || pair.events.some((e) => e.at === period)
          const core = group.core.links.has(pair.key),
            focus = a.id === selected || b.id === selected
          return (
            <line
              key={pair.key}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={core ? '#79e4bd' : focus ? '#fdca76' : '#809ba9'}
              strokeWidth={core || focus ? 2 : 1.2}
              opacity={visible ? (core || focus ? 0.92 : 0.42) : 0.055}
            />
          )
        })}
        {points.map(({ id, x, y }) => {
          const core = group.core.members.includes(id),
            focus = selected === id
          const label = 'Account ' + (group.members.indexOf(id) + 1)
          return (
            <g
              key={id}
              role="button"
              aria-pressed={focus}
              tabIndex={0}
              aria-label={label}
              onClick={() => choose(id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  choose(id)
                }
              }}
              transform={'translate(' + x + ' ' + y + ')'}
              opacity={!active || active.has(id) || focus ? 1 : 0.18}
            >
              <title>{label}</title>
              <circle r={9} fill="transparent" />
              {focus && (
                <circle
                  r={12}
                  stroke="#ffc97c"
                  fill="#302820"
                  strokeWidth={1.8}
                />
              )}
              <circle
                r={focus ? 6 : core ? 7 : 4.6}
                fill={focus ? '#ffc97c' : core ? '#8ae4be' : '#8aa3b4'}
                stroke="#101a1f"
                strokeWidth="1.5"
              />
            </g>
          )
        })}
      </svg>
      <div className="key">
        <span>Returning core</span>
        <span>Other accounts</span>
        <span>Selected</span>
      </div>
      {points.length < group.members.length && (
        <small>
          Showing {points.length} of {group.members.length} nodes. Choose any
          account below to bring it into view.
        </small>
      )}
    </div>
  )
}

function Evidence({
  pair,
  selected,
  period,
  choose,
}: {
  pair: Pair
  selected: string
  period?: number
  choose: (id: string) => void
}) {
  const peer = selected === pair.a ? pair.b : pair.a
  const events = pair.events
    .filter((e) => period === undefined || period === e.at)
    .sort((a, b) => b.last - a.last)
  if (!events.length) return null
  return (
    <div className="evidence">
      <div className="peer">
        <IdentityLink did={peer} />
        <button onClick={() => choose(peer)}>
          Trace links <ArrowRight size={13} />
        </button>
      </div>
      {events.map((e) => {
        const [, , author, , post] = e.example.split('/')
        return (
          <div className="proof" key={e.at + e.kind}>
            <span>
              {stamp(e.first)} – {clock(e.last)} UTC
            </span>
            <p>
              Both {e.kind === 'follow' ? 'followed' : 'reposted'} the same{' '}
              <strong>
                {e.count} {e.kind === 'follow' ? 'accounts' : 'posts'}
              </strong>{' '}
              within two minutes of each other per target.
            </p>
            <div className="example">
              Example {post ? 'post by' : 'profile'}{' '}
              <IdentityLink did={author || e.example} post={post} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Member({
  did,
  index,
  selected,
  choose,
}: {
  did: string
  index: number
  selected: boolean
  choose: () => void
}) {
  const { data } = useQuery(identityQueryOptions(did))
  return (
    <button title={did} aria-pressed={selected} onClick={choose}>
      #{index + 1} {data?.handle ? '@' + data.handle : did.slice(-8)}
    </button>
  )
}

function Detail({ group, history }: { group: Community; history: History }) {
  const { members, pairs, core } = group
  const [selected, choose] = useState(core.members[0] ?? members[0])
  const [period, setPeriod] = useState<number>()
  const [limit, setLimit] = useState(5)
  const focus = (id: string) => {
    choose(id)
    setLimit(5)
  }
  const matches = pairs
    .filter(
      (p) =>
        (p.a === selected || p.b === selected) &&
        (period === undefined || p.events.some((e) => e.at === period)),
    )
    .sort(
      (a, b) => Number(core.links.has(b.key)) - Number(core.links.has(a.key)),
    )
  const selectedWindow = history.windows.find((w) => w.start === period)
  const first = core.periods[0],
    last = core.periods.at(-1)
  const returning = core.members.length > 0
  const appearances = history.windows.filter((w) =>
    group.active.get(w.start)?.has(selected),
  )
  return (
    <article className="detail panel">
      <div className="intro">
        <div className="eyebrow">
          {returning ? 'Repeated connections' : 'Connected activity'} ·{' '}
          {members.length} accounts
        </div>
        <h2>
          {returning
            ? core.members.length +
              ' accounts returned together in ' +
              core.periods.length +
              ' windows'
            : members.length + ' accounts linked by repeated actions'}
        </h2>
        <p>
          {returning
            ? 'The same ' +
              core.links.size +
              ' links connected this group in windows starting ' +
              stamp(first) +
              ' and ' +
              stamp(last!) +
              ' UTC.'
            : 'No connected set of three accounts repeated the same links across separate windows.'}{' '}
          The wider network has {pairs.length} links. Some accounts are
          connected only through others.
        </p>
      </div>
      <div className="strip-block">
        <div className="flex justify-between gap-3">
          <strong>Six-hour windows</strong>
          <button className="subtle" onClick={() => setPeriod(undefined)}>
            Show all
          </button>
        </div>
        <div className="periods">
          {history.windows.map((w) => {
            const n = group.active.get(w.start)?.size ?? 0,
              recurring = core.periods.includes(w.start)
            const hint =
              sampleText(w) +
              ' · ' +
              (!w.minutes
                ? 'No data'
                : n + ' accounts' + (recurring ? ' · returning core' : ''))
            return (
              <button
                key={w.start}
                title={hint}
                aria-label={hint}
                aria-pressed={period === w.start}
                onClick={() => {
                  setPeriod(w.start)
                  const visible = group.active.get(w.start)
                  if (visible && !visible.has(selected)) focus([...visible][0])
                }}
                className={
                  !w.minutes ? 'gap' : recurring ? 'repeat' : n ? 'seen' : ''
                }
              />
            )
          })}
        </div>
        <div className="window-description">
          {selectedWindow
            ? sampleText(selectedWindow) +
              ' · ' +
              (selectedWindow.minutes
                ? (group.active.get(selectedWindow.start)?.size ?? 0) +
                  ' active accounts · ' +
                  selectedWindow.minutes +
                  ' min with follow data'
                : 'No follow data')
            : stamp(history.windows[0].start) +
              ' – ' +
              stamp(history.windows.at(-1)!.end) +
              ' UTC'}
        </div>
        <div className="window-key">
          Green = core returned · Blue = other links · Stripes = no data
        </div>
      </div>
      <NetworkMap
        group={group}
        selected={selected}
        choose={focus}
        period={period}
      />
      <section className="member-card">
        {returning && (
          <>
            <h3>Returning accounts</h3>
            <div className="core-picks">
              {core.members.slice(0, 12).map((id) => (
                <Member
                  key={id}
                  did={id}
                  index={members.indexOf(id)}
                  selected={selected === id}
                  choose={() => focus(id)}
                />
              ))}
              {core.members.length > 12 && (
                <small>
                  All {core.members.length} core accounts are marked in the
                  selector below.
                </small>
              )}
            </div>
          </>
        )}
        <div className="pick">
          <label>
            Inspect an account
            <select value={selected} onChange={(e) => focus(e.target.value)}>
              {members.map((m, i) => (
                <option key={m} value={m}>
                  #{i + 1} {core.members.includes(m) ? '· core ' : ''}·{' '}
                  {m.slice(-8)}
                </option>
              ))}
            </select>
          </label>
          <div>
            <IdentityLink did={selected} />
            <small>
              First linked in the window starting {stamp(appearances[0].start)}{' '}
              UTC · Active in {appearances.length}{' '}
              {appearances.length === 1 ? 'window' : 'windows'}
            </small>
            <small>
              {matches.length} direct links{' '}
              {period === undefined ? 'in this sample' : 'in this window'}
            </small>
          </div>
        </div>
        {matches.slice(0, limit).map((p) => (
          <Evidence
            key={p.key}
            pair={p}
            selected={selected}
            choose={focus}
            period={period}
          />
        ))}
        {matches.length > limit && (
          <button className="more" onClick={() => setLimit(limit + 10)}>
            Show more links
          </button>
        )}
      </section>
    </article>
  )
}

export default function InvestigationPage() {
  const [kind, setKind] = useState<Kind | 'all'>('all')
  const [sort, setSort] = useState<'returning' | 'largest' | 'timing'>(
    'returning',
  )
  const [choice, choose] = useState('')
  const { data, isError, refetch } = useQuery({
    queryKey: ['networks'],
    queryFn: () => api<History>('/api/networks'),
    refetchInterval: (q) =>
      (q.state.data?.windows.length ?? 0) < 28 ? 15000 : 300000,
    retry: 1,
  })
  const groups = useMemo(() => (data ? networks(data, kind) : []), [data, kind])
  const returning = groups.filter((g) => g.core.members.length)
  const ranked =
    sort === 'largest'
      ? [...groups].sort((a, b) => b.members.length - a.members.length)
      : returning
  const current = ranked.find((g) => g.id === choice) ?? ranked[0]
  const coverage = data?.windows.filter((w) => w.minutes > 0).length ?? 0
  return (
    <section className="signals">
      <div className="heading">
        <div>
          <p className="eyebrow">Network activity</p>
          <h1>Who keeps acting together?</h1>
        </div>
        <div className="clock">
          <Clock3 size={15} />
          {coverage} of {data?.capacity ?? 28} windows with data <br />
          {data?.windows.length
            ? 'Through ' + stamp(data.windows.at(-1)!.end) + ' UTC'
            : 'Indexing archive'}
        </div>
      </div>
      <div className="options">
        <nav aria-label="Activity view">
          {(
            [
              ['returning', 'Returning groups', Repeat2],
              ['largest', 'Largest networks', UsersRound],
              ['timing', 'Regular timing', ChartNoAxesCombined],
            ] as const
          ).map(([id, name, Icon]) => (
            <button
              key={id}
              aria-pressed={sort === id}
              onClick={() => {
                choose('')
                setSort(id)
              }}
            >
              <Icon size={16} />
              {name}
            </button>
          ))}
        </nav>
        {sort !== 'timing' && (
          <select
            aria-label="Activity type"
            value={kind}
            onChange={(e) => {
              choose('')
              setKind(e.target.value as Kind)
            }}
          >
            <option value="all">All actions</option>
            <option value="repost">Reposts</option>
            <option value="follow">Follows</option>
          </select>
        )}
      </div>
      {sort === 'timing' ? (
        <Timing />
      ) : !data || !data.windows.length ? (
        <p role="status" className="panel p-6">
          {isError
            ? 'Archive samples unavailable.'
            : 'Building network samples…'}{' '}
          <button className="text-mint" onClick={() => refetch()}>
            Refresh
          </button>
        </p>
      ) : (
        <>
          {isError && (
            <p role="alert">
              Refresh failed. Showing the last available sample.
            </p>
          )}
          <div className="reading">
            <Network size={17} />
            <span>
              Each link means two accounts acted on at least three of the same
              targets. A shared interest or a scheduled feed can explain this
              pattern.
            </span>
          </div>
          {current ? (
            <div className="workspace">
              <aside className="panel">
                <div className="list-head">
                  {number(ranked.length)}{' '}
                  {sort === 'largest' ? 'networks' : 'returning groups'}
                </div>
                <div className="groups">
                  {ranked.map((g, i) => (
                    <button
                      key={g.id}
                      aria-pressed={current.id === g.id}
                      onClick={() => choose(g.id)}
                    >
                      <span className="rank">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span>
                        <strong>{g.members.length} accounts</strong>{' '}
                        <small>
                          {g.core.members.length
                            ? g.core.members.length +
                              ' returning · ' +
                              g.core.periods.length +
                              ' windows'
                            : g.pairs.length + ' links · no returning core'}
                        </small>
                        <span className="mini" aria-hidden="true">
                          {data.windows
                            .filter((w) => w.minutes)
                            .map((w) => (
                              <i
                                key={w.start}
                                className={
                                  g.core.periods.includes(w.start)
                                    ? 'repeat'
                                    : g.active.has(w.start)
                                      ? 'seen'
                                      : ''
                                }
                              />
                            ))}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </aside>
              <Detail
                group={current}
                history={data}
                key={
                  kind +
                  current.id +
                  data.windows.at(-1)!.start +
                  current.members.join(',')
                }
              />
            </div>
          ) : (
            <div className="panel p-6">
              No matching networks in the observed windows.{' '}
              {sort === 'returning' && (
                <button
                  className="text-mint"
                  onClick={() => setSort('largest')}
                >
                  See all networks →
                </button>
              )}
            </div>
          )}
          <details className="method">
            <summary>How links and returning groups are identified</summary>
            <p>
              Each six-hour UTC window samples up to 3,000 active accounts per
              action type, using their first 256 follows or reposts. A pair must
              act within two minutes on each of at least three distinct targets
              of one type. The matches must span at least 30 seconds. We skip
              targets seen across more than 32 sampled accounts and keep at most
              1,000 links per type per window.
            </p>
            <p>
              A network connects pairs across the observed windows. A returning
              core is the largest connected subset of at least three accounts
              whose same links recur in at least two windows. All actions can
              combine follow and repost links. Windows with no recorded follow
              traffic are skipped. Recorded minutes can still have gaps. This
              does not establish automation, shared control or intent.
            </p>
          </details>
        </>
      )}
    </section>
  )
}
