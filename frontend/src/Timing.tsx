import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { IdentityLink } from './identities'
import type { Kind } from './networks'
type Cadence = {
  targets: string[]
  kind: Kind
  actor: string
  times: number[]
  median_ms: number
  regular_percent: number
  distinct: number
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
const seconds = (ms: number) =>
  ms < 60000 ? (ms / 1000).toFixed(1) + 's' : (ms / 60000).toFixed(1) + 'm'
const action = (kind: Kind) => (kind === 'follow' ? 'follows' : 'reposts')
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
export default function Timing() {
  const { data, isError } = useQuery({
    queryKey: ['timing'],
    queryFn: () =>
      api<{
        regular: Cadence[]
        end: number
        excerpts: Record<string, string>
      }>('/api/investigations'),
    staleTime: 600000,
  })
  const [index, set] = useState(0)
  if (!data)
    return (
      <p role="status" className="panel p-6">
        {isError
          ? 'Timing evidence unavailable.'
          : 'Comparing intervals between public actions…'}
      </p>
    )
  const entry = data.regular[index] ?? data.regular[0]
  if (!entry)
    return <p className="p-6">No consistent intervals in the current sample.</p>
  return (
    <div className="panel p-5">
      <p className="signal-copy">
        Six recorded hours ending {new Date(data.end * 1000).toUTCString()}. A
        steady rhythm alone cannot establish automation.
      </p>
      <label className="my-5 block">
        Account sample
        <select
          className="mt-2 block max-w-full bg-ink p-2"
          value={index}
          onChange={(e) => set(+e.target.value)}
        >
          {data.regular.map((x, i) => (
            <option key={i} value={i}>
              {i + 1} · {x.distinct} {action(x.kind)} · {seconds(x.median_ms)}{' '}
              median · {x.regular_percent}% regular
            </option>
          ))}
        </select>
      </label>
      <CadenceEvidence key={index} entry={entry} />
      <h3 className="mt-6">Example actions</h3>
      {entry.targets.slice(0, 3).map((target, i) => {
        const [, , author, , post] = target.split('/')
        return (
          <div className="border-b border-line py-3" key={target}>
            <time className="text-xs text-dim">{time(entry.times[i])} UTC</time>{' '}
            <IdentityLink did={author || target} post={post} />
            {data.excerpts?.[target] && (
              <p className="mt-1 break-words text-sm">
                {data.excerpts[target]}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
