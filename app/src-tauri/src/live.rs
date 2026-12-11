//! Live mode direct fetching (CISA KEV + RSS), run on the Rust side.
//!
//! Trust model: every response is untrusted. URLs come only from the
//! bundled `data/sources.json` (fixed https host allowlist), redirects are
//! never followed, timeouts and size caps bound every request, and the
//! frontend re-validates/sanitizes/dedupes everything with the exact same
//! `parseItem` gate as the GitHub feed before it is shown. This module only
//! fetches and transcribes; it makes no trust decisions.

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// Bundled source configuration — the fixed allowlist for Live fetching.
const SOURCES_JSON: &str = include_str!("../../../data/sources.json");

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const KEV_MAX_BYTES: usize = 8 * 1024 * 1024;
const RSS_MAX_BYTES: usize = 1 * 1024 * 1024;
const BASE_INTERVAL_SECS: u64 = 300; // 5 minutes
const MAX_BACKOFF_SECS: u64 = 1800;

static LIVE_ENABLED: AtomicBool = AtomicBool::new(false);
static LOOP_STARTED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Deserialize)]
struct SourceConfig {
    id: String,
    name: String,
    kind: String,
    url: String,
    enabled: Option<bool>,
    #[serde(rename = "lookbackDays")]
    lookback_days: Option<u64>,
    #[serde(rename = "maxItems")]
    max_items: Option<usize>,
}

#[derive(Deserialize)]
struct SourcesFile {
    sources: Vec<SourceConfig>,
}

struct LiveSources {
    sources: Vec<SourceConfig>,
    hosts: HashSet<String>,
}

fn live_sources() -> LiveSources {
    let parsed: SourcesFile = serde_json::from_str(SOURCES_JSON).unwrap_or(SourcesFile { sources: Vec::new() });
    let mut hosts = HashSet::new();
    let mut sources = Vec::new();
    for source in parsed.sources {
        if source.enabled == Some(false) || (source.kind != "kev" && source.kind != "rss") {
            continue;
        }
        if let Some(host) = url_host(&source.url) {
            hosts.insert(host);
            sources.push(source);
        }
    }
    LiveSources { sources, hosts }
}

/// Extract and validate an https host from a bundled source URL.
fn url_host(raw: &str) -> Option<String> {
    let rest = raw.strip_prefix("https://")?;
    let authority = rest.split('/').next()?;
    if authority.contains('@') || authority.contains(':') {
        return None; // no credentials, no explicit ports
    }
    let host = authority.to_ascii_lowercase();
    if host.is_empty() || !host.contains('.') {
        return None;
    }
    Some(host)
}

fn allowed_url(raw: &str, hosts: &HashSet<String>) -> bool {
    match url_host(raw) {
        Some(host) => hosts.contains(&host),
        None => false,
    }
}

fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("SecWeather/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

async fn fetch_capped(client: &reqwest::Client, url: &str, max_bytes: usize) -> Result<String, String> {
    let mut response = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    if let Some(len) = response.content_length() {
        if len > max_bytes as u64 {
            return Err("response too large".to_string());
        }
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if buf.len() + chunk.len() > max_bytes {
            return Err("response too large".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Jitter in [-30s, +30s] derived from the wall clock (no rng dependency).
fn jitter_secs() -> i64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as i64 + d.as_secs() as i64)
        .unwrap_or(0);
    (nanos % 61) - 30
}

fn backoff_secs(failures: u32) -> u64 {
    let shift = failures.saturating_sub(1).min(3);
    let base = BASE_INTERVAL_SECS.saturating_mul(1 << shift);
    (base.min(MAX_BACKOFF_SECS) as i64 + jitter_secs()).max(30) as u64
}

#[derive(Default)]
struct FetchState {
    failures: HashMap<String, u32>,
    next_attempt_ms: HashMap<String, i64>,
}

async fn fetch_all(client: &reqwest::Client, live: &LiveSources, state: &mut FetchState, force: bool) -> Vec<Value> {
    let mut items: Vec<Value> = Vec::new();
    let now = now_ms();
    for source in &live.sources {
        if !allowed_url(&source.url, &live.hosts) {
            continue;
        }
        if !force {
            if let Some(next) = state.next_attempt_ms.get(&source.id) {
                if *next > now {
                    continue;
                }
            }
        }
        let max_bytes = if source.kind == "kev" { KEV_MAX_BYTES } else { RSS_MAX_BYTES };
        let result = async {
            let text = fetch_capped(client, &source.url, max_bytes).await?;
            let parsed = if source.kind == "kev" {
                parse_kev(&text, source, now)
            } else {
                parse_rss(&text, source, now)
            };
            Ok::<Vec<Value>, String>(parsed)
        }
        .await;
        match result {
            Ok(mut parsed) => {
                state.failures.insert(source.id.clone(), 0);
                state.next_attempt_ms.remove(&source.id);
                items.append(&mut parsed);
            }
            Err(error) => {
                let failures = state.failures.entry(source.id.clone()).or_insert(0);
                *failures += 1;
                let wait = backoff_secs(*failures);
                state
                    .next_attempt_ms
                    .insert(source.id.clone(), now + (wait as i64) * 1000);
                eprintln!("live fetch failed for {}: {}", source.id, error);
            }
        }
    }
    items
}

async fn run_loop(app: AppHandle) {
    let client = http_client();
    let live = live_sources();
    let mut state = FetchState::default();
    while LIVE_ENABLED.load(Ordering::SeqCst) {
        let items = fetch_all(&client, &live, &mut state, false).await;
        if !items.is_empty() {
            let _ = app.emit("secweather://live-items", items);
        }
        // Sleep the base interval ± jitter, waking early if disabled.
        let target = (BASE_INTERVAL_SECS as i64 + jitter_secs()).max(30) as u64;
        let deadline = Instant::now() + Duration::from_secs(target);
        while LIVE_ENABLED.load(Ordering::SeqCst) && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    }
    LOOP_STARTED.store(false, Ordering::SeqCst);
}

/// Enable/disable the background loop. Enabling spawns it (once); the loop
/// fetches immediately, then every ~5 minutes. Disabling stops it at the
/// next wake-up check.
pub fn set_enabled(app: AppHandle, enabled: bool) {
    LIVE_ENABLED.store(enabled, Ordering::SeqCst);
    if enabled && !LOOP_STARTED.swap(true, Ordering::SeqCst) {
        tauri::async_runtime::spawn(async move {
            run_loop(app).await;
        });
    }
}

/// One-off fetch for the Refresh button (bypasses backoff).
pub async fn fetch_now() -> Vec<Value> {
    let client = http_client();
    let live = live_sources();
    let mut state = FetchState::default();
    fetch_all(&client, &live, &mut state, true).await
}

// ---------------------------------------------------------------------------
// Date helpers (no chrono dependency)

fn days_from_civil(y_in: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y_in - 1 } else { y_in };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z_in: i64) -> (i64, u32, u32) {
    let z = z_in + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn iso_from_ms(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    let hh = rem / 3_600_000;
    let mi = (rem % 3_600_000) / 60_000;
    let ss = (rem % 60_000) / 1000;
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mi:02}:{ss:02}.000Z")
}

fn parse_ymd(s: &str) -> Option<i64> {
    let mut parts = s.trim().split('-');
    let y: i64 = parts.next()?.parse().ok()?;
    let m: u32 = parts.next()?.parse().ok()?;
    let d: u32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some(days_from_civil(y, m as i64, d as i64) * 86_400_000)
}

fn parse_rfc3339(s: &str) -> Option<i64> {
    let (date, rest) = s.split_once('T')?;
    let base = parse_ymd(date)?;
    let (time, zone) = match rest.find(['Z', 'z', '+', '-']) {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "Z"),
    };
    let mut tparts = time.split(':');
    let hh: i64 = tparts.next()?.parse().ok()?;
    let mi: i64 = tparts.next()?.parse().ok()?;
    let ss: f64 = tparts.next().unwrap_or("0").parse().ok()?;
    let mut ms = base + ((hh * 3600 + mi * 60) as f64 + ss) as i64 * 1000;
    if zone != "Z" && zone != "z" && zone.len() >= 3 {
        let sign = if zone.starts_with('-') { -1 } else { 1 };
        let digits: String = zone[1..].chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() >= 3 {
            let (zh, zm) = digits.split_at(digits.len() - 2);
            if let (Ok(zhh), Ok(zmm)) = (zh.parse::<i64>(), zm.parse::<i64>()) {
                ms -= sign * (zhh * 3600 + zmm * 60) * 1000;
            }
        }
    }
    Some(ms)
}

fn parse_rfc822(s: &str) -> Option<i64> {
    let text = match s.split_once(',') {
        Some((_, rest)) => rest.trim(),
        None => s.trim(),
    };
    let mut tokens = text.split_whitespace();
    let day: u32 = tokens.next()?.parse().ok()?;
    let month_name = tokens.next()?;
    let month = match month_name.to_ascii_lowercase().as_str() {
        "jan" => 1, "feb" => 2, "mar" => 3, "apr" => 4, "may" => 5, "jun" => 6,
        "jul" => 7, "aug" => 8, "sep" => 9, "oct" => 10, "nov" => 11, "dec" => 12,
        _ => return None,
    };
    let year_raw: i64 = tokens.next()?.parse().ok()?;
    let year = if year_raw < 100 { 2000 + year_raw } else { year_raw };
    let time = tokens.next()?;
    let mut tparts = time.split(':');
    let hh: i64 = tparts.next()?.parse().ok()?;
    let mi: i64 = tparts.next()?.parse().ok()?;
    let ss: i64 = tparts.next().unwrap_or("0").parse().unwrap_or(0);
    let zone = tokens.next().unwrap_or("GMT");
    let mut ms = days_from_civil(year, month, day as i64) * 86_400_000
        + (hh * 3600 + mi * 60 + ss) * 1000;
    if zone.len() == 5 && (zone.starts_with('+') || zone.starts_with('-')) && zone[1..].chars().all(|c| c.is_ascii_digit()) {
        let sign = if zone.starts_with('-') { -1 } else { 1 };
        let zh: i64 = zone[1..3].parse().ok()?;
        let zm: i64 = zone[3..5].parse().ok()?;
        ms -= sign * (zh * 3600 + zm * 60) * 1000;
    }
    Some(ms)
}

fn parse_http_date(s: &str) -> Option<i64> {
    parse_rfc3339(s).or_else(|| parse_rfc822(s))
}

// ---------------------------------------------------------------------------
// Text helpers (mirroring the collector's sanitizers at transcription time;
// the frontend re-validates everything again with parseItem)

fn decode_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '&' {
            out.push(c);
            continue;
        }
        let mut entity = String::new();
        let mut terminated = false;
        for next in chars.by_ref() {
            if next == ';' {
                terminated = true;
                break;
            }
            entity.push(next);
            if entity.len() > 12 {
                break;
            }
        }
        if !terminated {
            out.push('&');
            out.push_str(&entity);
            continue;
        }
        let decoded = match entity.as_str() {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            "mdash" => Some('\u{2014}'),
            "ndash" => Some('\u{2013}'),
            "hellip" => Some('\u{2026}'),
            "lsquo" => Some('\u{2018}'),
            "rsquo" => Some('\u{2019}'),
            "ldquo" => Some('\u{201c}'),
            "rdquo" => Some('\u{201d}'),
            _ => {
                if let Some(hex) = entity.strip_prefix("#x").or_else(|| entity.strip_prefix("#X")) {
                    u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
                } else if let Some(dec) = entity.strip_prefix('#') {
                    dec.parse::<u32>().ok().and_then(char::from_u32)
                } else {
                    None
                }
            }
        };
        match decoded {
            Some(ch) => out.push(ch),
            None => {
                out.push('&');
                out.push_str(&entity);
                out.push(';');
            }
        }
    }
    out
}

