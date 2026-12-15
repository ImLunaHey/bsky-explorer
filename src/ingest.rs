use crate::{
    analysis::Analyzer,
    archive::Archive,
    config::Config,
    identity::{IdentityService, identity_from_value},
    metrics::Metrics,
    normalize::{envelope_time_us, normalize_commit},
    storage::Storage,
};
use anyhow::{Context, Result};
use futures_util::StreamExt;
use std::{sync::Arc, time::Duration};
use tokio::{sync::mpsc, time::sleep};
use tokio_tungstenite::{connect_async, tungstenite::Message};

pub async fn run(
    cfg: Config,
    storage: Storage,
    analysis: Analyzer,
    metrics: Arc<Metrics>,
    identities: IdentityService,
) -> Result<()> {
    let (tx, mut rx) = mpsc::channel(20_000);
    let st = storage.clone();
    let writes = metrics.clone();
    let interval = cfg.flush_interval();
    let batch_size = cfg.batch_size;
    tokio::spawn(async move {
        let mut batch = Vec::with_capacity(batch_size);
        let mut flush_tick = tokio::time::interval(interval);
        flush_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let flush_due = tokio::select! {
                item = rx.recv() => match item {
                    Some(e) => { batch.push(e); false },
                    None => {
                        persist_batch(&st, &mut batch, &writes).await;
                        break;
                    }
                },
                _ = flush_tick.tick() => true,
            };
            if batch.len() >= batch_size || (flush_due && !batch.is_empty()) {
                // Retrying this same bounded batch applies backpressure during an outage
                // instead of accumulating an unbounded in-process backlog.
                persist_batch(&st, &mut batch, &writes).await;
            }
        }
    });
    loop {
        let mut url = cfg.jetstream_url.clone();
        if let Some(cursor) = Archive::cursor(&cfg.data_dir) {
            url.push_str(if url.contains('?') { "&" } else { "?" });
            url.push_str(&format!("cursor={cursor}"));
        }
        let started = std::time::Instant::now();
        let result = consume(&url, &cfg, &tx, &storage, &analysis, &metrics, &identities).await;
        let elapsed_secs = started.elapsed().as_secs();
        let lag_ms = metrics.jetstream_lag_milliseconds.get();
        match result {
            Ok(()) => tracing::warn!(elapsed_secs, lag_ms, "Jetstream closed"),
            Err(e) => tracing::warn!(error=%e, elapsed_secs, lag_ms, "Jetstream disconnected"),
        };
        metrics.connected.set(0);
        sleep(std::time::Duration::from_secs(2)).await;
    }
}

async fn persist_batch(
    storage: &Storage,
    batch: &mut Vec<crate::model::NormalizedEvent>,
    metrics: &Metrics,
) {
    while !batch.is_empty() {
        match storage.insert_events(batch).await {
            Ok(()) => {
                metrics.record_insert();
                batch.clear();
            }
            Err(error) => {
                tracing::error!(%error, events = batch.len(), "ClickHouse insert failed; retrying");
                sleep(std::time::Duration::from_secs(2)).await;
            }
        }
    }
}
async fn consume(
    url: &str,
    cfg: &Config,
    tx: &mpsc::Sender<crate::model::NormalizedEvent>,
    storage: &Storage,
    analysis: &Analyzer,
    metrics: &Metrics,
    identities: &IdentityService,
) -> Result<()> {
    let (ws, _) = tokio::time::timeout(Duration::from_secs(20), connect_async(url))
        .await
        .context("Jetstream handshake timed out")?
        .context("connect Jetstream")?;
    metrics.connected.set(1);
    // Preserve the configured retention pass on connect, without making
    // the writer wait for directory I/O or stacking scans on reconnect.
    static PRUNE: tokio::sync::Mutex<Option<std::time::Instant>> =
        tokio::sync::Mutex::const_new(None);
    if cfg.archive_retention_days > 0
        && let Ok(mut last) = PRUNE.try_lock()
        && last.is_none_or(|t| t.elapsed() >= Duration::from_secs(3600))
    {
        let dir = cfg.data_dir.clone();
        let days = cfg.archive_retention_days;
        tokio::task::spawn_blocking(move || {
            *last = Some(std::time::Instant::now());
            if let Err(error) = Archive::prune(dir, days) {
                tracing::warn!(%error, "archive retention pass failed");
            }
        });
    }
    let (_, mut read) = ws.split();
    let (archive_tx, mut archive_rx) = mpsc::channel::<(i64, Vec<u8>)>(20_000);
    let archive_dir = cfg.data_dir.clone();
    let segment_mib = cfg.archive_segment_mib;
    let checkpoints = metrics.clone();
    let archive_task = tokio::task::spawn_blocking(move || -> Result<()> {
        let mut archive = Archive::open(&archive_dir, segment_mib)?;
        while let Some((time_us, raw)) = archive_rx.blocking_recv() {
            if archive.append_validated(time_us, &raw)? {
                checkpoints.record_checkpoint();
            }
        }
        archive.checkpoint()
    });
    // Always drain the queue and commit its final cursor before reconnecting,
    // including on a socket error or timeout.
    let result: Result<()> = async {
        let mut processed_since_yield = 0_u16;
        while let Some(raw) = next_payload(&mut read, Duration::from_secs(60)).await? {
            // Archive every valid Jetstream JSON message before interpretation. This keeps
            // unknown event kinds replayable as support is added in future versions.
            let envelope = match serde_json::from_slice::<serde_json::Value>(&raw) {
                Ok(value) => value,
                Err(error) => {
                    tracing::warn!(%error, "invalid Jetstream JSON");
                    continue;
                }
            };
            let time_us = match envelope_time_us(&envelope) {
                Ok(t) => t,
                Err(e) => {
                    tracing::warn!(error=%e, "bad Jetstream envelope");
                    continue;
                }
            };
            archive_tx
                .send((time_us, raw))
                .await
                .context("archive worker stopped")?;
            match identity_from_value(&envelope) {
                Ok(Some(identity)) => {
                    if let Err(error) = identities.observe(identity).await {
                        tracing::error!(%error, "persist Jetstream identity update");
                    }
                    continue;
                }
                Ok(None) => {}
                Err(error) => {
                    tracing::warn!(%error, "bad Jetstream identity event");
                    continue;
                }
            }
            let event = match normalize_commit(&envelope) {
                Ok(Some(e)) => e,
                Ok(None) => continue,
                Err(e) => {
                    tracing::warn!(error=%e,"bad event");
                    continue;
                }
            };
            metrics.event(&event.kind);
            let lag_us = chrono::Utc::now()
                .timestamp_micros()
                .saturating_sub(event.time_us);
            metrics
                .jetstream_lag_milliseconds
                .set(lag_us.saturating_div(1_000));
            if !should_run_detection(lag_us, cfg.analysis_max_lag_seconds) {
                // Prioritize durable catch-up after downtime. Running pairwise
                // coordination analysis over stale backlog would delay the live
                // stream further; replay can analyze it later.
                analysis.observe_without_detection(event.clone());
            } else if let Some(d) = analysis.observe(event.clone())
                && let Err(e) = storage.insert_detection(&d).await
            {
                tracing::error!(error=%e,"persist detection")
            }
            tx.send(event).await.context("storage worker stopped")?;
            processed_since_yield += 1;
            if processed_since_yield >= 128 {
                processed_since_yield = 0;
                metrics
                    .hot_detail_events
                    .set(analysis.retained_event_count() as i64);
                tokio::task::yield_now().await;
            }
        }
        Ok(())
    }
    .await;
    drop(read);
    metrics.connected.set(0);
    drop(archive_tx);
    archive_task.await.context("archive worker panicked")??;
    result
}

