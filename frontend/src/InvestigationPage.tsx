import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  Clock3,
  Network,
  RefreshCw,
  ScanSearch,
} from 'lucide-react'
import { api } from './api'
import { IdentityLink } from './identities'
import './investigations.css'

type Mode = 'investigations' | 'networks' | 'automation'
type Kind = 'follow' | 'repost'
type Group = {
  kind: Kind
  members: string[]
  targets: string[]
  times: number[][]
  median_spread_ms: number
}
type Cadence = {
  kind: Kind
  actor: string
  times: number[]
  median_ms: number
  regular_percent: number
  distinct: number
}
type Report = {
  start: number
  end: number
  generated_at: number
  samples: number
  groups: Group[]
  regular: Cadence[]
  stale?: boolean
}
const colors = [
  '#90d7bd',
  '#ecb965',
  '#b9a0f1',
  '#77b8ef',
  '#ec9593',
  '#c6d981',
  '#f396ca',
  '#76d5dc',
]
const time = (ms: number) => new Date(ms).toISOString().slice(11, 19)
const date = (s: number) =>
  new Date(s * 1000).toLocaleString('en-GB', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const letter = (i: number) => String.fromCharCode(65 + i)
const seconds = (ms: number) =>
  ms < 60000 ? (ms / 1000).toFixed(1) + 's' : (ms / 60000).toFixed(1) + 'm'
const action = (kind: Kind) => (kind === 'follow' ? 'follows' : 'reposts')
const title = {
  investigations: 'Investigations',
  networks: 'Networks',
  automation: 'Automation',
}
const description = {
  investigations:
    'Groups repeatedly acting on the same targets within two minutes of one another.',
  networks:
    'Explore the accounts behind each group and the targets they have in common.',
  automation: 'Accounts that follow or repost at unusually regular intervals.',
}
// A single bulk action can create dozens of matching records.
function bulk(group: Group) {
  return group.members.some((_, i) => {
    const ts = group.times.map((row) => row[i])
    return Math.max(...ts) - Math.min(...ts) < 5000
  })
}
function Target({ value }: { value: string }) {
  return value.startsWith('at://') ? (
    <Link
      className="inline-flex items-center gap-1 text-cyan"
      to="/records/$uri"
      params={{ uri: value }}
    >
      View post <ArrowUpRight size={14} />
    </Link>
  ) : (
    <IdentityLink did={value} compact />
  )
}
function Timeline({
  group,
  index,
  select,
}: {
  group: Group
  index: number
  select: (n: number) => void
}) {
  const start = Math.min(...group.times.flat()),
    end = Math.max(...group.times.flat())
  const x = (t: number) => 12 + (696 * (t - start)) / Math.max(1, end - start)
  const y = (i: number) => 24 + i * 42
  const height = group.members.length * 42
  return (
    <div className="signal-viz">
      <div className="flex gap-2">
        <div aria-hidden="true">
          {group.members.map((id, i) => (
            <div
              key={id}
              style={{ color: colors[i], height: 42, lineHeight: '48px' }}
            >
              {letter(i)}
            </div>
          ))}
        </div>
        <svg
          role="img"
          aria-label="Each row shows the times one account acted on shared targets"
          width="100%"
          height={height}
          viewBox={'0 0 720 ' + height}
          preserveAspectRatio="none"
        >
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <path
              key={i}
              d={'M' + (12 + i * 116) + ' 0v' + height}
              stroke="#262d2c"
              strokeDasharray="3 4"
            />
          ))}
          {group.members.map((id, i) => (
            <g key={id}>
              <path d={'M0 ' + y(i) + 'h720'} stroke="#333" />
              {group.times.map((row, j) => (
                <rect
                  key={j}
                  x={x(row[i]) - 1.6}
                  y={y(i) - 10}
                  width={3.2}
                  height={20}
                  opacity={j === index ? 1 : 0.62}
                  fill={colors[i]}
                />
              ))}
            </g>
          ))}
          <polyline
            points={group.times[index]
              .map((t, i) => x(t) + ',' + y(i))
              .join(' ')}
            fill="none"
            stroke="white"
            strokeWidth={1.5}
          />
          {group.times[index].map((t, i) => (
            <circle
              key={i}
              cx={x(t)}
              cy={y(i)}
              r={6}
              stroke="white"
              strokeWidth={2}
              fill={colors[i]}
            />
          ))}
        </svg>
      </div>
      <div className="flex justify-between text-xs text-dim">
        <span>{time(start)}</span>
        <span>UTC</span>
        <span>{time(end)}</span>
      </div>
      <input
        type="range"
        min={0}
        max={group.targets.length - 1}
        value={index}
        aria-label="Highlight shared target"
        onChange={(e) => select(+e.target.value)}
        className="mt-4 w-full"
      />
    </div>
  )
}
function Connections({
  group,
  index,
  select,
}: {
  group: Group
  index: number
  select: (n: number) => void
}) {
  const [focus, setFocus] = useState<number | null>(null)
  const start = Math.floor(index / 8) * 8
  const nodes = group.targets.slice(start, start + 8)
  const pos = (i: number, count: number) => 30 + ((i + 0.5) * 240) / count
  return (
    <div className="signal-viz">
      <div className="flex justify-between text-xs text-dim">
        <span>Accounts · select to isolate</span>
        <span>Shared targets</span>
      </div>
      <div className="relative h-[300px]">
        <svg
          className="absolute inset-0"
          width="100%"
          height="300"
          viewBox="0 0 600 300"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {group.members.map((id, i) =>
            nodes.map((t, j) => {
              const active = focus === null || focus === i,
                selected = start + j === index
              return (
                <path
                  key={id + t}
                  d={
                    'M42 ' +
                    pos(i, group.members.length) +
                    ' C260 ' +
                    pos(i, group.members.length) +
                    ' 340 ' +
                    pos(j, nodes.length) +
                    ' 558 ' +
                    pos(j, nodes.length)
                  }
                  fill="none"
                  stroke={colors[i]}
                  strokeOpacity={active ? (selected ? 1 : 0.36) : 0.055}
                  strokeWidth={selected ? 2.5 : 1.3}
                />
              )
            }),
          )}
        </svg>
        {group.members.map((id, i) => (
          <button
            key={id}
            className="map-node"
            style={{
              left: '7%',
              top: pos(i, group.members.length),
              color: colors[i],
            }}
            aria-pressed={focus === i}
            aria-label={'Highlight account ' + letter(i)}
            onClick={() => setFocus(focus === i ? null : i)}
          >
            {letter(i)}
          </button>
        ))}
        {nodes.map((t, i) => (
          <button
            key={t}
            className="map-node"
            style={{ left: '93%', top: pos(i, nodes.length) }}
            aria-label={'Select target ' + (start + i + 1)}
            aria-pressed={start + i === index}
            onClick={() => select(start + i)}
          >
            #{start + i + 1}
          </button>
        ))}
      </div>
      <div className="flex justify-between text-xs">
        <button disabled={!start} onClick={() => select(start - 8)}>
          ← Previous
        </button>
        <span>
          {start + 1}–{start + nodes.length} of {group.targets.length}
        </span>
        <button
          disabled={start + 8 >= group.targets.length}
          onClick={() => select(start + 8)}
        >
          Next →
        </button>
      </div>
    </div>
  )
}
function GroupEvidence({ group, map }: { group: Group; map: boolean }) {
  const [index, select] = useState(0)
  const [graph, setGraph] = useState(map)
  const times = group.times[index],
    first = Math.min(...times)
  return (
    <>
      <div className="signal-heading">
        <div>
          <p className="eyebrow">Shared {action(group.kind)}</p>
          <h2>
            {group.members.length} accounts · {group.targets.length} shared{' '}
            {group.kind === 'follow' ? 'profiles' : 'posts'}
          </h2>
        </div>
        <div className="signal-toggle">
          <button aria-pressed={!graph} onClick={() => setGraph(false)}>
            <Activity />
            Timeline
          </button>
          <button aria-pressed={graph} onClick={() => setGraph(true)}>
            <Network />
            Graph
          </button>
        </div>
      </div>
      <p className="signal-copy">
        {bulk(group) && (
          <strong className="text-cyan">
            Possible bulk action. At least one account acted on every shared
            target in under five seconds.{' '}
          </strong>
        )}
        The median time from the first action to the last on a shared target was{' '}
        <strong>{seconds(group.median_spread_ms)}</strong>.{' '}
        {graph
          ? 'Lines connect accounts to targets, not to one another.'
          : 'Each mark is one action. Closely timed marks can overlap. Move the slider to compare a target across accounts.'}
      </p>
      {graph ? (
        <Connections group={group} index={index} select={select} />
      ) : (
        <Timeline group={group} index={index} select={select} />
      )}
      <div className="signal-selected">
        <span>
          Target {index + 1} / {group.targets.length}
        </span>
        <Target value={group.targets[index]} />
        <span>{seconds(Math.max(...times) - first)} apart</span>
      </div>
      <div className="signal-members">
        {group.members.map((id, i) => (
          <div key={id}>
            <b style={{ color: colors[i] }}>{letter(i)}</b>
            <IdentityLink compact did={id} />
            <time>{time(times[i])} UTC</time>
            <span>
              {times[i] === first ? 'First' : '+' + seconds(times[i] - first)}
            </span>
          </div>
        ))}
      </div>
      <p className="signal-note">
        {group.kind === 'follow'
          ? 'People using the same starter pack or follow list can produce this pattern.'
          : 'Shared interests, news or a scheduled feed can produce similar bursts.'}{' '}
        Compare activity across multiple targets before drawing conclusions.
      </p>
    </>
  )
}
function CadenceEvidence({ entry }: { entry: Cadence }) {
  const gaps = entry.times.slice(1).map((t, i) => t - entry.times[i])
  return (
    <>
      <p className="eyebrow">Regular {action(entry.kind)}</p>
      <h2 className="my-2">
        <IdentityLink did={entry.actor} />
      </h2>
      <p className="signal-copy">
        {entry.regular_percent}% of intervals fell within 10% of the median of{' '}
        {seconds(entry.median_ms)} across {entry.distinct} distinct targets.
      </p>
      <div className="signal-viz">
        <div className="flex justify-between text-xs text-dim">
          <span>Time between actions</span>
          <span>Median {seconds(entry.median_ms)}</span>
        </div>
        <svg
          width="100%"
          height="172"
          viewBox="0 0 700 172"
          preserveAspectRatio="none"
          role="img"
          aria-label="Intervals relative to the median, clipped at twice the median"
        >
          {gaps.map((d, i) => {
            const h = Math.min(150, (75 * d) / entry.median_ms)
            return (
              <rect
                key={i}
                x={(700 * i) / gaps.length}
                width={630 / gaps.length}
                y={160 - h}
                height={h}
                fill={
                  Math.abs(d - entry.median_ms) * 10 <= entry.median_ms
                    ? colors[0]
                    : colors[1]
                }
              />
            )
          })}
          <path d="M0 85H700" stroke="white" strokeDasharray="4 4" />
        </svg>
        <div className="flex justify-between gap-2 text-xs">
          <span className="text-mint">Within 10%</span>
          <span className="text-cyan">Outside 10%</span>
          <span className="text-dim">Capped at 2×</span>
        </div>
      </div>
      <details className="mt-4">
        <summary>Inspect {gaps.length} intervals</summary>
        <div className="mt-2 max-h-56 overflow-auto">
          {gaps.map((gap, i) => (
            <div
              key={i}
              className="flex justify-between border-t border-line py-2 font-mono text-xs"
            >
              <span>
                {time(entry.times[i])} → {time(entry.times[i + 1])} UTC
              </span>
              <span>{seconds(gap)}</span>
            </div>
          ))}
        </div>
      </details>
      <p className="signal-note">
        Consistent timing can come from scheduling tools or a feed integration.
        This is a lead to review, not proof of a bot.
      </p>
    </>
  )
}
export default function InvestigationPage({ mode }: { mode: Mode }) {
  const query = useQuery({
    queryKey: ['investigations'],
    queryFn: () => api<Report>('/api/investigations'),
    staleTime: 600000,
    refetchInterval: 600000,
    retry: 1,
  })
  const [kind, setKind] = useState<Kind | 'all'>('all')
  const [choice, setChoice] = useState(0)
  const report = query.data,
    automation = mode === 'automation'
  const groups = [...(report?.groups ?? [])].sort(
    (a, b) => Number(bulk(a)) - Number(bulk(b)),
  )
  const list =
    (automation ? report?.regular : groups)?.filter(
      (x) => kind === 'all' || x.kind === kind,
    ) ?? []
  const current = list[choice] ?? list[0]
  return (
    <section className="signals">
      <div className="signal-heading">
        <div>
          <p className="eyebrow">Network research</p>
          <h1>{title[mode]}</h1>
          <p className="signal-copy">{description[mode]}</p>
        </div>
        {report && (
          <div className="signal-period">
            <span>
              <Clock3 size={14} />
              Archive window · UTC
            </span>
            {date(report.start)} – {date(report.end)}
          </div>
        )}
      </div>
      {query.isPending ? (
        <div role="status" className="panel my-6 p-8">
          <RefreshCw className="mb-3 motion-safe:animate-spin text-mint" />
          Comparing activity across the latest six recorded hours…
        </div>
      ) : !report ? (
        <div role="alert" className="panel my-6 p-6">
          Activity could not be loaded.{' '}
          <button className="text-cyan" onClick={() => query.refetch()}>
            Retry
          </button>
        </div>
      ) : (
        <>
          {(report.stale || query.isError) && (
            <p role="status" className="my-3 text-cyan">
              Showing the last available report. Refresh failed.
            </p>
          )}
          <div className="signal-toolbar">
            <div className="signal-toggle">
              {(['all', 'follow', 'repost'] as const).map((k) => (
                <button
                  key={k}
                  aria-pressed={kind === k}
                  onClick={() => {
                    setKind(k)
                    setChoice(0)
                  }}
                >
                  {k === 'all'
                    ? 'All activity'
                    : k === 'follow'
                      ? 'Follows'
                      : 'Reposts'}
                </button>
              ))}
            </div>
            <details>
              <summary>How these leads are selected</summary>
              <p>
                Up to 2,500 of the most active accounts per action type with at
                least eight actions. We examine the first 256 recorded actions
                per account and count each target once.{' '}
                {automation
                  ? 'At least 30 distinct targets over five minutes, with half the intervals within 10% of the median. Showing up to 40 accounts by regularity.'
                  : 'Groups of 3–8 accounts share at least five targets. Each target must be reached within two minutes across the group. Targets reached by more than 16 sampled accounts are excluded. We screen the 500 strongest pairs per type and show up to 30 groups per type. Possible bulk actions are listed last.'}{' '}
                Coverage may have gaps. These patterns cannot establish intent
                or common ownership.
              </p>
            </details>
          </div>
          {current ? (
            <div className="signal-grid">
              <aside className="panel min-w-0">
                <div className="signal-label">
                  <ScanSearch size={16} />
                  {list.length} {automation ? 'account' : 'group'}
                  {list.length !== 1 ? 's' : ''} to review
                </div>
                <div className="signal-list scrollbar">
                  {list.map((item, i) => (
                    <button
                      key={i}
                      aria-pressed={item === current}
                      onClick={() => setChoice(i)}
                    >
                      <span className="signal-number">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span>
                        <strong>
                          {'members' in item
                            ? item.members.length +
                              ' accounts · ' +
                              item.targets.length +
                              ' ' +
                              action(item.kind)
                            : item.regular_percent +
                              '% regular · ' +
                              action(item.kind)}
                        </strong>
                        <small>
                          {'members' in item
                            ? bulk(item)
                              ? 'Possible bulk action'
                              : seconds(item.median_spread_ms) +
                                ' median spread'
                            : seconds(item.median_ms) +
                              ' median · ' +
                              item.distinct +
                              ' targets'}
                        </small>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  ))}
                </div>
              </aside>
              <article
                className="panel signal-detail"
                key={mode + kind + choice + report.generated_at}
              >
                {'members' in current ? (
                  <GroupEvidence group={current} map={mode === 'networks'} />
                ) : (
                  <CadenceEvidence entry={current} />
                )}
              </article>
            </div>
          ) : (
            <div className="panel p-8">
              No matching leads in this sample. Try another activity type.
            </div>
          )}
          <p className="signal-note">
            Sampled {report.samples.toLocaleString()} account and activity
            combinations · Generated {date(report.generated_at)} UTC ·{' '}
            <Link to="/system" className="text-mint">
              Check collection health
            </Link>
          </p>
        </>
      )}
    </section>
  )
}
