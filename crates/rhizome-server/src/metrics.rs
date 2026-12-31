//! Prometheus metrics: HTTP request instrumentation and the scrape endpoint.
//!
//! The main router records every HTTP request as `http_requests_total` and
//! `http_requests_duration_seconds`, labelled by method, matched route and
//! status. A separate internal listener serves the Prometheus text exposition
//! at `/metrics`; it is not exposed through the main app router.
//!
//! The scrape also carries how many API requests each user, and everyone not
//! signed in, has made lately (see [`crate::usage`]).
//!
//! The database mode also publishes `rhizome_sqlite_database_size_bytes`,
//! computed on scrape from `PRAGMA page_count` × `PRAGMA page_size` plus the
//! size of the write-ahead log (`<database>-wal`), because SQLite in WAL mode
//! keeps freshly committed pages there until a checkpoint. It publishes
//! `rhizome_sqlite_table_size_bytes` per table from SQLite's `dbstat` virtual
//! table, excluding indexes. Folder mode has no database and therefore never
//! sets these gauges.

use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Instant;

use anyhow::Context as _;
use axum::Router;
use axum::extract::{MatchedPath, Request, State};
use axum::http::header;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use metrics_exporter_prometheus::{
    Matcher, PrometheusBuilder, PrometheusHandle, PrometheusRecorder,
};
use sqlx::SqlitePool;

use crate::store::Store;
use crate::usage::Usage;

/// Counter of HTTP requests handled, labelled by method, route and status.
const HTTP_REQUESTS_TOTAL: &str = "http_requests_total";

/// Histogram of HTTP request latency in seconds, labelled by method, route
/// and status.
const HTTP_REQUESTS_DURATION_SECONDS: &str = "http_requests_duration_seconds";

/// Gauge of the SQLite database size in bytes, emitted in database mode only.
const DATABASE_SIZE_METRIC: &str = "rhizome_sqlite_database_size_bytes";

/// Gauge of each SQLite table's size in bytes, labelled by table name.
const TABLE_SIZE_METRIC: &str = "rhizome_sqlite_table_size_bytes";

/// Route label for requests that did not match a registered route (the SPA
/// fallback). Keeping them in one series keeps the metric cardinality bounded.
const UNMATCHED_ROUTE: &str = "<unmatched>";

/// Content type of the Prometheus text exposition format.
const PROMETHEUS_CONTENT_TYPE: &str = "text/plain; version=0.0.4; charset=utf-8";

/// Latency histogram bucket upper bounds in seconds, matching the buckets of
/// Axum's Prometheus example.
const DURATION_BUCKETS: &[f64] = &[
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0,
];

/// The process-wide Prometheus recorder handle, installed on first use.
static HANDLE: OnceLock<PrometheusHandle> = OnceLock::new();

/// Serializes the database gauge updates with rendering the scrape payload, so
/// a scrape always reports the sizes from its own database lookup.
static SCRAPE_LOCK: Mutex<()> = Mutex::new(());

/// Installs the global Prometheus recorder once and returns its handle.
pub(crate) fn handle() -> PrometheusHandle {
    HANDLE
        .get_or_init(|| {
            let builder = match PrometheusBuilder::new().set_buckets_for_metric(
                Matcher::Full(HTTP_REQUESTS_DURATION_SECONDS.to_owned()),
                DURATION_BUCKETS,
            ) {
                Ok(builder) => builder,
                Err(err) => {
                    tracing::warn!(?err, "failed to configure Prometheus latency buckets");
                    PrometheusBuilder::new()
                }
            };
            let recorder = builder.build_recorder();
            let handle = recorder.handle();
            install(recorder);
            register();
            handle
        })
        .clone()
}

/// Installs `recorder` as the global metrics recorder, logging an installation
/// failure instead of taking the server down.
fn install(recorder: PrometheusRecorder) {
    if let Err(err) = metrics::set_global_recorder(recorder) {
        tracing::warn!(?err, "failed to install the global Prometheus recorder");
    }
}