// Apply the deadline only to upstream reads. Local backpressure must not
// trigger a reconnect, and control frames must not mask a silent data feed.
async fn next_payload(
    stream: &mut (
             impl futures_util::Stream<Item = tokio_tungstenite::tungstenite::Result<Message>> + Unpin
         ),
    idle: Duration,
) -> Result<Option<Vec<u8>>> {
    tokio::time::timeout(idle, async {
        while let Some(frame) = stream.next().await {
            match frame? {
                Message::Text(s) => return Ok(Some(s.as_bytes().to_vec())),
                Message::Binary(b) => return Ok(Some(b.to_vec())),
                Message::Close(_) => break,
                _ => continue,
            }
        }
        Ok(None)
    })
    .await
    .context("Jetstream data idle timeout")?
}

fn should_run_detection(lag_us: i64, max_lag_seconds: u64) -> bool {
    lag_us
        <= i64::try_from(max_lag_seconds)
            .unwrap_or(i64::MAX)
            .saturating_mul(1_000_000)
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;

    #[tokio::test]
    async fn silent_feed_times_out_even_after_control_frames() {
        let mut socket = stream::iter([Ok(Message::Ping(vec![].into()))]).chain(stream::pending());
        let err = next_payload(&mut socket, Duration::from_millis(10))
            .await
            .unwrap_err();
        assert!(err.to_string().contains("idle timeout"));
    }

    #[tokio::test]
    async fn reads_data_and_stops_on_close() {
        let mut socket = stream::iter([
            Ok(Message::Pong(vec![].into())),
            Ok(Message::Text("hello".into())),
            Ok(Message::Close(None)),
        ]);
        assert_eq!(
            next_payload(&mut socket, Duration::from_secs(1))
                .await
                .unwrap()
                .unwrap(),
            b"hello"
        );
        assert!(
            next_payload(&mut socket, Duration::from_secs(1))
                .await
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn abrupt_disconnect_checkpoints_pending_archive_before_returning() {
        use clap::Parser;
        use futures_util::SinkExt;
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = Config::parse_from(["test"]);
        cfg.data_dir = dir.path().into();
        cfg.archive_retention_days = 0;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(socket).await.unwrap();
            ws.send(Message::Text(r#"{"kind":"unknown","time_us":42}"#.into()))
                .await
                .unwrap();
            // Drop TCP without a WebSocket close handshake.
        });
        let storage = Storage::new("http://127.0.0.1:1", "test", "default", "");
        let identities = IdentityService::new(
            storage.clone(),
            cfg.identity_profile_endpoint.clone(),
            10,
            Duration::from_secs(60),
            Duration::from_secs(60),
            1,
        );
        let (tx, _rx) = mpsc::channel(1);
        let metrics = Metrics::new().unwrap();
        let result = consume(
            &url,
            &cfg,
            &tx,
            &storage,
            &Analyzer::new(60, 3, 5, 1),
            &metrics,
            &identities,
        )
        .await;
        server.await.unwrap();
        assert!(result.is_err());
        assert_eq!(metrics.connected.get(), 0);
        assert_eq!(Archive::cursor(dir.path()), Some(42));
    }

    #[test]
    fn coordination_detection_yields_to_live_catch_up() {
        assert!(should_run_detection(9_999_999, 10));
        assert!(should_run_detection(10_000_000, 10));
        assert!(!should_run_detection(10_000_001, 10));
        assert!(!should_run_detection(285_000_000, 10));
    }
}
