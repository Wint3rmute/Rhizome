//! Forwarding of browser Sentry envelopes to Sentry.
//!
//! The browser SDK posts every envelope to `/api/sentry` (its `tunnel` option),
//! so ad blockers see a same-origin request rather than one to Sentry's ingest
//! host. Where the envelope goes is decided at runtime by the server's
//! `RHIZOME_SENTRY_ENDPOINT` (the project's envelope URL, for example
//! `https://<ingest-host>/api/<project-id>/envelope/`):
//!
//! - set: the envelope must name that project in its DSN, and is then
//!   re-posted untouched to the endpoint;
//! - unset (tests, local runs): the envelope is only written to the server
//!   log, at debug level, and nothing leaves the machine. The server warns
//!   about this once, at startup.

use std::sync::OnceLock;
use std::time::Duration;

use axum::body::Bytes;
use axum::http::StatusCode;
use axum::http::header::CONTENT_TYPE;

/// Where envelopes are forwarded.
///
/// The project's envelope URL, split into the parts an envelope's DSN must match.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    /// Full envelope URL the bytes are posted to.
    url: String,
    /// Ingest host the envelope DSN must name.
    host: String,
    /// Sentry project id the envelope DSN must name.
    project: String,
}

impl Endpoint {
    /// Parses an envelope URL of the form `https://host/api/<project>/envelope/`.
    ///
    /// # Errors
    ///
    /// Fails when the value is not a URL with a host and an `/api/<project>/`
    /// path.
    pub fn parse(value: &str) -> Result<Self, String> {
        let url = url::Url::parse(value).map_err(|e| format!("not a valid URL: {e}"))?;
        let host = url.host_str().ok_or("URL has no host")?.to_owned();
        let mut segments = url.path_segments().ok_or("URL has no path")?;
        let project = match (segments.next(), segments.next()) {
            (Some("api"), Some(project)) if !project.is_empty() => project.to_owned(),
            _ => return Err("path must start with /api/<project-id>/".to_owned()),
        };
        Ok(Self {
            url: url.to_string(),
            host,
            project,
        })
    }
}