fn strip_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for c in input.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out
}

/// Strip markup, decode entities, collapse whitespace, cap length.
fn clean_text(input: &str, max_chars: usize) -> String {
    let decoded = decode_entities(&strip_tags(input));
    let collapsed: String = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(max_chars).collect()
}

fn valid_cve(value: &str) -> Option<String> {
    let upper = value.trim().to_ascii_uppercase();
    let rest = upper.strip_prefix("CVE-")?;
    let (year, num) = rest.split_once('-')?;
    if year.len() == 4 && year.chars().all(|c| c.is_ascii_digit()) && num.len() >= 4 && num.chars().all(|c| c.is_ascii_digit()) {
        Some(upper)
    } else {
        None
    }
}

fn extract_cve(text: &str) -> Option<String> {
    let upper = text.to_ascii_uppercase();
    let mut from = 0;
    while let Some(idx) = upper[from..].find("CVE-") {
        let start = from + idx;
        let tail = &upper[start..];
        let end = tail
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
            .unwrap_or(tail.len());
        if let Some(cve) = valid_cve(&tail[..end]) {
            return Some(cve);
        }
        from = start + 4;
    }
    None
}

/// Port of the collector's classifyNews heuristic.
fn classify_news_severity(text: &str) -> (&'static str, bool) {
    let lower = text.to_ascii_lowercase();
    let exploited = lower.contains("actively exploited")
        || lower.contains("exploited in the wild")
        || lower.contains("in-the-wild")
        || lower.contains("under active exploitation")
        || lower.contains("zero-day")
        || lower.contains("zero day");
    let critical = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|word| word == "critical");
    let severity = if exploited && critical {
        "critical"
    } else if exploited || critical {
        "high"
    } else {
        "unknown"
    };
    (severity, exploited)
}

