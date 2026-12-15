//! Bounded, read-only screen for repeated shared actions. Never assigns bot labels.
use super::*;
use std::collections::{HashMap, HashSet};

#[derive(Row, Deserialize)]
struct Actor {
    actor: String,
    events: Vec<(i64, String)>,
}
#[derive(Serialize)]
pub struct Report {
    pub start: i64,
    pub end: i64,
    pub generated_at: i64,
    pub samples: usize,
    pub excerpts: HashMap<String, String>,
    pub groups: Vec<Group>,
    pub regular: Vec<Cadence>,
}
#[derive(Serialize)]
pub struct Group {
    pub kind: String,
    pub members: Vec<String>,
    pub targets: Vec<String>,
    pub times: Vec<Vec<i64>>,
    pub median_spread_ms: i64,
}
#[derive(Serialize)]
pub struct Cadence {
    pub kind: String,
    pub actor: String,
    pub targets: Vec<String>,
    pub times: Vec<i64>,
    pub median_ms: i64,
    pub regular_percent: usize,
    pub distinct: usize,
}
fn median(mut xs: Vec<i64>) -> i64 {
    xs.sort_unstable();
    xs[xs.len() / 2]
}

impl Report {
    fn screen(&mut self, kind: &str, actors: Vec<Actor>) {
        self.samples += actors.len();
        let mut by_target: HashMap<&str, Vec<(usize, i64)>> = HashMap::new();
        for (i, a) in actors.iter().enumerate() {
            let mut seen = HashSet::new();
            let mut times = vec![];
            let mut targets = vec![];
            for (us, target) in &a.events {
                if !seen.insert(target) {
                    continue;
                }
                let ms = us / 1000;
                times.push(ms);
                targets.push(target);
                by_target.entry(target).or_default().push((i, ms));
            }
            if times.len() >= 30 && times.last().unwrap() - times[0] >= 300_000 {
                let intervals = times.windows(2).map(|p| p[1] - p[0]).collect::<Vec<_>>();
                let mid = median(intervals.clone());
                let share = 100
                    * intervals
                        .iter()
                        .filter(|&&d| (d - mid).abs() * 10 <= mid)
                        .count()
                    / intervals.len();
                if mid >= 1000 && share >= 50 {
                    self.regular.push(Cadence {
                        kind: kind.into(),
                        actor: a.actor.clone(),
                        targets: targets.into_iter().cloned().collect(),
                        distinct: seen.len(),
                        times,
                        median_ms: mid,
                        regular_percent: share,
                    });
                }
            }
        }
        // Count each distinct shared target once. Ignore popular targets to
        // bound pair expansion and reduce incidental matches on viral posts.
        let mut pairs: HashMap<(usize, usize), u16> = HashMap::new();
        for users in by_target.values().filter(|v| v.len() <= 16) {
            for (index, &(a, x)) in users.iter().enumerate() {
                for &(b, y) in &users[index + 1..] {
                    if (x - y).abs() <= 120_000 {
                        *pairs.entry((a, b)).or_default() += 1;
                    }
                }
            }
        }
        let mut edges: Vec<_> = pairs.into_iter().filter(|(_, n)| *n >= 5).collect();
        edges.sort_unstable_by_key(|(pair, n)| (std::cmp::Reverse(*n), *pair));
        let mut included = HashSet::new();
        let mut groups = vec![];
        for ((a, b), _) in edges.into_iter().take(500) {
            if included.contains(&(a, b)) {
                continue;
            }
            let mut common = vec![];
            let mut extras: HashMap<usize, usize> = HashMap::new();
            let mut seen = HashSet::new();
            for (_, target) in &actors[a].events {
                if !seen.insert(target) {
                    continue;
                }
                let users = &by_target[target.as_str()];
                if users.len() > 16 {
                    continue;
                }
                let Some(&(_, tb)) = users.iter().find(|(i, _)| *i == b) else {
                    continue;
                };
                let ta = users.iter().find(|(i, _)| *i == a).unwrap().1;
                if (ta - tb).abs() > 120_000 {
                    continue;
                }
                let nearby: HashMap<_, _> = users
                    .iter()
                    .copied()
                    .filter(|(_, t)| (*t - ta).abs() <= 120_000 && (*t - tb).abs() <= 120_000)
                    .collect();
                for &i in nearby.keys().filter(|&&i| i != a && i != b) {
                    *extras.entry(i).or_default() += 1;
                }
                common.push((target, nearby));
            }
            let mut candidates: Vec<_> = extras.into_iter().filter(|(_, n)| *n >= 5).collect();
            candidates.sort_unstable_by_key(|(i, n)| (std::cmp::Reverse(*n), *i));
            let mut ids = vec![a, b];
            for (i, _) in candidates.into_iter().take(6) {
                let keep = |row: &(&String, HashMap<usize, i64>)| {
                    row.1
                        .get(&i)
                        .is_some_and(|t| ids.iter().all(|id| (*t - row.1[id]).abs() <= 120_000))
                };
                if common.iter().filter(|r| keep(r)).count() >= 5 {
                    common.retain(keep);
                    ids.push(i);
                }
            }
            if ids.len() < 3 {
                continue;
            }
            ids.sort_unstable();
            for &x in &ids {
                for &y in &ids {
                    included.insert((x, y));
                }
            }
            let times: Vec<Vec<_>> = common
                .iter()
                .map(|(_, map)| ids.iter().map(|i| map[i]).collect())
                .collect();
            let spreads = times
                .iter()
                .map(|ts| ts.iter().max().unwrap() - ts.iter().min().unwrap())
                .collect();
            groups.push(Group {
                kind: kind.into(),
                members: ids.iter().map(|&i| actors[i].actor.clone()).collect(),
                targets: common.iter().map(|(t, _)| (*t).clone()).collect(),
                times,
                median_spread_ms: median(spreads),
            });
            if groups.len() == 30 {
                break;
            }
        }
        self.groups.extend(groups);
    }
}

