export type StorageStats = {
  growth_status?: string
  net_change_24h?: number | null
  array_change_24h?: number | null
  sampled_at?: number | null
  raw_archive_bytes: number
  clickhouse_bytes: number
  derived_bytes: number
  bytes_ingested_per_hour: number | null
  bytes_ingested_per_day: number | null
  projected_monthly_bytes: number | null
  projected_yearly_bytes: number | null
  storage_budget_bytes: number
  used_footprint_bytes: number
  remaining_allocation_bytes: number
  physical_available_bytes: number
  allocation_runway_days?: number
  allocation_runway_months?: number
  allocation_runway_years?: number
  physical_runway_days?: number
  physical_runway_months?: number
  physical_runway_years?: number
  limiting_factor:
    'observatory_allocation' | 'physical_array' | 'growth_unavailable'
}
export type SystemStats = {
  scope_note: string
  runtime: {
    process_uptime_seconds: number
    process_resident_memory_bytes: number
    container_memory_used_bytes?: number
    container_memory_limit_bytes?: number
    process_cpu_utilization_percent?: number
    container_cpu_utilization_percent?: number
    host_cpu_utilization_percent?: number
    host_load_average?: number[]
    host_uptime_seconds?: number
  }
  storage_array: {
    path: string
    total_bytes: number
    available_bytes: number
    used_bytes: number
  }
  clickhouse?: {
    tables: {
      table: string
      rows: number
      active_parts: number
      compressed_bytes: number
      uncompressed_bytes: number
    }[]
    pending_mutations: number
    errors_since_restart: number
    active_queries: number
  }
  clickhouse_error?: string
}
export type SystemSample = {
  timestamp: number
  events_per_second: number
  posts_per_second: number
  interactions_per_second: number
  process_resident_memory_bytes: number
  container_memory_used_bytes?: number
  clickhouse_rows?: number
  clickhouse_compressed_bytes?: number
  process_cpu_utilization_percent?: number
  container_cpu_utilization_percent?: number
  host_cpu_utilization_percent?: number
}
export type Identity = {
  did: string
  handle?: string | null
  observed_at: string
  source: string
}