// ---------------------------------------------------------------------------
// KEV parsing (mirrors collector/src/sources/kev.ts)

fn parse_kev(text: &str, source: &SourceConfig, now: i64) -> Vec<Value> {
    let Ok(payload) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    let Some(vulns) = payload.get("vulnerabilities").and_then(Value::as_array) else {
        return Vec::new();
    };
    let lookback_days = source.lookback_days.unwrap_or(180) as i64;
    let cutoff = now - lookback_days * 86_400_000;
    let max_items = source.max_items.unwrap_or(300);

    let text_of = |entry: &Value, key: &str| -> String {
        entry
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string()
    };

    let mut dated: Vec<(i64, Value)> = Vec::new();
    for entry in vulns {
        let Some(cve) = valid_cve(&text_of(entry, "cveID")) else {
            continue;
        };
        let Some(added_ms) = parse_ymd(&text_of(entry, "dateAdded")) else {
            continue;
        };
        if added_ms < cutoff {
            continue;
        }
        let product = text_of(entry, "product");
        let vendor_raw = text_of(entry, "vendorProject");
        let affected = if product.is_empty() {
            json!([])
        } else {
            json!([{
                "vendor": if vendor_raw.is_empty() { Value::Null } else { json!(vendor_raw) },
                "product": product,
                "versions": [],
                "fixedIn": [],
                "ecosystem": Value::Null,
            }])
        };
        let cwes: Vec<Value> = entry
            .get("cwes")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(|s| s.trim().to_ascii_uppercase())
                    .filter(|s| {
                        s.starts_with("CWE-")
                            && s[4..].chars().all(|c| c.is_ascii_digit())
                            && s.len() > 4
                    })
                    .map(|s| json!(s))
                    .collect()
            })
            .unwrap_or_default();
        let due = parse_ymd(&text_of(entry, "dueDate")).map(iso_from_ms);
        let action_raw = text_of(entry, "requiredAction");
        let item = json!({
            "id": "",
            "title": clean_text(&text_of(entry, "vulnerabilityName"), 300),
            "summary": clean_text(&text_of(entry, "shortDescription"), 600),
            "url": format!("https://nvd.nist.gov/vuln/detail/{cve}"),
            "source": source.id,
            "sourceName": source.name,
            "sources": [source.id.clone()],
            "kind": "vulnerability",
            "published": iso_from_ms(added_ms),
            "dateAdded": iso_from_ms(added_ms),
            "severity": "high",
            "cvss": Value::Null,
            "cve": cve,
            "cwes": cwes,
            "affected": affected,
            "activelyExploited": true,
            "action": if action_raw.is_empty() { Value::Null } else { json!(clean_text(&action_raw, 500)) },
            "dueDate": due.map(|d| json!(d)).unwrap_or(Value::Null),
            "stale": false,
        });
        // Title fallback mirrors the collector.
        let item = if item["title"].as_str().unwrap_or("").is_empty() {
            let mut item = item;
            item["title"] = json!(format!("{} known exploited vulnerability", valid_cve(&text_of(entry, "cveID")).unwrap_or_default()));
            item
        } else {
            item
        };
        if item["summary"].as_str().unwrap_or("").is_empty() {
            let title_copy = item["title"].clone();
            let mut item = item;
            item["summary"] = title_copy;
            dated.push((added_ms, item));
        } else {
            dated.push((added_ms, item));
        }
    }
    dated.sort_by(|a, b| b.0.cmp(&a.0));
    dated.truncate(max_items);
    dated.into_iter().map(|(_, item)| item).collect()
}

