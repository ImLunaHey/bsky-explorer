//! Independent derived-data worker. No ingestion cursor, no remote lookups.
use anyhow::Result;
use bsky_observatory::{
    config::Config,
    storage::{
        Storage,
        follow_resolution::{Cursor, FollowTotals, RepairState},
    },
};
use clap::Parser;
#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();
    let cfg = Config::parse();
    let storage = Storage::new(
        &cfg.clickhouse_url,
        &cfg.clickhouse_database,
        &cfg.clickhouse_user,
        &cfg.clickhouse_password,
    );
    storage.ensure_community_schema().await?;
    let mut state: RepairState = storage
        .snapshot("follow-resolution:cursor")
        .await?
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let days = storage.follow_seed_days().await?;
    let mut retry_after = 0;
    loop {
        let result: Result<usize> = async {
            if state.live.time_us == 0 {
                state.live = Cursor {
                    time_us: chrono::Utc::now().timestamp_micros() - 600_000_000,
                    event_id: String::new(),
                };
            }
            let (cursor, live) = storage.repair_follow_batch(&state.live).await?;
            state.live = cursor;
            // Seed newest retained days first; the MVs capture every new insert.
            if let Some(day) = days.iter().find(|day| !state.seeded.contains(*day)) {
                storage.seed_follow_day(day).await?;
                state.seeded.insert(day.clone());
                tracing::info!(%day,"Indexed retained follow records");
            }
            let (cursor, history) = storage.repair_follow_batch(&state.history).await?;
            state.history = cursor;
            let now = chrono::Utc::now().timestamp();
            if now >= retry_after && !state.totals.is_some_and(|t| t.fresh(now)) {
                match storage.follow_resolution_totals().await {
                    Ok((indexed, attributed)) => {
                        state.totals = Some(FollowTotals {
                            indexed,
                            attributed,
                            measured_at: now,
                        });
                    }
                    Err(error) => {
                        retry_after = now + 60;
                        tracing::warn!(%error, "Keeping last successful attribution counts");
                    }
                }
            }
            storage
                .save_snapshot("follow-resolution:cursor", &serde_json::to_string(&state)?)
                .await?;
            if let Some(totals) = state.totals {
                let status = serde_json::json!({
                    "updated_at": now, "totals_measured_at": totals.measured_at,
                    "seed_remaining_days": days.len().saturating_sub(state.seeded.len()),
                    "indexed_deletions": totals.indexed, "attributed": totals.attributed,
                    "unattributed": totals.indexed.saturating_sub(totals.attributed),
                    "losses_complete": false, "status": "running"
                });
                storage
                    .save_snapshot("follow-resolution:status", &status.to_string())
                    .await?;
            }
            Ok(live + history)
        }
        .await;
        match result {
            Ok(repaired) => {
                std::fs::write(
                    "/tmp/follow-ready",
                    chrono::Utc::now().timestamp().to_string(),
                )?;
                if repaired > 0 {
                    tracing::info!(repaired, "Attributed unfollows");
                }
            }
            Err(error) => {
                tracing::warn!(%error,"Follow attribution will retry; original events unchanged")
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    }
}