impl Storage {
    pub async fn investigations(&self, end: i64) -> Result<Report> {
        let mut report = Report {
            start: end - 21600,
            end,
            generated_at: Utc::now().timestamp(),
            samples: 0,
            excerpts: HashMap::new(),
            groups: vec![],
            regular: vec![],
        };
        let client = self
            .client
            .clone()
            .with_option("max_threads", "2")
            .with_option("max_execution_time", "10")
            .with_option("max_memory_usage", "650000000");
        for (kind, prefix) in [("follow", "did:"), ("repost", "at://")] {
            let actors=client.query("SELECT toString(actor_did) AS actor, groupArraySorted(256)((time_us,toString(target))) AS events
                FROM events PREWHERE toDate(timestamp) BETWEEN toDate(toDateTime(?, 'UTC')) AND toDate(toDateTime(?, 'UTC')) AND kind=?
                WHERE timestamp >= toDateTime(?, 'UTC') AND timestamp < toDateTime(?, 'UTC')
                AND operation='create' AND startsWith(target,?) AND actor_did!=''
                GROUP BY actor HAVING count()>=8 ORDER BY count() DESC,actor LIMIT 2500")
                .bind(report.start).bind(end).bind(kind).bind(report.start).bind(end).bind(prefix).fetch_all::<Actor>().await?;
            report = tokio::task::spawn_blocking(move || {
                report.screen(kind, actors);
                report
            })
            .await?;
        }
        report
            .groups
            .sort_by_key(|g| std::cmp::Reverse(g.targets.len() * g.members.len()));
        report
            .regular
            .sort_by_key(|c| std::cmp::Reverse((c.regular_percent, c.distinct)));
        report.regular.truncate(40);
        // Read one bounded batch from the archive. A missing post should
        // never trigger a remote lookup or a write from the dashboard.
        let mut uris = HashSet::new();
        for group in report.groups.iter().filter(|g| g.kind == "repost") {
            uris.extend(group.targets.iter().take(8).cloned());
        }
        for entry in report.regular.iter().filter(|a| a.kind == "repost") {
            uris.extend(entry.targets.iter().take(3).cloned());
        }
        if !uris.is_empty() {
            #[derive(Row, Deserialize)]
            struct Excerpt {
                uri: String,
                body: String,
            }
            let query = client
                .clone()
                .with_option("max_execution_time", "3")
                .with_option("max_threads", "1");
            let rows=query.query("SELECT at_uri AS uri, substringUTF8(argMax(text,time_us),1,280) AS body
                FROM events PREWHERE toDate(timestamp) BETWEEN toDate(toDateTime(?, 'UTC')) AND toDate(toDateTime(?, 'UTC'))
                AND kind IN ('post','reply','quote','delete') AND actor_did IN ? AND at_uri IN ? GROUP BY at_uri HAVING argMax(operation,time_us)!='delete' AND body!=''")
                .bind(report.start-86400).bind(end).bind(uris.iter().filter_map(|u|u.split('/').nth(2)).collect::<Vec<_>>()).bind(uris.into_iter().collect::<Vec<_>>()).fetch_all::<Excerpt>().await;
            match rows {
                Ok(rows) => report.excerpts = rows.into_iter().map(|e| (e.uri, e.body)).collect(),
                Err(error) => tracing::warn!(%error,"Post excerpts unavailable"),
            }
        }
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(n: usize) -> Actor {
        Actor {
            actor: format!("actor{n}"),
            events: (0..40)
                .map(|i| ((i * 10 + n as i64) * 1_000_000, format!("target{i}")))
                .collect(),
        }
    }
    fn report() -> Report {
        Report {
            start: 0,
            end: 0,
            generated_at: 0,
            samples: 0,
            excerpts: HashMap::new(),
            groups: vec![],
            regular: vec![],
        }
    }
    #[test]
    fn distinct_targets_and_timing_evidence() {
        let mut r = report();
        r.screen("follow", vec![sample(1), sample(2), sample(3), sample(400)]);
        assert_eq!(r.groups.len(), 1);
        assert_eq!(r.groups[0].members.len(), 3);
        assert_eq!(r.groups[0].targets.len(), 40);
        assert_eq!(r.groups[0].median_spread_ms, 2000);
        assert_eq!(r.regular[0].regular_percent, 100);
        assert_eq!(r.regular[0].targets.len(), r.regular[0].times.len());
        assert_eq!(r.regular[0].targets[12], "target12");
    }
    #[test]
    fn duplicates_and_popular_targets_are_not_network_evidence() {
        let mut r = report();
        r.screen("follow", (0..17).map(sample).collect());
        let mut duplicates: Vec<_> = (0..4).map(sample).collect();
        for a in &mut duplicates {
            for e in &mut a.events {
                e.1 = "x".into();
            }
        }
        r.screen("repost", duplicates);
        assert!(r.groups.is_empty());
    }
}
