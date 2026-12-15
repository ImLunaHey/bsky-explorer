import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import {
  Network,
  Users,
  ScanSearch,
  Activity,
  Gauge,
  Search,
} from 'lucide-react'

export function ExplorerNavigation({ view }: { view: string }) {
  const [open, setOpen] = useState(false)
  const items = [
    {
      to: '/',
      label: 'Investigations',
      icon: ScanSearch,
      active: view === 'investigations',
    },
    {
      to: '/networks',
      label: 'Networks',
      icon: Network,
      active: view === 'networks',
    },
    {
      to: '/automation',
      label: 'Automation',
      icon: Activity,
      active: view === 'automation',
    },
    {
      to: '/system',
      label: 'System info',
      icon: Gauge,
      active: ['system', 'diagnostics'].includes(view),
    },
    {
      to: '/search',
      label: 'Search',
      icon: Users,
      active: ['search', 'account'].includes(view),
    },
    {
      to: '/advanced',
      label: 'More tools',
      icon: Search,
      active: [
        'advanced',
        'communities',
        'community',
        'anomalies',
        'cluster',
        'network',
        'discover',
        'apps',
        'music',
        'collections',
        'firehose',
      ].includes(view),
    },
  ] as const
  return (
    <nav aria-label="Main navigation" className="mb-5 border-b border-line">
      <button
        aria-expanded={open}
        aria-controls="explorer-links"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between px-3 py-2 text-sm lg:hidden"
      >
        <span>
          {items.find((item) => item.active)?.label || 'ATProto Explorer'}
        </span>
        <span className="text-cyan">
          {open ? 'Close menu ↑' : 'Explore menu ↓'}
        </span>
      </button>
      <div
        id="explorer-links"
        className={`${open ? 'grid' : 'hidden'} grid-cols-2 sm:grid-cols-4 lg:flex lg:flex-wrap`}
      >
        {items.map(({ to, label, icon: Icon, active }) => (
          <Link
            key={to}
            to={to}
            onClick={() => setOpen(false)}
            search={
              to === '/search'
                ? { q: '', type: 'account', offset: 0 }
                : undefined
            }
            aria-current={active ? 'page' : undefined}
            className={`flex min-w-0 items-center gap-2 border-b-2 px-3 py-3 text-xs font-medium transition ${active ? 'border-white bg-white/5 text-white' : 'border-transparent text-dim hover:bg-white/5 hover:text-white'}`}
          >
            <Icon className="size-3.5 shrink-0" />
            <span>{label}</span>
          </Link>
        ))}
      </div>
    </nav>
  )
}
