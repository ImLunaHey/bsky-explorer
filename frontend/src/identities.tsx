import { useQuery } from '@tanstack/react-query'
import { identityQueryOptions } from './identityQueries'
import { ArrowUpRight } from 'lucide-react'
export function IdentityLink({ did, post }: { did: string; post?: string }) {
  const { data } = useQuery(identityQueryOptions(did))
  const url =
    'https://bsky.app/profile/' +
    encodeURIComponent(did) +
    (post ? '/post/' + encodeURIComponent(post) : '')
  return (
    <a
      className="identity"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={did}
    >
      <span>{data?.handle ? '@' + data.handle : did}</span>
      <ArrowUpRight size={13} aria-label="Open in Bluesky" />
    </a>
  )
}
