//! Non-overlapping UTC samples. A link is repeated co-activity, not a follow edge.
use super::*;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::PathBuf,
    time::Duration,
};
use tokio::sync::RwLock;

const WINDOW: i64 = 21600;
const WINDOWS: i64 = 28;
static HISTORY: RwLock<BTreeMap<i64, Window>> = RwLock::const_new(BTreeMap::new());

#[derive(Serialize, Deserialize, Clone)]
struct Window {
    start: i64,
    end: i64,
    minutes: u64,
    edges: Vec<Edge>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Edge {
    a: String,
    b: String,
    kind: String,
    count: u16,
    first: i64,
    last: i64,
    example: String,
}
#[derive(Row, Deserialize)]
struct Actor {
    actor: String,
    events: Vec<(i64, String)>,
}

#[derive(Default)]
struct Matches {
    count: u16,
    first: i64,
    last: i64,
    example: usize,
}

fn links(actors: Vec<Actor>, kind: &str) -> Vec<Edge> {
    let mut targets: HashMap<&str, Vec<(usize, i64)>> = HashMap::new();
    for (id, actor) in actors.iter().enumerate() {
        let mut seen = HashSet::new();
        for (ts, target) in &actor.events {
            if seen.insert(target) {
                targets
                    .entry(target)
                    .or_default()
                    .push((id, ts / 1_000_000));
            }
        }
    }
    let mut pairs: HashMap<(usize, usize), Matches> = HashMap::new();
    let mut names = vec![];
    for (target, users) in targets {
        // Avoid quadratic expansion for viral posts and commonly followed profiles.
        if !(2..=32).contains(&users.len()) {
            continue;
        }
        let index = names.len();
        names.push(target);
        for (i, &(a, t)) in users.iter().enumerate() {
            for &(b, u) in &users[i + 1..] {
                if (t - u).abs() > 120 {
                    continue;
                }
                let m = pairs.entry((a, b)).or_default();
                let at = t.max(u);
                if m.count == 0 || at < m.first {
                    m.first = at
                }
                if at > m.last || (at == m.last && target < names[m.example]) {
                    m.last = at;
                    m.example = index;
                }
                m.count += 1;
            }
        }
    }
    let mut ranked: Vec<_> = pairs
        .into_iter()
        .filter(|(_, m)| m.count >= 3 && m.last - m.first >= 30)
        .collect();
    ranked.sort_unstable_by_key(|(key, m)| (std::cmp::Reverse(m.count), *key));
    ranked
        .into_iter()
        .take(1000)
        .map(|((a, b), m)| Edge {
            a: actors[a].actor.clone(),
            b: actors[b].actor.clone(),
            kind: kind.into(),
            count: m.count,
            first: m.first,
            last: m.last,
            example: names[m.example].into(),
        })
        .collect()
}

impl Storage {
    async fn network_window(&self, start: i64, end: i64) -> Result<Window> {
        let client = self
            .client
            .clone()
            .with_option("max_execution_time", "15")
            .with_option("max_threads", "1")
            .with_option("max_memory_usage", "600000000");
        let mut window = Window {
            start,
            end,
            minutes: 0,
            edges: vec![],
        };
        // Minute coverage only indicates that some data was observed.
        window.minutes=client.query("SELECT uniqExact(intDiv(time_us,60000000)) FROM events
            PREWHERE toDate(timestamp) BETWEEN toDate(toDateTime(?, 'UTC')) AND toDate(toDateTime(?, 'UTC'))
            AND kind='follow' WHERE time_us>=? AND time_us<?")
            .bind(start).bind(end-1).bind(start*1_000_000).bind(end*1_000_000).fetch_one::<u64>().await?;
        if window.minutes > 0 {
            for (kind, prefix) in [("follow", "did:"), ("repost", "at://")] {
                let actors=client.query("SELECT toString(actor_did) AS actor, groupArraySorted(256)((time_us,toString(target))) AS events
                    FROM events PREWHERE toDate(timestamp) BETWEEN toDate(toDateTime(?, 'UTC')) AND toDate(toDateTime(?, 'UTC')) AND kind=?
                    WHERE time_us >= ? AND time_us < ? AND operation='create' AND startsWith(target,?) AND actor_did!=''
                    GROUP BY actor HAVING count()>=5 ORDER BY count() DESC,actor LIMIT 3000")
                    .bind(start).bind(end-1).bind(kind).bind(start*1_000_000).bind(end*1_000_000).bind(prefix).fetch_all::<Actor>().await?;
                window
                    .edges
                    .extend(tokio::task::spawn_blocking(move || links(actors, kind)).await?);
            }
        }
        Ok(window)
    }
}
pub async fn history() -> serde_json::Value {
    let windows = HISTORY.read().await;
    serde_json::json!({"windows":windows.values().collect::<Vec<_>>(),"capacity":WINDOWS})
}

pub async fn refresh(storage: Storage, root: PathBuf) {
    loop {
        if let Some(cursor) = crate::archive::Archive::cursor(&root) {
            let through = (cursor / 60_000_000) * 60;
            let latest = (through - 1).div_euclid(WINDOW) * WINDOW;
            let earliest = latest - (WINDOWS - 1) * WINDOW;
            HISTORY
                .write()
                .await
                .retain(|&t, _| t >= earliest && t <= latest);
            for i in 0..WINDOWS {
                let start = latest - i * WINDOW;
                let end = through.min(start + WINDOW);
                if HISTORY
                    .read()
                    .await
                    .get(&start)
                    .is_some_and(|w| w.end == end)
                {
                    continue;
                }
                let key = format!("network:v1:{}", (start / WINDOW) % WINDOWS);
                if let Ok(Some(payload)) = storage.snapshot(&key).await
                    && let Ok(w) = serde_json::from_str::<Window>(&payload)
                    && w.start == start
                    && w.end == end
                {
                    HISTORY.write().await.insert(start, w);
                    continue;
                }
                match storage.network_window(start, end).await {
                    Ok(w) => {
                        if end == start + WINDOW
                            && let Err(error) = storage
                                .save_snapshot(
                                    &key,
                                    &serde_json::to_string(&w).expect("network window"),
                                )
                                .await
                        {
                            tracing::warn!(%error,"Network snapshot could not be persisted");
                        }
                        HISTORY.write().await.insert(start, w);
                    }
                    Err(error) => tracing::warn!(%error,start,"Network window unavailable"),
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
        tokio::time::sleep(Duration::from_secs(600)).await;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn actor(id: usize, offset: i64, step: i64) -> Actor {
        Actor {
            actor: id.to_string(),
            events: (0..5)
                .map(|i| ((offset + i * step) * 1000000, format!("target{i}")))
                .collect(),
        }
    }
    #[test]
    fn links_are_not_limited_to_eight_accounts() {
        let edges = links((0..12).map(|i| actor(i, i as i64, 10)).collect(), "follow");
        assert_eq!(edges.len(), 66);
        assert_eq!(edges[0].count, 5);
    }
    #[test]
    fn suppresses_bulk_late_duplicate_and_viral_matches() {
        assert!(links(vec![actor(0, 1, 1), actor(1, 5, 1)], "follow").is_empty());
        assert!(links(vec![actor(0, 1, 10), actor(1, 122, 10)], "repost").is_empty());
        assert!(links((0..33).map(|i| actor(i, 1, 20)).collect(), "follow").is_empty());
        let mut a = actor(0, 1, 20);
        a.events.iter_mut().for_each(|e| e.1 = "target1".into());
        assert!(links(vec![a, actor(1, 5, 20)], "follow").is_empty());
    }
}