/// Why an envelope was refused before it reached Sentry.
#[derive(Debug, thiserror::Error)]
pub(crate) enum EnvelopeError {
    /// The body is empty, so there is no envelope header to read.
    #[error("envelope has no header line")]
    MissingHeader,
    /// The header exceeds the parsing budget.
    #[error("envelope header exceeds {MAX_HEADER_BYTES} bytes")]
    HeaderTooLarge,
    /// The header must be a JSON object.
    #[error("expected an envelope header object")]
    ExpectedObject,
    /// The header contains malformed JSON or invalid fields.
    #[error("invalid envelope header: {0}")]
    InvalidHeader(#[source] serde_json::Error),
    /// The envelope header has no `dsn` string.
    #[error("envelope header has no dsn")]
    MissingDsn,
    /// The `dsn` value is not a URL.
    #[error("envelope dsn is not a valid URL: {0}")]
    InvalidDsn(#[source] url::ParseError),
    /// The DSN points at a Sentry host other than the configured one.
    #[error("envelope dsn host `{0}` is not the configured ingest host")]
    ForeignHost(String),
    /// The DSN names a Sentry project other than the configured one.
    #[error("envelope dsn project `{0}` is not the configured project")]
    ForeignProject(String),
}

/// Bound JSON parsing separately from the much larger binary payloads.
const MAX_HEADER_BYTES: usize = 16 * 1024;

/// Sentry SDKs supply additional metadata. Skip it without building a JSON tree.
#[derive(serde::Deserialize)]
struct EnvelopeHeader {
    /// Destination supplied by the browser SDK.
    dsn: Option<String>,
}

/// Item metadata used for debug logging.
#[derive(serde::Deserialize)]
struct ItemHeader {
    /// Sentry item type, such as a replay recording.
    #[serde(rename = "type")]
    kind: Option<String>,
    /// Payload size in bytes, omitted for newline-delimited items.
    length: Option<usize>,
}

/// Parse a single bounded JSON object and reject trailing data.
fn parse_header<T: serde::de::DeserializeOwned>(line: &[u8]) -> Result<T, EnvelopeError> {
    if line.len() > MAX_HEADER_BYTES {
        return Err(EnvelopeError::HeaderTooLarge);
    }
    // Serde also accepts positional arrays for structs, which Sentry doesn't.
    if !line.trim_ascii_start().starts_with(b"{") {
        return Err(EnvelopeError::ExpectedObject);
    }
    let mut json = serde_json::Deserializer::from_slice(line);
    let header = T::deserialize(&mut json).map_err(EnvelopeError::InvalidHeader)?;
    json.end().map_err(EnvelopeError::InvalidHeader)?;
    Ok(header)
}

/// Checks that the envelope's header (its first line) carries a DSN for the
/// configured Sentry project. The rest of the envelope is not inspected.
pub(crate) fn check_envelope(envelope: &[u8], endpoint: &Endpoint) -> Result<(), EnvelopeError> {
    let header_line = envelope
        .split(|&byte| byte == b'\n')
        .next()
        .filter(|line| !line.is_empty())
        .ok_or(EnvelopeError::MissingHeader)?;
    let header: EnvelopeHeader = parse_header(header_line)?;
    let dsn = header.dsn.ok_or(EnvelopeError::MissingDsn)?;
    let dsn = url::Url::parse(&dsn).map_err(EnvelopeError::InvalidDsn)?;

    let host = dsn.host_str().unwrap_or_default();
    if host != endpoint.host {
        return Err(EnvelopeError::ForeignHost(host.to_owned()));
    }
    let project = dsn.path().trim_matches('/');
    if project != endpoint.project {
        return Err(EnvelopeError::ForeignProject(project.to_owned()));
    }
    Ok(())
}

/// How long to wait for the TCP and TLS connection to Sentry.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

/// How long one whole upload may take, from connecting to the last response
/// byte. Without it a Sentry that accepts the connection and then stalls would
/// keep the tunnel request, and its envelope of up to 10 MB, open forever.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(10);

/// Shared HTTP client, so connections and TLS state are reused across envelopes.
static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

/// Builds the HTTP client.
///
/// Certificates come from the platform's trust store, and `build` fails when
/// that store is empty (a minimal container without CA certificates). That is
/// returned as an error, unlike `Client::new`, which would panic.
fn build_client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(UPLOAD_TIMEOUT)
        .build()
}

/// The shared client, built on first use. A failed build is not cached, so a
/// trust store that appears later is picked up on the next envelope.
fn client() -> Result<reqwest::Client, reqwest::Error> {
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = build_client()?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

/// Posts the envelope to the configured project's Sentry endpoint and returns
/// the status Sentry answered with (for example 200, or 429 when rate limited).
pub(crate) async fn forward(
    endpoint: &Endpoint,
    envelope: Bytes,
) -> Result<reqwest::StatusCode, reqwest::Error> {
    send(&client()?, &endpoint.url, envelope).await
}

/// Longest payload written to the log at trace level; the rest is cut off.
const LOG_LIMIT: usize = 8 * 1024;

/// Lists the items of an envelope as `type(payload bytes)`, for example
/// `["replay_event(412)", "replay_recording(303)"]`.
///
/// Items are a JSON header line followed by a payload, which is `length` bytes
/// when the header gives one and otherwise runs to the next newline. Parsing
/// stops at the first malformed item, so a damaged envelope gives a short list.
fn summarize_items(envelope: &[u8]) -> Vec<String> {
    /// Splits at the first newline, dropping it.
    fn split_line(bytes: &[u8]) -> Option<(&[u8], &[u8])> {
        let end = bytes.iter().position(|&byte| byte == b'\n')?;
        let (line, rest) = bytes.split_at_checked(end)?;
        Some((line, rest.get(1..)?))
    }

    let mut items = Vec::new();
    // Skip the envelope header line.
    let Some((_, mut rest)) = split_line(envelope) else {
        return items;
    };
    while let Some((header, body)) = split_line(rest) {
        let Ok(header) = parse_header::<ItemHeader>(header) else {
            break;
        };
        let kind = header.kind.as_deref().unwrap_or("unknown");
        let length = header
            .length
            .unwrap_or_else(|| split_line(body).map_or(body.len(), |(line, _)| line.len()))
            .min(body.len());
        items.push(format!("{kind}({length})"));
        // Step over the payload and the newline that ends it.
        rest = body
            .split_at_checked(length)
            .and_then(|(_, after)| after.get(1..))
            .unwrap_or_default();
    }
    items
}

/// Warns that envelopes stay on this machine. Logged once, when the server
/// starts without an endpoint: each envelope is then only logged at debug
/// level, so at the default level this line is the only sign of them.
pub(crate) fn warn_not_forwarded() {
    tracing::warn!(
        "RHIZOME_SENTRY_ENDPOINT not set, logging Sentry envelopes at debug level instead of forwarding them"
    );
}

/// No endpoint is configured: log what arrived instead of sending it.
///
/// The browser sends envelopes constantly, so they are logged at debug level,
/// below the server's default; [`warn_not_forwarded`] says so once at startup.
/// Envelopes can hold binary items (session replay recordings are compressed),
/// so the debug line only names the items and their sizes. The raw payload is
/// available at trace level.
pub(crate) fn log_payload(envelope: &[u8]) -> StatusCode {
    tracing::debug!(
        bytes = envelope.len(),
        items = ?summarize_items(envelope),
        "sentry envelope (no RHIZOME_SENTRY_ENDPOINT, not forwarded)"
    );
    let shown = envelope.get(..LOG_LIMIT).unwrap_or(envelope);
    tracing::trace!(
        truncated = envelope.len() > LOG_LIMIT,
        payload = %String::from_utf8_lossy(shown),
        "sentry envelope payload"
    );
    StatusCode::OK
}

/// Posts `envelope` to `url`. Split from [`forward`] so tests can aim it at a
/// local server instead of Sentry.
async fn send(
    client: &reqwest::Client,
    url: &str,
    envelope: Bytes,
) -> Result<reqwest::StatusCode, reqwest::Error> {
    let response = client
        .post(url)
        .header(CONTENT_TYPE, "application/x-sentry-envelope")
        .body(envelope)
        .send()
        .await?;
    Ok(response.status())
}

/// Logs how an upload ended and returns the status to answer the browser with.
///
/// Telemetry is best effort, so a failed upload is a warning, not an error:
/// the envelope is dropped and the app keeps working. A warning is logged for
/// a timeout, a connection or TLS failure, and any reply other than success
/// from Sentry (a 429 means we are being rate limited). Sentry's own status is
/// passed back so the SDK can back off; a transport failure becomes `504` for
/// a timeout and `502` otherwise.
pub(crate) fn answer(result: Result<reqwest::StatusCode, reqwest::Error>) -> StatusCode {
    match result {
        Ok(status) if status.is_success() => {
            tracing::debug!(%status, "forwarded sentry envelope");
            status
        }
        Ok(status) => {
            tracing::warn!(%status, "sentry did not accept the forwarded envelope; it was dropped");
            status
        }
        Err(error) => {
            tracing::warn!(
                %error,
                timed_out = error.is_timeout(),
                connect_failed = error.is_connect(),
                "failed to upload sentry envelope; it was dropped"
            );
            if error.is_timeout() {
                StatusCode::GATEWAY_TIMEOUT
            } else {
                StatusCode::BAD_GATEWAY
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tracing::Level;

    const VALID_DSN: &str = "https://c5757f769377fa9b99d42e5956213cbb@o4512171156045824.ingest.de.sentry.io/4512175383314512";

    fn endpoint() -> Endpoint {
        Endpoint::parse(
            "https://o4512171156045824.ingest.de.sentry.io/api/4512175383314512/envelope/",
        )
        .unwrap()
    }

    #[test]
    fn endpoint_needs_a_project_path() {
        assert!(Endpoint::parse("https://example.com/").is_err());
        assert!(Endpoint::parse("nope").is_err());
    }

    #[test]
    fn unconfigured_endpoint_logs_the_payload_and_answers_ok() {
        let (status, logs) = capture_logs(|| log_payload(b"{\"dsn\":\"x\"}\n{}"));
        assert_eq!(status, StatusCode::OK);
        assert!(logs.contains("not forwarded"), "{logs}");
    }

    /// `rhizome web` logs at info level unless `RUST_LOG` says otherwise, so
    /// without an endpoint the warning at startup must be the only line, however
    /// many envelopes the browser sends.
    #[test]
    fn without_endpoint_only_the_startup_warning_shows_at_info_level() {
        let envelope = b"{\"dsn\":\"x\"}\n{\"type\":\"span\"}\n{}\n";
        let ((), logs) = capture_logs_at(Level::INFO, || {
            warn_not_forwarded();
            for _ in 0..3 {
                assert_eq!(log_payload(envelope), StatusCode::OK);
            }
        });
        let lines: Vec<&str> = logs.lines().collect();
        assert_eq!(lines.len(), 1, "{logs}");
        assert!(lines[0].contains("WARN"), "{logs}");
        assert!(
            lines[0].contains("RHIZOME_SENTRY_ENDPOINT not set"),
            "{logs}"
        );
    }

    #[test]
    fn unforwarded_envelope_is_summarized_at_debug_and_dumped_at_trace_level() {
        let envelope = b"{\"dsn\":\"x\"}\n{\"type\":\"span\"}\n{}\n";

        let (_, logs) = capture_logs_at(Level::DEBUG, || log_payload(envelope));
        assert!(logs.contains("DEBUG"), "{logs}");
        assert!(logs.contains("span(2)"), "{logs}");
        assert!(!logs.contains("sentry envelope payload"), "{logs}");

        let (_, logs) = capture_logs_at(Level::TRACE, || log_payload(envelope));
        assert!(logs.contains("TRACE"), "{logs}");
        assert!(logs.contains("sentry envelope payload"), "{logs}");
    }

    #[test]
    fn summary_names_items_and_does_not_dump_binary_payloads() {
        let mut envelope = b"{\"dsn\":\"x\"}\n{\"type\":\"replay_event\"}\n{\"a\":1}\n".to_vec();
        envelope
            .extend_from_slice(b"{\"type\":\"replay_recording\",\"length\":4}\n\xff\n\x00\x01\n");
        assert_eq!(
            summarize_items(&envelope),
            ["replay_event(7)", "replay_recording(4)"]
        );
        let (_, logs) = capture_logs(|| log_payload(&envelope));
        assert!(logs.contains("replay_recording(4)"), "{logs}");
        assert!(!logs.contains("replay_recording\\"), "{logs}");
    }

    fn envelope_with_dsn(dsn: &str) -> Vec<u8> {
        format!("{{\"dsn\":\"{dsn}\"}}\n{{}}\n{{}}").into_bytes()
    }

    /// Building a client needs a system trust store, which every CI runner and
    /// the Docker image have.
    #[test]
    fn http_client_builds_with_the_platform_trust_store() {
        assert!(build_client().is_ok());
    }

    /// Runs `f` with a subscriber that records every event, returning its
    /// result and the formatted log lines.
    fn capture_logs<T>(f: impl FnOnce() -> T) -> (T, String) {
        capture_logs_at(Level::TRACE, f)
    }

    /// Like [`capture_logs`], keeping only events at `level` or more severe.
    fn capture_logs_at<T>(level: Level, f: impl FnOnce() -> T) -> (T, String) {
        use std::io;
        use std::sync::{Arc, Mutex};

        #[derive(Clone)]
        struct Sink(Arc<Mutex<Vec<u8>>>);
        impl io::Write for Sink {
            fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(buf);
                Ok(buf.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }

        let sink = Sink(Arc::new(Mutex::new(Vec::new())));
        let writer = sink.clone();
        let subscriber = tracing_subscriber::fmt()
            .with_max_level(level)
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .finish();
        let result = tracing::subscriber::with_default(subscriber, f);
        let logs = String::from_utf8(sink.0.lock().unwrap().clone()).unwrap();
        (result, logs)
    }

    /// A local server that accepts connections and never answers.
    async fn silent_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                // Keep the connection open without ever replying.
                tokio::spawn(async move {
                    let _socket = socket;
                    std::future::pending::<()>().await;
                });
            }
        });
        url
    }

    fn short_client() -> reqwest::Client {
        reqwest::Client::builder()
            .timeout(Duration::from_millis(100))
            .build()
            .unwrap()
    }

    #[tokio::test]
    async fn upload_that_never_gets_a_reply_times_out_and_is_logged_as_a_warning() {
        let url = silent_server().await;
        let error = send(&short_client(), &url, Bytes::from_static(b"{}"))
            .await
            .unwrap_err();
        assert!(error.is_timeout());

        let (status, logs) = capture_logs(|| answer(Err(error)));
        assert_eq!(status, StatusCode::GATEWAY_TIMEOUT);
        assert!(logs.contains("WARN"), "{logs}");
        assert!(logs.contains("timed_out=true"), "{logs}");
        assert!(logs.contains("failed to upload sentry envelope"), "{logs}");
    }

    #[tokio::test]
    async fn refused_connection_is_logged_as_a_warning_and_answers_bad_gateway() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        drop(listener);
        let error = send(&short_client(), &url, Bytes::from_static(b"{}"))
            .await
            .unwrap_err();

        let (status, logs) = capture_logs(|| answer(Err(error)));
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert!(logs.contains("WARN"), "{logs}");
        assert!(logs.contains("connect_failed=true"), "{logs}");
        assert!(logs.contains("timed_out=false"), "{logs}");
    }

    #[test]
    fn rejection_from_sentry_is_logged_as_a_warning_and_passed_back() {
        let (status, logs) = capture_logs(|| answer(Ok(StatusCode::TOO_MANY_REQUESTS)));
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert!(logs.contains("WARN"), "{logs}");
        assert!(logs.contains("429"), "{logs}");
    }

    #[test]
    fn accepted_upload_is_not_logged_as_a_warning() {
        let (status, logs) = capture_logs(|| answer(Ok(StatusCode::OK)));
        assert_eq!(status, StatusCode::OK);
        assert!(!logs.contains("WARN"), "{logs}");
    }

    #[test]
    fn accepts_envelope_for_configured_project() {
        assert!(check_envelope(&envelope_with_dsn(VALID_DSN), &endpoint()).is_ok());
    }

    #[test]
    fn header_limit_excludes_the_payload() {
        let mut header =
            format!(r#"{{"dsn":"{VALID_DSN}","sdk":{{"name":"browser"}}}}"#).into_bytes();
        header.resize(MAX_HEADER_BYTES, b' ');
        let mut envelope = header.clone();
        envelope.extend_from_slice(b"\n{}\n\xff");
        assert!(check_envelope(&envelope, &endpoint()).is_ok());

        header.push(b' ');
        assert!(matches!(
            check_envelope(&header, &endpoint()),
            Err(EnvelopeError::HeaderTooLarge)
        ));
    }

    #[test]
    fn summary_stops_at_oversized_item_header() {
        let mut envelope = b"{}\n{}".to_vec();
        envelope.extend(vec![b' '; MAX_HEADER_BYTES]);
        envelope.extend_from_slice(b"\n{}");
        assert_eq!(summarize_items(&envelope), Vec::<String>::new());
    }

    #[test]
    fn rejects_positional_or_ambiguous_headers() {
        for header in [
            format!(r#"["{VALID_DSN}"]"#),
            format!(r#"{{"dsn":"other","dsn":"{VALID_DSN}"}}"#),
            format!(r#"{{"dsn":"{VALID_DSN}"}} {{}}"#),
        ] {
            assert!(check_envelope(header.as_bytes(), &endpoint()).is_err());
        }
    }

    #[test]
    fn rejects_empty_body() {
        assert!(matches!(
            check_envelope(b"", &endpoint()),
            Err(EnvelopeError::MissingHeader)
        ));
    }

    #[test]
    fn rejects_header_that_is_not_json() {
        assert!(matches!(
            check_envelope(b"{not json\n{}", &endpoint()),
            Err(EnvelopeError::InvalidHeader(_))
        ));
    }

    #[test]
    fn rejects_header_without_dsn() {
        assert!(matches!(
            check_envelope(b"{\"event_id\":\"abc\"}\n{}", &endpoint()),
            Err(EnvelopeError::MissingDsn)
        ));
    }

    #[test]
    fn rejects_dsn_that_is_not_a_url() {
        assert!(matches!(
            check_envelope(&envelope_with_dsn("not a dsn"), &endpoint()),
            Err(EnvelopeError::InvalidDsn(_))
        ));
    }

    #[test]
    fn rejects_dsn_for_another_host() {
        let dsn = "https://key@o1.ingest.sentry.io/4512175383314512";
        match check_envelope(&envelope_with_dsn(dsn), &endpoint()) {
            Err(EnvelopeError::ForeignHost(host)) => assert_eq!(host, "o1.ingest.sentry.io"),
            other => panic!("expected ForeignHost, got {other:?}"),
        }
    }

    #[test]
    fn rejects_dsn_for_another_project() {
        let dsn = "https://key@o4512171156045824.ingest.de.sentry.io/999";
        match check_envelope(&envelope_with_dsn(dsn), &endpoint()) {
            Err(EnvelopeError::ForeignProject(project)) => assert_eq!(project, "999"),
            other => panic!("expected ForeignProject, got {other:?}"),
        }
    }
}
