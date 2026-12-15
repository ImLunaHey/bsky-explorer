//! Persistent five-minute observations. Only a complete day of live samples
//! can be used to estimate remaining capacity.
use crate::{archive::Archive, storage::Storage};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::Path;

const KEY: &str = "capacity:history:v1";
const DAY: i64 = 86_400;
const GAP: i64 = 900;

#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct Sample {
    at: i64,
    bytes: u64,
    free: u64,
    live: bool,
}

#[derive(Clone, Default)]
pub struct Estimate {
    pub at: i64,
    pub change: Option<i64>,
    pub pool_change: Option<i64>,
    pub status: &'static str,
}

fn estimate(samples: &[Sample]) -> Estimate {
    let Some(last) = samples.last() else {
        return Estimate::default();
    };
    let mut result = Estimate {
        at: last.at,
        status: if last.live {
            "measuring"
        } else {
            "catch_up_or_offline"
        },
        ..Default::default()
    };
    let Some(index) = samples.iter().rposition(|s| last.at - s.at >= DAY) else {
        return result;
    };
    let first = samples[index];
    if last.at - first.at > DAY + GAP {
        return result;
    }
    result.change = Some(last.bytes as i64 - first.bytes as i64);
    result.pool_change = Some(first.free as i64 - last.free as i64);
    if last.live {
        result.status = if samples[index..].iter().all(|s| s.live)
            && samples[index..]
                .windows(2)
                .all(|w| (1..=GAP).contains(&(w[1].at - w[0].at)))
        {
            "ready"
        } else {
            "incomplete_day"
        };
    }
    result
}

pub async fn observe(storage: &Storage, root: &Path, raw: u64) -> Result<Estimate> {
    let mut samples: Vec<Sample> = match storage.snapshot(KEY).await? {
        Some(value) => serde_json::from_str(&value)?,
        None => vec![],
    };
    let bytes = storage.bytes().await?.saturating_add(raw);
    let free = fs2::available_space(root)?;
    let at = chrono::Utc::now().timestamp();
    let live = Archive::cursor(root).is_some_and(|t| (-10..=120).contains(&(at - t / 1_000_000)));
    samples.retain(|s| s.at >= at - DAY - GAP && s.at < at);
    samples.push(Sample {
        at,
        bytes,
        free,
        live,
    });
    storage
        .save_snapshot(KEY, &serde_json::to_string(&samples)?)
        .await?;
    Ok(estimate(&samples))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn daily_deltas_are_signed_and_only_continuous_live_days_project() {
        let mut samples: Vec<_> = (0..=288)
            .map(|i| Sample {
                at: i * 300,
                bytes: 1000 - i as u64,
                free: 2000 - i as u64,
                live: true,
            })
            .collect();
        assert!(estimate(&samples[..288]).change.is_none());
        let r = estimate(&samples);
        assert_eq!(
            (r.change, r.pool_change, r.status),
            (Some(-288), Some(288), "ready")
        );
        samples[15].live = false;
        assert_eq!(estimate(&samples).status, "incomplete_day");
        samples.drain(10..30);
        assert_eq!(estimate(&samples).status, "incomplete_day");
        samples.last_mut().unwrap().live = false;
        assert_eq!(estimate(&samples).status, "catch_up_or_offline");
    }
}