// ---------------------------------------------------------------------------
// RSS/Atom parsing (mirrors collector/src/sources/rss.ts)

fn find_tag(block: &str, name: &str) -> String {
    let lower = block.to_ascii_lowercase();
    let open = format!("<{}", name.to_ascii_lowercase());
    let mut from = 0;
    while let Some(idx) = lower[from..].find(&open) {
        let start = from + idx;
        let after_name = &block[start + open.len()..];
        // Tag name must end at whitespace, '>' or '/'.
        let boundary_ok = after_name
            .chars()
            .next()
            .map(|c| c.is_whitespace() || c == '>' || c == '/')
            .unwrap_or(true);
        if !boundary_ok {
            from = start + open.len();
            continue;
        }
        let Some(gt) = after_name.find('>') else { return String::new() };
        if after_name[..gt].ends_with('/') {
            return String::new();
        }
        let content_start = start + open.len() + gt + 1;
        let close = format!("</{}", name.to_ascii_lowercase());
        let Some(close_idx) = lower[content_start..].find(&close) else {
            return String::new();
        };
        let raw = &block[content_start..content_start + close_idx];
        let trimmed = raw.trim();
        let value = if trimmed.starts_with("<![CDATA[") && trimmed.ends_with("]]>") {
            trimmed["<![CDATA[".len()..trimmed.len() - 3].trim()
        } else {
            trimmed
        };
        if !value.is_empty() {
            return value.to_string();
        }
        return String::new();
    }
    String::new()
}

fn tag_text(block: &str, names: &[&str]) -> String {
    for name in names {
        let value = find_tag(block, name);
        if !value.is_empty() {
            return value;
        }
    }
    String::new()
}

fn atom_link(block: &str) -> String {
    let lower = block.to_ascii_lowercase();
    let mut fallback = String::new();
    let mut from = 0;
    while let Some(idx) = lower[from..].find("<link") {
        let start = from + idx;
        let after = &block[start + 5..];
        let Some(gt) = after.find('>') else { break };
        let attrs = &after[..gt];
        let href = extract_attr(attrs, "href");
        from = start + 5 + gt + 1;
        if href.is_empty() {
            continue;
        }
        if fallback.is_empty() {
            fallback = href.clone();
        }
        let rel = extract_attr(attrs, "rel");
        if rel.is_empty() || rel == "alternate" {
            return href;
        }
    }
    fallback
}

fn extract_attr(attrs: &str, name: &str) -> String {
    let lower = attrs.to_ascii_lowercase();
    if let Some(idx) = lower.find(name) {
        let rest = &attrs[idx + name.len()..];
        let rest = rest.trim_start();
        if let Some(rest) = rest.strip_prefix('=') {
            let rest = rest.trim_start();
            if let Some(stripped) = rest.strip_prefix('"') {
                if let Some(end) = stripped.find('"') {
                    return stripped[..end].to_string();
                }
            } else if let Some(stripped) = rest.strip_prefix('\'') {
                if let Some(end) = stripped.find('\'') {
                    return stripped[..end].to_string();
                }
            }
        }
    }
    String::new()
}

fn match_blocks(xml: &str, tag: &str) -> Vec<String> {
    let lower = xml.to_ascii_lowercase();
    let open_pat = format!("<{tag}");
    let close_pat = format!("</{tag}");
    let mut blocks = Vec::new();
    let mut from = 0;
    while let Some(idx) = lower[from..].find(&open_pat) {
        let start = from + idx;
        let after_name = xml[start + open_pat.len()..].chars().next();
        let boundary_ok = after_name
            .map(|c| c.is_whitespace() || c == '>')
            .unwrap_or(false);
        if !boundary_ok {
            from = start + open_pat.len();
            continue;
        }
        let Some(gt) = xml[start..].find('>') else { break };
        let content_start = start + gt + 1;
        let Some(close_idx) = lower[content_start..].find(&close_pat) else { break };
        blocks.push(xml[content_start..content_start + close_idx].to_string());
        from = content_start + close_idx + close_pat.len();
    }
    blocks
}

