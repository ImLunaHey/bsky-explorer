# ATProto Explorer

A single-machine Rust + ClickHouse observatory for public ATProto activity. It connects to Jetstream from startup, archives the original JSON with Zstandard compression, normalizes records from every public ATProto collection, maintains rolling hot state, and emits evidence-led coordination scores. Known Bluesky lexicons receive dedicated fields; arbitrary lexicons retain their repository operation and compact sanitized record JSON for future search/reprocessing. Blob objects and inline media data are removed from normalized rows, and the application never downloads media/profile blobs or calls an LLM.

## Run on the storage array

Compose bind-mounts every durable byte under `/mnt/storage/bsky-observatory`. For a new deployment, create the application directories once as an administrator.

```bash
sudo install -d -o "$USER" -g "$(id -gn)" /mnt/storage/bsky-observatory/{archive,clickhouse}
cp .env.example .env
docker compose up --build -d
```

Open <http://localhost:3000>. Prometheus metrics are at `/metrics`; JSON endpoints are under `/api`. Set `STORAGE_ROOT` for another array mount. Do not point it at this repository. Compose passes all retention, batching, window, and ClickHouse credential settings from `.env` into the service; the storage array remains the only durable-data location.

## Dashboard

Open [Activity](http://localhost:3000/) to investigate groups of accounts. [System info](http://localhost:3000/system) shows collection health, physical capacity and storage trends. The old Explorer screens have been removed. The underlying APIs and stored data remain available.

- **Returning groups** ranks networks by the size of their largest repeating group. At least three accounts must be connected by the same set of links in two or more distinct windows. One account moving between unrelated groups does not qualify.
- **Largest networks** ranks by total connected accounts across the sample. A chain of links can connect accounts that never acted together directly. A returning group can be much smaller than the surrounding network.
- **Regular timing** compares intervals for individual accounts over the latest six hours. It shows example actions and the interval distribution. A scheduling tool, shared interests or starter packs can explain these patterns. They cannot establish automation or common ownership.

Select a window to highlight active links. Pick an account to see when it first appeared in this sample, how many windows it appeared in and which targets it shared with neighbours. Use **Trace links** to move between accounts. The graph draws up to 140 accounts at once. The selector includes the entire network.

### Sampling and coverage

`GET /api/networks` serves up to 28 six-hour UTC windows ending at the archive cursor. The newest window can be partial. During replay the cursor can lag behind wall time. Stripes mark windows without recorded follow traffic, which the detector skips. Even a populated window can have missing minutes. An absent link does not prove inactivity.

For follows and reposts separately, each window samples up to 3,000 accounts with at least five actions and takes their first 256 actions. Each target counts once per account. Targets shared by more than 32 sampled accounts are excluded. A link requires three or more shared targets with the two actions on each target within two minutes of each other. Matches must span at least 30 seconds. The detector retains up to 1,000 links per action type per window. All actions combines both kinds of links by account pair. Filter by type to require the same kind of activity across windows.

`GET /api/investigations` provides the regular timing sample. It checks at least 30 distinct targets spanning five minutes or more. At least half the intervals must fall within 10% of a median of at least one second.

### Retained analytics APIs

`GET /api/accounts/{did}/history?days=1|7|30` returns 24 hourly or 7/30 daily
UTC-aligned buckets including the current partial bucket. The results distinguish gained
follows, target-resolved losses, observed net, outgoing follows/unfollows, authored
activity and incoming engagement.
Zero means no retained events, not proven inactivity. This is **not follower-total
history**: target-less incoming unfollows cannot be attributed. Imported snapshots
and updates are excluded; distinct event IDs prevent replay/backfill overlap from
double-counting. Different IDs for repeated real actions still count separately.

Migration `010_profile_history.sql` creates a narrow account-ordered index and a
materialized view for new live inserts. Existing deployments must run
`deploy/backfill-profile-history.sql` once **after** creating that view and before
publishing historical charts. It indexes the last 31 days with two threads and a
1 GB memory budget; concurrent overlap is intentionally deduplicated at query time.
The collector needs no restart. Re-running the backfill is logically safe but adds
duplicate physical rows; it is not a periodic job. History queries have a five-second,
two-thread, 500 MB budget.
The index stores scalar event metadata only, never raw records or media.

`GET /api/discover` reads a persisted selection built by the independent enrichment
worker. Each topic considers at most 800 latest distinct records from seven days of
event timestamps, then selects at most 30 items, with a maximum of three per author.
Article/link source URLs are deduplicated when available. Drafts, explicit private or
unlisted content, past/cancelled/opted-out events and future-dated writing are skipped.
Events cover the next 90 days among those recently observed; this is not an exhaustive
calendar.

`GET /api/music?window=24h` (`1h`, `24h`, `7d`) exposes top-30 songs,
artists and albums, exact observed play/listener counts and listening activity.
Sources are `fm.teal.feed.play`, legacy `fm.teal.alpha.feed.play`, and
`app.rocksky.scrobble`. Catalog songs and now-playing statuses are not listens.
Adapters follow observed records and the [Teal play schema](https://tangled.org/byjp.me/rocksky/commit/cde26b06e7cc0040975fc4998b27b2ffbf76f242)
and [Rocksky lexicons](https://next.tangled.org/rocksky.app/rocksky/blob/main/LEXICONS.md).

The independent `enrichment` service scans only these collections over seven
days of retained event timestamps, selects the latest version per URI, excludes
observed deletions, then filters by declared playback time (`playedTime` or
`createdAt`). Undated, malformed, future and historical out-of-window plays are
excluded. Cross-app duplicates match account, case/whitespace-normalized song
and artist credits, and exact playback second. Different spellings, credits or
timestamps may remain separate; this is not canonical MusicBrainz resolution.
Album rankings use track artist credits, so compilations may split. Each credited
artist receives a play. Repeated listens count: a high rank may come from one
account, which is why listener counts are shown alongside plays.

Charts are retained snapshots, not complete or independently verified network
statistics. A serial worker refreshes every five minutes (one ClickHouse thread,
90-second query budget, 750 MB query memory, 500,000 record ceiling). On failure
or budget exhaustion it keeps the previous result instead of publishing a partial
ranking. HTTP requests
read only persisted snapshots; they never trigger archive aggregation.

For an existing split deployment, build the runtime image and start **only** the
new service (set the image tag and project name for your installation):

```bash
ENRICHMENT_IMAGE=bsky-explorer-api:enriched docker compose -p bsky-explorer up -d --no-deps enrichment
```

The worker has no archive mount and does not touch ingestion cursors or queues.
Do not recreate the existing ClickHouse or ingester to deploy enrichment. For a
one-shot refresh, use `ENRICHMENT_ONCE=1 cargo run --bin enrich_collections` with
the database environment configured.

`GET /api/overview?window=1h` (also `24h` and `7d`) returns one consistent,
half-open event-time window and an equal-length preceding comparison window.
Counts use `uniqCombined64` distinct-count estimates to bound memory and deduplicate
replayed event IDs. Posts include newly created posts, replies, and quotes; active
accounts include actors taking actions in any observed collection. Social posts,
reply counts and interaction graphs are explicitly Bluesky-specific. These are not
platform membership counts. Backfilled records use historical timestamps and can
change past results. Multilingual posts count in each declared language.

Overview rankings use bounded candidate sets and precision-14 sketches for approximate distinct counts. HTTP requests read persisted snapshots. If a refresh fails, the previous snapshot remains available.

## Independent deployments

Production Compose runs five application services:

- `ingester`: Jetstream, archive/checkpoint ownership, backfills,
  analytics materializations and private hot-state endpoints. No published host port.
- `api`: durable queries and queue controls; explicitly proxies live state/SSE to
  `INGESTER_URL`. It never starts collection or background workers.
- `frontend`: static assets and the public reverse proxy on port 3000.
- `enrichment`: independent background music-chart materialization, with no archive mount.
- `identity`: persistent display-handle cache, event updates and rate-limited
  resolution of missing handles. No published host port.

The collector parses each envelope once and archives the original bytes. Event
inserts flush at 10,000 rows or two seconds by default, whichever comes first.
Existing installations can set `CLICKHOUSE_BATCH_SIZE=10000` in their Compose
environment and pass the same variable to `deploy/update-service.mjs` when
replacing the ingester. Without an explicit override the helper preserves the
running configuration. Reconnects trigger at most one retention pass per hour.

The collector allows 20 seconds for a Jetstream handshake and 60 seconds
between data frames while waiting on the socket. On disconnect it drains the
archive queue and checkpoints before reconnecting from the saved cursor.
Upstream replay can expire during long outages. The archive size gauge samples
in the background every five minutes and reads zero until the first scan finishes.

The Rust services share ClickHouse. Only the ingester writes stream segments and
checkpoints; only the identity service opens its SQLite cache/queue. Backfill queue
controls still need write access from the API. Keep archive-backed services on the
same host/local filesystem. See [identity service migration and operations](deploy/identity-service.md)
for the one-time extraction and future independent deployments.

For subsequent web-only deployments:

```bash
docker compose build api frontend
docker compose up -d --no-deps api frontend
```

Do **not** use an unrestricted `compose up --build` for web-only updates. That can
recreate ingestion. Use `SERVICE_ROLE=all` for legacy local development; `api`
requires an explicit private `INGESTER_URL`. An unavailable collector returns 502
for live endpoints while retained-data pages remain usable. SSE forwards reconnect
cursors and disables proxy buffering.

On an already-running installation, `node deploy/update-service.mjs api IMAGE`
or `node deploy/update-service.mjs frontend IMAGE` preserves the live environment,
mounts and networking in memory, waits for health, and retains a stopped rollback.
It never recreates a sibling service. Updating `ingester` is deliberately blocked
unless `--allow-ingester-restart` is explicitly supplied. Build images first with
`docker build --target runtime -t IMAGE .` or `--target frontend` respectively.

For this host, preserve `ARCHIVE_ROOT=/mnt/storage/bsky-observatory/archive-deploy-a8a891f`.
The historical ClickHouse container pins a different underlying mount from the
current host path; do not recreate it until its live data is migrated and verified.
Never restart the old stopped monolith alongside the ingester.

Migration 009 creates a DID-keyed investigation mapping and snapshot storage.
Existing detection history needs a one-time, bounded streaming backfill into
`detection_accounts`; the materialized view covers new inserts. Re-running the
backfill is safe because reads group by cluster and the table replaces duplicates.
Prewarm summaries using `refresh_explorer` with the same ClickHouse environment
before switching public traffic. No archive mount is needed for that command.

Validate the overview against an isolated ClickHouse server with:

```bash
CLICKHOUSE_TEST_URL=http://127.0.0.1:18123 cargo test --lib storage::overview -- --include-ignored
```

The integration test creates and removes its own `overview_test_<pid>` database.
Never point this test at an untrusted/shared test namespace.

## Source-only publishing

Ingested archives, databases, local environment files, keys, and build outputs must
remain outside Git. `fixtures/synthetic.jsonl` contains fabricated test scenarios,
not collected network data. Before publishing, scan the complete outgoing history:

```bash
gitleaks git . --redact --log-opts=HEAD
git ls-files
```

`.gitleaksignore` contains one reviewed historical false positive: a SQL upsert
field assignment, not an API credential. Do not add real secrets to that allowlist.

The logical allocation defaults to 25 TiB. Set `STORAGE_BUDGET_TIB` or use
`STORAGE_BUDGET_BYTES` for an exact override. This is a reporting budget and
does not reserve space. Physical free space is shared with other workloads.

The API saves a rolling history of capacity samples in ClickHouse every five
minutes. The service delta tracks active ClickHouse parts and archive bytes.
The array delta tracks changes in filesystem free space, including other
workloads. Runway and projected rates are null until a full day of recent live
samples is available, without gaps longer than 15 minutes. Replay, an old cursor
or a missing sample pauses the forecast. Nonpositive growth has no finite runway.

Before replacing a running container, verify that its `/data/archive` mount and
the intended host archive directory refer to the same filesystem and current
cursor. A storage array mounted after Docker starts can hide an older root-disk
directory that an existing container is still using. Do not restart against a
stale copy. `ARCHIVE_ROOT` can pin the archive independently of ClickHouse's
`STORAGE_ROOT`. Preserve the live archive and queue databases, pause writers for
the final synchronization, and verify the copied cursor before switching.

The dashboard is a Vite/React application built into the production container. Axum serves its hashed assets with immutable caching, keeps the SPA entry point fresh, and marks live API responses `no-store`. During frontend development, run `npm install && npm run dev` in `frontend`; Vite proxies API calls to the Rust service on port 3000.

## Data and restart behavior

Jetstream JSON is flushed into rotating `.jsonl.zst` files before the microsecond cursor is atomically advanced. Reconnects request that cursor; a duplicate boundary is possible and preferable to upstream loss. The deterministic `event_id` supports future deduplication. Archives are the recovery/reprocessing source if ClickHouse is unavailable, while the bounded ingest channel applies backpressure.

Archive segments can be validated and reprocessed with the replay binary. It defaults to a read-only validation pass; add `--write` to batch normalized rows into ClickHouse. Replay snapshots segments in filename order, fails with file/line context on corrupt input, and never reads or advances the live Jetstream cursor. Stop ingestion or replay only completed/copied segments if the newest archive file is still being written. Replaying overlapping ranges may create duplicate physical rows, so use time bounds deliberately.

```bash
cargo run --bin replay -- --archive-dir /mnt/storage/bsky-observatory/archive
cargo run --bin replay -- --archive-dir /mnt/storage/bsky-observatory/archive \
  --since-time-us 1789060000000000 --until-time-us 1789063600000000 --write
```

ClickHouse uses monthly `MergeTree` partitions, time/kind/actor ordering, Zstd text/evidence/record compression, arrays for URLs/domains, and skip indexes. Raw segments follow `ARCHIVE_RETENTION_DAYS` (zero disables pruning). Migration 005 removes automatic expiry from normalized events and identity history. Generic record JSON is compact, valid JSON bounded to 64 KiB per event; nested ATProto blob values, legacy blob values, data URIs, and inline byte fields are stripped before serialization. Deletes remain queryable by DID, collection, rkey, AT URI, operation, and observation timestamp without inventing record content.

## API

- `GET /api/stats` — event/post/like/follow/interaction rates
- `GET /api/trending/urls` and `/api/trending/domains`
- `GET /api/anomalies`, `/api/clusters`, `/api/clusters/{id}`
- `GET /api/accounts/{did}` — rolling activity and automation evidence
- `GET /api/identities?dids=did:plc:one,did:plc:two` — batch DID-to-handle lookup (up to 100)
- `GET /api/storage` — archive, ClickHouse/derived sizes and observed growth projections
- `GET /api/system` — process/cgroup memory, load, uptime, array capacity, and per-table ClickHouse compression/row/part health
- `GET /api/system/history` — bounded 15-second samples for 24-hour dashboard charts (process-local; resets on restart)
- `GET /metrics` — Prometheus exposition
- `GET /healthz` — process liveness
- `GET /readyz` — readiness, including a ClickHouse query. Collector roles also require an archive checkpoint and a successful event insert within the last two minutes

Scores describe observed evidence (`automation`, coordination, shared-target, timing, and content similarity); they do not label accounts as bots. Cluster evidence includes participants, timing, shared targets, URLs/domains, and sample event IDs.

Jetstream identity events persist handle observations in ClickHouse. The identity
service tails these into its durable cache every two seconds. Known handles never
expire or trigger refresh lookups. API reads are batched; only missing mappings
enter a prioritised queue, with background capacity reserved for the observed-account
backlog. Bluesky profile batches have a protocol-native DID-document fallback.
Event-derived handles are display metadata, not independent authentication proofs.

## Configuration and verification

The detailed in-memory analysis queue is independently bounded by
`HOT_DETAIL_RETENTION_SECONDS` (default one hour) and `HOT_DETAIL_MAX_EVENTS`
(default 250,000); the smaller bound wins. Compact per-second counters preserve
configured rate windows through 24 hours. Full normalized events remain in
ClickHouse and raw payloads remain in the compressed archive. Prometheus exposes
the current queue size as `observatory_hot_detail_events`.

Weighted account-community snapshots are built from retained interactions outside
the request path. `COMMUNITY_WINDOWS_SECONDS`, `COMMUNITY_EVENT_TYPES`, and
`COMMUNITY_MIN_EDGE_WEIGHT` select the graph inputs. Input rows, nodes, and edges
have independent hard bounds; `COMMUNITY_INTERVAL_SECONDS` controls refreshes.
The deterministic label-propagation result, memberships, internal graph edges,
and cross-community bridges are persisted in ClickHouse for historical comparison.

Identity enrichment is asynchronous. Durable jobs live on the storage array at
`DATA_DIR/identity-queue` (or `IDENTITY_QUEUE_DIR`), use leased restart recovery,
and are inspectable at `GET /api/identity-queue?limit=25&offset=0`. Queue state is
stored in an embedded SQLite database using WAL mode, so claims, summaries, and
pagination are indexed and retained history is not loaded into application memory.
On first startup, legacy per-job JSON files are imported transactionally and left
in `legacy-json-migration-backup/` as a recovery copy; later startups are
idempotent. Backfill jobs and repository/association cursor checkpoints use the
same SQLite WAL control plane, including leases, dependencies, counters, retries,
and errors. Active queue code never writes per-job JSON files.
The standalone service uses one batched worker; `IDENTITY_REQUESTS_PER_SECOND`
controls the shared upstream budget. Missing identities cool down for 24 hours.
The legacy `all` role still supports `IDENTITY_WORKER_CONCURRENCY` and
`IDENTITY_NEGATIVE_TTL_SECONDS`. Identity API misses return immediately and
queue work rather than putting public-network latency on API or firehose paths.

Copy `.env.example`; all options are shown by `cargo run -- --help`. Analysis defaults are 1m/5m/1h/24h windows and a 30-second coordination interval.
When ingestion is catching up, coordination detection yields after
`ANALYSIS_MAX_LAG_SECONDS` (10 seconds by default) while archival, ClickHouse
storage, counters, and SSE delivery continue. Current upstream lag is exported as
`observatory_jetstream_lag_milliseconds`.

```bash
cargo test
docker compose config
docker compose logs -f observatory
curl -s localhost:3000/api/storage
curl -fsS localhost:3000/readyz
```

`fixtures/synthetic.jsonl` covers organic conversation, regular high-volume activity, synchronized reposts, normalized duplicate spam, and URL amplification. Tests cover parsing, normalization/fingerprints, archive/cursor behavior, coordination scoring, organic-burst resistance, and storage serialization.

System scope is explicit in the API: load, CPU utilization, and machine uptime are container-visible host kernel values; process and cgroup CPU percentages are sampled from their respective cumulative counters. Memory includes both this process and its cgroup where available, and array capacity is measured on the archive bind mount. ClickHouse reports active rows/parts and compressed versus uncompressed bytes per table, plus pending mutations, active queries, and server errors since restart.

## Account and relationship backfill

The optional `backfill_account` CLI reads one public repository through its PDS
using `describeRepo` and paginated `listRecords`. It normalizes every collection,
removes blob values, preserves valid record `createdAt` timestamps, and skips AT
URIs already in ClickHouse.

`backfill_associations` is a deliberately account-scoped second stage. It reads
only post URIs already retained for the selected DID, then queries the fixed
public Bluesky AppView for paginated likes, reposters and quotes plus a depth-one
thread view. It never crawls the repositories of interacting accounts. Progress
is atomically checkpointed on disk and deterministic event IDs make restarts
idempotent.

```bash
cargo run --release --bin backfill_associations -- \
  --did did:plc:example \
  --checkpoint /mnt/storage/bsky-observatory/backfill/example-associations.json
```

AppView's `getPostThread` response is not cursor-paginated. Consequently reply
coverage is bounded to the direct replies returned by a depth-one request and
must not be interpreted as an exhaustive reply history. `getRepostedBy` does
not expose the repost event timestamp, so those derived observations use the
time they were observed. Likes preserve `createdAt` (or `indexedAt`), while
quotes and replies preserve the post record's `createdAt` when valid. Media and
blob data are never retained.

## MVP boundaries

Hot state is process-local and rebuilds from new traffic; detections persist in ClickHouse. Growth rates are measured from the process-start disk-size baseline, so they read zero until new durable bytes arrive and reset after restart. Exact, normalized, and SimHash fingerprints are stored, while initial cluster generation uses repeated targets, normalized content and domains in temporal windows. Natural next steps are SimHash locality buckets, richer graph/community analysis, ClickHouse materialized rollups, and authentication. Semantic analysis should remain optional and limited to flagged/trending content.
