import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Chart } from '@tanstack/charts/react'
import { defineChart, lineY } from '@tanstack/charts'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { tooltip } from '@tanstack/charts/tooltip'
import { api } from './api'
import type { StorageStats, SystemSample, SystemStats } from './types'
const n = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const compact = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
})
const bytes = (value?: number) => {
  if (value == null || !Number.isFinite(value)) return '—'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  let i = 0
  let x = Math.max(0, value)
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024
    i++
  }
  return `${x.toLocaleString(undefined, { maximumFractionDigits: i ? 2 : 0 })} ${units[i]}`
}
const change = (value?: number | null) =>
  value == null
    ? 'Measuring…'
    : (value < 0 ? '−' : value > 0 ? '+' : '') + bytes(Math.abs(value))
const duration = (seconds?: number) =>
  seconds == null
    ? '—'
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m`
      : seconds < 86400
        ? `${(seconds / 3600).toFixed(1)}h`
        : `${(seconds / 86400).toFixed(1)}d`
const runway = (days?: number) =>
  days == null || !Number.isFinite(days)
    ? 'Measuring growth…'
    : days < 2
      ? `${Math.max(0, days * 24).toFixed(1)} hours`
      : days < 90
        ? `${days.toFixed(1)} days`
        : days < 730
          ? `${(days / 30.4375).toFixed(1)} months`
          : `${(days / 365.25).toFixed(1)} years`
const clock = (value: number) =>
  new Date(value).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
const observedTime = (value: number) => {
  const observed = new Date(value)
  const today = new Date()
  const sameDay =
    observed.getFullYear() === today.getFullYear() &&
    observed.getMonth() === today.getMonth() &&
    observed.getDate() === today.getDate()
  return sameDay
    ? clock(value)
    : observed.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
}
function useApi<T>(
  key: string,
  path: string,
  enabled: boolean,
  interval: false | number = false,
) {
  return useQuery({
    queryKey: [key],
    queryFn: () => api<T>(path),
    enabled,
    refetchInterval: interval,
  })
}
function Panel({
  title,
  caption,
  children,
  className = '',
}: {
  title: string
  caption?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`panel min-w-0 p-5 ${className}`}>
      <div className="mb-5">
        <h2 className="font-semibold tracking-tight">{title}</h2>
        {caption && <p className="mt-1 text-xs text-dim">{caption}</p>}
      </div>
      {children}
    </section>
  )
}

function Empty({
  children = 'Waiting for enough activity…',
}: {
  children?: React.ReactNode
}) {
  return (
    <div className="flex min-h-28 items-center justify-center text-sm text-dim">
      {children}
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-dim">{k}</dt>
      <dd className="font-mono">{v}</dd>
    </div>
  )
}

function SystemHistoryChart({ history }: { history: SystemSample[] }) {
  const definition = useMemo(() => {
    const rows = history.map((x) => ({
      time: x.timestamp,
      rate: x.events_per_second,
    }))
    return defineChart({
      marks: [
        lineY(rows, {
          id: 'Event throughput',
          x: 'time',
          y: 'rate',
          stroke: '#8dd1ff',
          points: true,
        }),
      ],
      scales: {
        x: {
          scale: scaleLinear,
          axis: {
            label: 'Local time',
            ticks: { format: (v: number) => observedTime(v) },
          },
        },
        y: {
          scale: scaleLinear,
          axis: {
            label: 'Events / second',
            ticks: { format: (v: number) => compact.format(v) },
          },
        },
      },
      focus: 'nearest-x',
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: {
        use: tooltip,
        items: [
          {
            channel: 'x',
            label: 'Observed',
            text: (p) => observedTime(Number(p.xValue)),
          },
          {
            channel: 'y',
            label: 'Throughput',
            text: (p) => `${compact.format(Number(p.yValue))} events/s`,
          },
        ],
      },
    })
  }, [history])
  return history.length > 1 ? (
    <Chart
      definition={definition}
      height={170}
      ariaLabel="Live event throughput history"
    />
  ) : (
    <Empty>Collecting history samples…</Empty>
  )
}

function CpuHistoryChart({ history }: { history: SystemSample[] }) {
  const definition = useMemo(() => {
    const rows = history
      .filter((x) => x.host_cpu_utilization_percent != null)
      .map((x) => ({
        time: x.timestamp,
        host: x.host_cpu_utilization_percent || 0,
        process: x.process_cpu_utilization_percent || 0,
        container: x.container_cpu_utilization_percent || 0,
      }))
    return defineChart({
      marks: [
        lineY(rows, {
          id: 'Host CPU',
          x: 'time',
          y: 'host',
          stroke: '#58b8ff',
          points: true,
        }),
        lineY(rows, {
          id: 'Container CPU',
          x: 'time',
          y: 'container',
          stroke: '#8dd1ff',
          points: true,
        }),
        lineY(rows, {
          id: 'Rust process CPU',
          x: 'time',
          y: 'process',
          stroke: '#c4e6ff',
          points: true,
        }),
      ],
      scales: {
        x: {
          scale: scaleLinear,
          axis: {
            label: 'Local time',
            ticks: { format: (v: number) => observedTime(v) },
          },
        },
        y: {
          scale: scaleLinear,
          axis: {
            label: 'CPU utilization',
            ticks: { format: (v: number) => `${n.format(v)}%` },
          },
        },
      },
      focus: 'group-x',
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: {
        use: tooltip,
        items: [
          {
            channel: 'x',
            label: 'Observed',
            text: (p) => observedTime(Number(p.xValue)),
          },
          {
            channel: 'y',
            label: 'CPU utilization',
            text: (p) => `${n.format(Number(p.yValue))}%`,
          },
        ],
      },
    })
  }, [history])
  return history.filter((x) => x.host_cpu_utilization_percent != null).length >
    1 ? (
    <>
      <Chart
        definition={definition}
        height={170}
        ariaLabel="Host, container and process CPU utilization history"
      />
      <Legend
        labels={[
          ['Host', '#58b8ff'],
          ['Container', '#8dd1ff'],
          ['Process', '#c4e6ff'],
        ]}
      />
    </>
  ) : (
    <Empty>Collecting CPU samples…</Empty>
  )
}

function MemoryHistoryChart({ history }: { history: SystemSample[] }) {
  const definition = useMemo(() => {
    const rows = history.map((x) => ({
      time: x.timestamp,
      process: x.process_resident_memory_bytes,
      container: x.container_memory_used_bytes || 0,
    }))
    return defineChart({
      marks: [
        lineY(rows, {
          id: 'Container memory',
          x: 'time',
          y: 'container',
          stroke: '#8dd1ff',
          points: true,
        }),
        lineY(rows, {
          id: 'Process resident memory',
          x: 'time',
          y: 'process',
          stroke: '#c4e6ff',
          points: true,
        }),
      ],
      scales: {
        x: {
          scale: scaleLinear,
          axis: {
            label: 'Local time',
            ticks: { format: (v: number) => observedTime(v) },
          },
        },
        y: {
          scale: scaleLinear,
          axis: { label: 'Memory', ticks: { format: (v: number) => bytes(v) } },
        },
      },
      focus: 'group-x',
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: {
        use: tooltip,
        items: [
          {
            channel: 'x',
            label: 'Observed',
            text: (p) => observedTime(Number(p.xValue)),
          },
          {
            channel: 'y',
            label: 'Memory',
            text: (p) => bytes(Number(p.yValue)),
          },
        ],
      },
    })
  }, [history])
  return history.length > 1 ? (
    <>
      <Chart
        definition={definition}
        height={170}
        ariaLabel="Container and process memory history"
      />
      <Legend
        labels={[
          ['Container memory', '#8dd1ff'],
          ['Process resident memory', '#c4e6ff'],
        ]}
      />
    </>
  ) : (
    <Empty>Collecting memory samples…</Empty>
  )
}

function Legend({ labels }: { labels: [string, string][] }) {
  return (
    <div className="mt-2 flex flex-wrap justify-center gap-4 text-[10px] uppercase tracking-wide text-dim">
      {labels.map(([label, color]) => (
        <span className="flex items-center gap-1.5" key={label}>
          <i className="size-2 rounded-full" style={{ background: color }} />
          {label}
        </span>
      ))}
    </div>
  )
}

function SystemView({
  storage,
  system,
  history,
}: {
  storage?: StorageStats
  system?: SystemStats
  history: SystemSample[]
}) {
  const c = system?.clickhouse,
    tables = c?.tables || [],
    latest = history.at(-1)
  const chRows = tables.reduce((a, x) => a + x.rows, 0),
    chParts = tables.reduce((a, x) => a + x.active_parts, 0),
    chCompressed = tables.reduce((a, x) => a + x.compressed_bytes, 0),
    chRaw = tables.reduce((a, x) => a + x.uncompressed_bytes, 0)
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Panel
        title="Storage footprint"
        caption="Archive and active ClickHouse parts"
      >
        <dl className="space-y-3 text-sm">
          <Row k="Raw event archive" v={bytes(storage?.raw_archive_bytes)} />
          <Row k="ClickHouse" v={bytes(storage?.clickhouse_bytes)} />
          <Row k="Of which detections" v={bytes(storage?.derived_bytes)} />
          <Row
            k="Used / configured budget"
            v={`${bytes(storage?.used_footprint_bytes)} / ${bytes(storage?.storage_budget_bytes)}`}
          />
          <Row
            k="Free on shared array"
            v={bytes(storage?.physical_available_bytes)}
          />
          <Row k="Service change · 24h" v={change(storage?.net_change_24h)} />
          <Row k="Array change · 24h" v={change(storage?.array_change_24h)} />
          {storage?.growth_status === 'ready' && (
            <Row
              k="Array runway"
              v={
                storage.physical_runway_days == null
                  ? 'No net growth'
                  : runway(storage.physical_runway_days)
              }
            />
          )}
        </dl>
        <div className="mt-4 space-y-2 border-t border-line pt-3 text-xs leading-relaxed text-dim">
          {storage &&
            storage.remaining_allocation_bytes >
              storage.physical_available_bytes && (
              <p className="text-cyan">
                The configured budget exceeds available disk space. Other
                services and snapshots also use this array.
              </p>
            )}
          <p>
            {storage?.growth_status === 'ready'
              ? 'Runway uses the last 24 hours of net change in array free space.'
              : storage?.growth_status === 'stale'
                ? 'Capacity samples are stale. Forecast paused.'
                : 'Forecast paused until 24 hours of continuous live collection. Replay speed can temporarily inflate disk growth.'}
          </p>
        </div>
      </Panel>
      <Panel
        title="Storage array & runtime"
        caption={system?.storage_array.path || 'Archive mount capacity'}
      >
        <dl className="space-y-3 text-sm">
          <Row
            k="Used / available"
            v={`${bytes(system?.storage_array.used_bytes)} / ${bytes(system?.storage_array.available_bytes)}`}
          />
          <Row
            k="Process / container memory"
            v={`${bytes(system?.runtime.process_resident_memory_bytes)} / ${bytes(system?.runtime.container_memory_used_bytes)}`}
          />
          <Row
            k="Host CPU"
            v={
              (system?.runtime.host_cpu_utilization_percent ??
                latest?.host_cpu_utilization_percent) == null
                ? '—'
                : `${n.format(system?.runtime.host_cpu_utilization_percent ?? latest!.host_cpu_utilization_percent!)}%`
            }
          />
          <Row
            k="Container CPU"
            v={
              (system?.runtime.container_cpu_utilization_percent ??
                latest?.container_cpu_utilization_percent) == null
                ? '—'
                : `${n.format(system?.runtime.container_cpu_utilization_percent ?? latest!.container_cpu_utilization_percent!)}%`
            }
          />
          <Row
            k="Process CPU"
            v={
              (system?.runtime.process_cpu_utilization_percent ??
                latest?.process_cpu_utilization_percent) == null
                ? '—'
                : `${n.format(system?.runtime.process_cpu_utilization_percent ?? latest!.process_cpu_utilization_percent!)}%`
            }
          />
          <Row
            k="Service uptime"
            v={duration(system?.runtime.process_uptime_seconds)}
          />
        </dl>
      </Panel>
      <Panel
        title="ClickHouse"
        caption={system?.clickhouse_error || 'Analytical datastore activity'}
      >
        <dl className="space-y-3 text-sm">
          <Row k="Rows" v={c ? compact.format(chRows) : '—'} />
          <Row
            k="Parts / tables"
            v={c ? `${n.format(chParts)} / ${n.format(tables.length)}` : '—'}
          />
          <Row k="Compressed" v={bytes(c ? chCompressed : undefined)} />
          <Row k="Uncompressed" v={bytes(c ? chRaw : undefined)} />
          <Row
            k="Compression ratio"
            v={chCompressed ? `${n.format(chRaw / chCompressed)}×` : '—'}
          />
          <Row
            k="Queries / mutations"
            v={
              c
                ? `${n.format(c.active_queries)} / ${n.format(c.pending_mutations)}`
                : '—'
            }
          />
        </dl>
      </Panel>
      <Panel
        title="Throughput history"
        caption="Events/sec · 15-second samples"
        className="lg:col-span-3"
      >
        <SystemHistoryChart history={history} />
      </Panel>
      <Panel
        title="CPU utilization"
        caption="Host, cgroup, and Rust process percentages"
        className="lg:col-span-2"
      >
        <CpuHistoryChart history={history} />
      </Panel>
      <Panel
        title="Memory utilization"
        caption="Container usage and process RSS"
      >
        <MemoryHistoryChart history={history} />
      </Panel>
    </div>
  )
}

export default function SystemPage() {
  const storage = useApi<StorageStats>('storage', '/api/storage', true, 60000)
  const system = useApi<SystemStats>('system', '/api/system', true, 15000)
  const history = useApi<SystemSample[]>(
    'system-history',
    '/api/system/history',
    true,
    15000,
  )
  return (
    <>
      <h1 className="my-5 text-3xl font-semibold tracking-tight">
        System info
      </h1>
      {(system.isError || storage.isError || history.isError) && (
        <p role="alert" className="mb-4 text-cyan">
          Some system readings are unavailable. Retrying automatically.
        </p>
      )}
      <SystemView
        storage={storage.data}
        system={system.data}
        history={history.data ?? []}
      />
    </>
  )
}