fn parse_rss(xml: &str, source: &SourceConfig, now: i64) -> Vec<Value> {
    let lower = xml.to_ascii_lowercase();
    if !(lower.contains("<rss") || lower.contains("<feed") || lower.contains("<rdf:rdf")) {
        return Vec::new();
    }
    let rss_blocks = match_blocks(xml, "item");
    let is_atom = rss_blocks.is_empty();
    let blocks = if is_atom { match_blocks(xml, "entry") } else { rss_blocks };
    if blocks.is_empty() {
        return Vec::new();
    }

    let lookback_days = source.lookback_days.unwrap_or(21) as i64;
    let cutoff = now - lookback_days * 86_400_000;
    let max_items = source.max_items.unwrap_or(40);

    let mut items: Vec<Value> = Vec::new();
    let mut seen_urls: HashSet<String> = HashSet::new();
    for block in &blocks {
        let title = tag_text(block, &["title"]);
        let link_raw = if is_atom {
            atom_link(block)
        } else {
            let direct = tag_text(block, &["link"]);
            if direct.is_empty() { atom_link(block) } else { direct }
        };
        let link = decode_entities(link_raw.trim());
        let date_text = tag_text(block, &["pubDate", "published", "updated", "dc:date", "date"]);
        let Some(published_ms) = parse_http_date(&decode_entities(&date_text)) else {
            continue;
        };
        if published_ms < cutoff || published_ms > now + 36 * 3_600_000 {
            continue;
        }
        if title.trim().is_empty() || !link.starts_with("https://") {
            continue;
        }
        let description = tag_text(block, &["description", "summary", "content:encoded", "content"]);
        let short_summary = clean_text(&description, 240);
        let clean_title = clean_text(&title, 300);
        if clean_title.is_empty() {
            continue;
        }
        let combined = format!("{clean_title} {short_summary}");
        let (severity, exploited) = classify_news_severity(&combined);
        let summary = if short_summary.is_empty() { clean_title.clone() } else { short_summary };
        let item = json!({
            "id": "",
            "title": clean_title,
            "summary": summary,
            "url": link,
            "source": source.id,
            "sourceName": source.name,
            "sources": [source.id.clone()],
            "kind": "news",
            "published": iso_from_ms(published_ms),
            "dateAdded": Value::Null,
            "severity": severity,
            "cvss": Value::Null,
            "cve": extract_cve(&combined).map(|c| json!(c)).unwrap_or(Value::Null),
            "cwes": [],
            "affected": [],
            "activelyExploited": exploited,
            "action": Value::Null,
            "dueDate": Value::Null,
            "stale": false,
        });
        let url_key = item["url"].as_str().unwrap_or("").to_string();
        if !seen_urls.insert(url_key) {
            continue;
        }
        items.push(item);
        if items.len() >= max_items {
            break;
        }
    }
    items.sort_by(|a, b| {
        b["published"]
            .as_str()
            .unwrap_or("")
            .cmp(a["published"].as_str().unwrap_or(""))
    });
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kev_source() -> SourceConfig {
        SourceConfig {
            id: "cisa-kev".into(),
            name: "CISA KEV".into(),
            kind: "kev".into(),
            url: "https://www.cisa.gov/feeds/kev.json".into(),
            enabled: Some(true),
            lookback_days: Some(180),
            max_items: Some(300),
        }
    }

    fn rss_source() -> SourceConfig {
        SourceConfig {
            id: "test-rss".into(),
            name: "Test RSS".into(),
            kind: "rss".into(),
            url: "https://example.com/feed.xml".into(),
            enabled: Some(true),
            lookback_days: Some(14),
            max_items: Some(30),
        }
    }

    #[test]
    fn date_parse_and_format_round_trip() {
        assert_eq!(parse_ymd("2026-12-10"), Some(1_796_860_800_000));
        assert_eq!(iso_from_ms(1_796_860_800_000), "2026-12-10T00:00:00.000Z");
        assert_eq!(
            parse_http_date("Wed, 09 Dec 2026 10:00:00 GMT"),
            Some(parse_ymd("2026-12-09").unwrap() + 36_000_000)
        );
        assert_eq!(
            parse_http_date("2026-12-09T10:00:00+02:00"),
            Some(parse_ymd("2026-12-09").unwrap() + 8 * 3_600_000)
        );
        assert_eq!(parse_http_date("not a date"), None);
        assert_eq!(parse_ymd("2026-13-01"), None);
    }

    #[test]
    fn allowlist_rejects_http_other_hosts_and_credentials() {
        let hosts: HashSet<String> = ["www.cisa.gov".to_string()].into_iter().collect();
        assert!(allowed_url("https://www.cisa.gov/feed.json", &hosts));
        assert!(!allowed_url("http://www.cisa.gov/feed.json", &hosts));
        assert!(!allowed_url("https://evil.example.com/feed.json", &hosts));
        assert!(!allowed_url("https://user:pass@www.cisa.gov/feed.json", &hosts));
        assert!(!allowed_url("https://www.cisa.gov:8443/feed.json", &hosts));
    }

    #[test]
    fn kev_parse_filters_and_normalizes() {
        let payload = r#"{"vulnerabilities":[
            {"cveID":"CVE-2026-1000","vendorProject":"Acme","product":"Widget","vulnerabilityName":"Acme Widget RCE","dateAdded":"2026-12-09","shortDescription":"Bad <b>bug</b> &amp; more","requiredAction":"Patch now.","dueDate":"2026-12-20","cwes":["CWE-79","bad"]},
            {"cveID":"CVE-2024-0001","vendorProject":"Old","product":"OldProd","vulnerabilityName":"Old KEV","dateAdded":"2024-01-01","shortDescription":"old"},
            {"cveID":"not-a-cve","product":"X","vulnerabilityName":"Bad","dateAdded":"2026-12-09"}
        ]}"#;
        let now = parse_ymd("2026-12-10").unwrap();
        let items = parse_kev(payload, &kev_source(), now);
        assert_eq!(items.len(), 1);
        let item = &items[0];
        assert_eq!(item["cve"], json!("CVE-2026-1000"));
        assert_eq!(item["published"], json!("2026-12-09T00:00:00.000Z"));
        assert_eq!(item["dateAdded"], json!("2026-12-09T00:00:00.000Z"));
        assert_eq!(item["activelyExploited"], json!(true));
        assert_eq!(item["severity"], json!("high"));
        assert_eq!(item["cwes"], json!(["CWE-79"]));
        assert_eq!(item["summary"], json!("Bad bug & more"));
        assert_eq!(item["affected"][0]["product"], json!("Widget"));
        assert_eq!(item["url"], json!("https://nvd.nist.gov/vuln/detail/CVE-2026-1000"));
    }

    #[test]
    fn rss_parse_rss_and_atom() {
        let now = parse_ymd("2026-12-10").unwrap() + 12 * 3_600_000;
        let rss = r#"<?xml version="1.0"?><rss version="2.0"><channel>
            <item><title>Critical flaw actively exploited in Acme Widget</title>
            <link>https://example.com/news/acme-critical?utm_source=rss</link>
            <description><![CDATA[<p>Attackers are <b>exploiting</b> a critical bug.</p>]]></description>
            <pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate></item>
            <item><title>Old news</title><link>https://example.com/old</link>
            <description>Old summary</description><pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate></item>
            <item><title>Insecure link</title><link>http://example.com/x</link>
            <description>d</description><pubDate>Wed, 09 Dec 2026 11:00:00 GMT</pubDate></item>
        </channel></rss>"#;
        let items = parse_rss(rss, &rss_source(), now);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["severity"], json!("critical"));
        assert_eq!(items[0]["activelyExploited"], json!(true));
        assert_eq!(items[0]["title"], json!("Critical flaw actively exploited in Acme Widget"));

        let atom = r#"<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
            <entry><title>Patch released for CVE-2026-7777</title>
            <link rel="alternate" href="https://example.com/atom/patch"/>
            <updated>2026-12-09T12:00:00Z</updated>
            <summary>&lt;p&gt;A patch is available.&lt;/p&gt;</summary></entry>
        </feed>"#;
        let items = parse_rss(atom, &rss_source(), now);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["cve"], json!("CVE-2026-7777"));
        assert_eq!(items[0]["severity"], json!("unknown"));
    }

    #[test]
    fn text_helpers_sanitize() {
        assert_eq!(clean_text("<b>Hi</b> &amp; bye", 100), "Hi & bye");
        assert_eq!(decode_entities("a &#65; &#x42;"), "a A B");
        assert_eq!(extract_cve("see cve-2026-12345 now"), Some("CVE-2026-12345".into()));
        assert_eq!(valid_cve("CVE-2026-123"), None);
    }
}