/// Registers the metric descriptions and units, and the starting values of
/// the metrics that a scrape must show before anything has happened.
fn register() {
    metrics::describe_counter!(
        HTTP_REQUESTS_TOTAL,
        metrics::Unit::Count,
        "The number of HTTP requests handled."
    );
    metrics::describe_histogram!(
        HTTP_REQUESTS_DURATION_SECONDS,
        metrics::Unit::Seconds,
        "The duration of HTTP requests."
    );
    metrics::describe_gauge!(
        crate::live_api::LIVE_SOCKETS_METRIC,
        metrics::Unit::Count,
        "The number of open live-update sockets (`/api/live`)."
    );
    metrics::describe_gauge!(
        DATABASE_SIZE_METRIC,
        metrics::Unit::Bytes,
        "The size of the SQLite database in bytes, including the write-ahead log."
    );
    metrics::describe_gauge!(
        TABLE_SIZE_METRIC,
        metrics::Unit::Bytes,
        "The size of each SQLite table in bytes, excluding indexes and the write-ahead log."
    );
    // A gauge is absent from a scrape until it is first touched. Incrementing
    // by zero creates it without overwriting the count of open sockets.
    metrics::gauge!(crate::live_api::LIVE_SOCKETS_METRIC).increment(0.0);
}

/// Records one HTTP request through the metrics facade.
pub(crate) async fn track_metrics(request: Request, next: Next) -> Response {
    let start = Instant::now();
    let route = request.extensions().get::<MatchedPath>().map_or_else(
        || UNMATCHED_ROUTE.to_owned(),
        |path| path.as_str().to_owned(),
    );
    let method = request.method().clone();

    let response = next.run(request).await;

    let latency = start.elapsed().as_secs_f64();
    let status = response.status().as_u16().to_string();
    let labels = [
        ("method", method.to_string()),
        ("route", route),
        ("status", status),
    ];
    metrics::counter!(HTTP_REQUESTS_TOTAL, &labels).increment(1);
    metrics::histogram!(HTTP_REQUESTS_DURATION_SECONDS, &labels).record(latency);

    response
}

/// Shared state of the internal metrics router.
#[derive(Clone)]
struct MetricsState {
    /// The projects, to reach the SQLite pool in database mode.
    store: Arc<dyn Store>,
    /// The recorder handle that renders the scrape payload.
    handle: PrometheusHandle,
    /// The request counts per caller.
    usage: Usage,
}

/// Builds the internal metrics router, serving `GET /metrics`.
pub(crate) fn router(store: Arc<dyn Store>, usage: Usage) -> Router {
    Router::new()
        .route("/metrics", get(scrape))
        .with_state(MetricsState {
            store,
            handle: handle(),
            usage,
        })
}

/// Handles `GET /metrics`: refreshes the database size gauges (in database
/// mode, ignoring failed lookups without failing the scrape) and renders the
/// Prometheus text exposition.
async fn scrape(State(state): State<MetricsState>) -> Response {
    let (database_size, table_sizes) = if let Some(pool) = state.store.database_pool() {
        let pool = pool.clone();
        let database_size = match sqlite_database_size_bytes(&pool).await {
            Ok(bytes) => Some(bytes),
            Err(err) => {
                tracing::warn!(?err, "failed to read the SQLite database size for metrics");
                None
            }
        };
        let table_sizes = match sqlite_table_size_bytes(&pool).await {
            Ok(sizes) => sizes,
            Err(err) => {
                tracing::warn!(?err, "failed to read the SQLite table sizes for metrics");
                Vec::new()
            }
        };
        (database_size, table_sizes)
    } else {
        (None, Vec::new())
    };

    // Keep the gauge updates and render atomic with respect to other scrapes.
    let guard = SCRAPE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(bytes) = database_size {
        metrics::gauge!(DATABASE_SIZE_METRIC).set(bytes_to_f64(bytes));
    }
    for (table, bytes) in table_sizes {
        let labels = [("table", table)];
        metrics::gauge!(TABLE_SIZE_METRIC, &labels).set(bytes_to_f64(bytes));
    }
    state.handle.run_upkeep();
    let mut body = state.handle.render();
    drop(guard);
    body.push_str(&state.usage.render());

    prometheus_response(body)
}

