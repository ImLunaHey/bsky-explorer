import { lazy, Suspense } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Orbit, Server, Radio } from 'lucide-react'
import { api } from './api'
import InvestigationPage from './InvestigationPage'
const SystemPage = lazy(() => import('./SystemPage'))
export default function App() {
  const system = useLocation({ select: (l) => l.pathname === '/system' })
  const { data, isError } = useQuery({
    queryKey: ['ingestion'],
    queryFn: () =>
      api<{ connected: boolean; lag_ms: number }>('/api/ingestion'),
    refetchInterval: 15000,
  })
  const minutes = Math.ceil((data?.lag_ms ?? 0) / 60000)
  const status = isError
    ? 'Status unavailable'
    : !data
      ? 'Checking feed'
      : !data.connected
        ? 'Reconnecting'
        : minutes > 1
          ? 'Replay · ' +
            (minutes >= 60 ? (minutes / 60).toFixed(1) + 'h' : minutes + 'm') +
            ' behind'
          : 'Live'
  return (
    <>
      <header className="mast">
        <div className="frame">
          <Link to="/" className="brand">
            <Orbit aria-hidden="true" size={25} />
            Bluesky Observatory
          </Link>
          <nav aria-label="Primary">
            <Link to="/" activeOptions={{ exact: true }}>
              <Radio size={16} />
              Activity
            </Link>
            <Link to="/system">
              <Server size={16} />
              System info
            </Link>
          </nav>
          <span className="status">
            <i className={status === 'Live' ? 'online' : ''} />
            {status}
          </span>
        </div>
      </header>
      <main className="frame">
        <Suspense fallback={<p role="status">Loading system info…</p>}>
          {system ? <SystemPage /> : <InvestigationPage />}
        </Suspense>
      </main>
    </>
  )
}