/// The SQLite database size in bytes: `page_count * page_size` plus the
/// write-ahead log file size when the database is backed by a file.
async fn sqlite_database_size_bytes(pool: &SqlitePool) -> anyhow::Result<u64> {
    let page_count: i64 = sqlx::query_scalar("PRAGMA page_count")
        .fetch_one(pool)
        .await
        .context("failed to read SQLite page_count")?;
    let page_size: i64 = sqlx::query_scalar("PRAGMA page_size")
        .fetch_one(pool)
        .await
        .context("failed to read SQLite page_size")?;
    let pages =
        u64::try_from(page_count).map_err(|_| anyhow::anyhow!("SQLite page_count is negative"))?;
    let size =
        u64::try_from(page_size).map_err(|_| anyhow::anyhow!("SQLite page_size is negative"))?;
    let database_bytes = pages
        .checked_mul(size)
        .ok_or_else(|| anyhow::anyhow!("SQLite database size overflows u64"))?;
    let wal_bytes = sqlite_wal_size_bytes(pool).await.unwrap_or_default();
    Ok(database_bytes.saturating_add(wal_bytes))
}

/// The size of every application table's b-tree in bytes, excluding indexes.
async fn sqlite_table_size_bytes(pool: &SqlitePool) -> anyhow::Result<Vec<(String, u64)>> {
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT sqlite_schema.name, COALESCE(SUM(dbstat.pgsize), 0)
         FROM sqlite_schema
         LEFT JOIN dbstat ON dbstat.name = sqlite_schema.name
         WHERE sqlite_schema.type = 'table'
           AND sqlite_schema.name NOT GLOB 'sqlite_*'
         GROUP BY sqlite_schema.name
         ORDER BY sqlite_schema.name",
    )
    .fetch_all(pool)
    .await
    .context("failed to read SQLite table sizes")?;

    rows.into_iter()
        .map(|(table, bytes)| {
            let bytes = u64::try_from(bytes)
                .with_context(|| format!("SQLite table size is negative for {table}"))?;
            Ok((table, bytes))
        })
        .collect()
}

/// The size of the database's `-wal` file in bytes, if the database is file
/// backed and the file exists.
async fn sqlite_wal_size_bytes(pool: &SqlitePool) -> Option<u64> {
    let path: String =
        sqlx::query_scalar("SELECT file FROM pragma_database_list WHERE name = 'main'")
            .fetch_one(pool)
            .await
            .ok()?;
    if path.is_empty() {
        return None;
    }
    let metadata = tokio::fs::metadata(format!("{path}-wal")).await.ok()?;
    Some(metadata.len())
}

/// Converts a byte count to the `f64` Prometheus gauges use.
fn bytes_to_f64(bytes: u64) -> f64 {
    bytes.to_string().parse::<f64>().unwrap_or(f64::NAN)
}

/// A Prometheus text-format response with the matching content type.
fn prometheus_response(body: String) -> Response {
    ([(header::CONTENT_TYPE, PROMETHEUS_CONTENT_TYPE)], body).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::DatabaseStore;
    use crate::server::Mode;
    use axum::body::Body;
    use axum::http::{Request, StatusCode, header};
    use std::sync::Arc;
    use tower::ServiceExt as _;

    async fn send(app: &Router, uri: &str) -> Response {
        app.clone()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap()
    }

    async fn body_text(response: Response) -> String {
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap();
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    #[test]
    fn live_sockets_gauge_starts_at_zero() {
        let recorder = PrometheusBuilder::new().build_recorder();

        metrics::with_local_recorder(&recorder, register);

        let body = recorder.handle().render();
        assert_eq!(
            gauge_value(&body, crate::live_api::LIVE_SOCKETS_METRIC),
            Some(0.0),
            "body: {body}"
        );
    }

    fn gauge_value(body: &str, name: &str) -> Option<f64> {
        body.lines().find_map(|line| {
            let rest = line.strip_prefix(name)?.strip_prefix(' ')?;
            rest.trim().parse::<f64>().ok()
        })
    }

    fn table_gauge_value(body: &str, table: &str) -> Option<f64> {
        let prefix = format!("rhizome_sqlite_table_size_bytes{{table=\"{table}\"}} ");
        body.lines()
            .find_map(|line| line.strip_prefix(&prefix)?.trim().parse::<f64>().ok())
    }

    #[tokio::test]
    async fn metrics_endpoint_serves_prometheus_text_and_database_size() {
        // Folder mode has no database, so the scrape carries no size gauge.
        let folder = tempfile::tempdir().unwrap();
        let folder_store = Mode::Folder(folder.path().to_path_buf())
            .store()
            .await
            .unwrap();
        let folder_metrics = router(Arc::clone(&folder_store), Usage::default());
        let response = send(&folder_metrics, "/metrics").await;
        assert_eq!(response.status(), StatusCode::OK);
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();
        assert!(content_type.starts_with("text/plain"), "{content_type}");
        let body = body_text(response).await;
        assert!(!body.contains(DATABASE_SIZE_METRIC), "{body}");
        assert!(!body.contains("rhizome_sqlite_table_size_bytes"), "{body}");

        // The main app records requests under their matched route, not the raw
        // path, and groups unmatched SPA paths into one series.
        let main = crate::server::app_with_store(Arc::clone(&folder_store), None);
        let _ = send(&main, "/api/projects/local/missing/files").await;
        let _ = send(&main, "/healthz").await;
        let _ = send(&main, "/some/arbitrary/spa/page").await;
        let body = body_text(send(&folder_metrics, "/metrics").await).await;
        assert!(body.contains(HTTP_REQUESTS_TOTAL), "{body}");
        assert!(body.contains(HTTP_REQUESTS_DURATION_SECONDS), "{body}");
        assert!(body.contains("method=\"GET\""), "{body}");
        assert!(body.contains("status=\"200\""), "{body}");
        assert!(body.contains("status=\"404\""), "{body}");
        assert!(
            body.contains("route=\"/api/projects/{namespace}/{slug}/files\""),
            "{body}"
        );
        assert!(body.contains("route=\"/healthz\""), "{body}");
        assert!(body.contains("route=\"<unmatched>\""), "{body}");
        assert!(!body.contains("/some/arbitrary/spa/page"), "{body}");
        assert!(
            !body.contains("/api/projects/local/missing/files"),
            "{body}"
        );

        // Database mode publishes the SQLite size, including the WAL that
        // holds the freshly written blob until a checkpoint.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rhizome.db");
        let pool = crate::db::open(&path).await.unwrap();
        let payload = "x".repeat(200_000);
        sqlx::query("INSERT INTO blobs (sha256, content) VALUES ('metrics-test', ?)")
            .bind(&payload)
            .execute(&pool)
            .await
            .unwrap();
        let store: Arc<dyn Store> = Arc::new(DatabaseStore::new(pool));
        let response = send(&router(Arc::clone(&store), Usage::default()), "/metrics").await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = body_text(response).await;
        let size = gauge_value(&body, DATABASE_SIZE_METRIC).unwrap();
        assert!(size >= 200_000.0, "{body}");
        assert!(table_gauge_value(&body, "projects").is_some(), "{body}");
        assert!(table_gauge_value(&body, "revisions").is_some(), "{body}");
        let blobs = table_gauge_value(&body, "blobs").unwrap();
        assert!(blobs >= 200_000.0, "{body}");
        assert!(
            table_gauge_value(&body, "projects_deleted_at").is_none(),
            "{body}"
        );
    }

    #[tokio::test]
    async fn metrics_scrape_survives_database_errors() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::db::open(&dir.path().join("rhizome.db"))
            .await
            .unwrap();
        let store: Arc<dyn Store> = Arc::new(DatabaseStore::new(pool.clone()));
        let app = crate::server::app_with_store(Arc::clone(&store), None);
        let _ = send(&app, "/healthz").await;
        pool.close().await;

        let response = send(&router(store, Usage::default()), "/metrics").await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = body_text(response).await;
        assert!(body.contains("http_requests_total"), "{body}");
    }
}
