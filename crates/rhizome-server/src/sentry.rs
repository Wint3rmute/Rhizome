//! Forwarding of browser Sentry envelopes to Sentry.
//!
//! The browser SDK posts every envelope to `/api/sentry` (its `tunnel` option),
//! so ad blockers see a same-origin request rather than one to Sentry's ingest
//! host. This module checks that an envelope names the Sentry project this
//! server reports to, then re-posts the untouched bytes to that project.

use std::sync::OnceLock;
use std::time::Duration;

use axum::body::Bytes;
use axum::http::StatusCode;
use axum::http::header::CONTENT_TYPE;

/// Ingest host of the Sentry project browser events are forwarded to. Must
/// match the DSN in `web/src/hooks.client.ts`.
const INGEST_HOST: &str = "o4512171156045824.ingest.de.sentry.io";

/// Sentry project id that every forwarded envelope must name in its DSN.
const PROJECT_ID: &str = "4512175383314512";

/// Why an envelope was refused before it reached Sentry.
#[derive(Debug, thiserror::Error)]
pub(crate) enum EnvelopeError {
    /// The body is empty, so there is no envelope header to read.
    #[error("envelope has no header line")]
    MissingHeader,
    /// The first line of the envelope is not a JSON object.
    #[error("envelope header is not valid JSON: {0}")]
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

/// Checks that the envelope's header (its first line) carries a DSN for the
/// configured Sentry project. The rest of the envelope is not inspected.
pub(crate) fn check_envelope(envelope: &[u8]) -> Result<(), EnvelopeError> {
    let header_line = envelope
        .split(|&byte| byte == b'\n')
        .next()
        .filter(|line| !line.is_empty())
        .ok_or(EnvelopeError::MissingHeader)?;
    let header: serde_json::Value =
        serde_json::from_slice(header_line).map_err(EnvelopeError::InvalidHeader)?;
    let dsn = header
        .get("dsn")
        .and_then(serde_json::Value::as_str)
        .ok_or(EnvelopeError::MissingDsn)?;
    let dsn = url::Url::parse(dsn).map_err(EnvelopeError::InvalidDsn)?;

    let host = dsn.host_str().unwrap_or_default();
    if host != INGEST_HOST {
        return Err(EnvelopeError::ForeignHost(host.to_owned()));
    }
    let project = dsn.path().trim_matches('/');
    if project != PROJECT_ID {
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

/// Makes `ring` the process-wide rustls crypto provider: reqwest's
/// `rustls-no-provider` feature panics at client construction when none is
/// installed. Installing fails only when a provider is already set, which is
/// fine, so that result is ignored.
fn install_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// Builds the HTTP client, first installing the crypto provider.
///
/// Certificates come from the platform's trust store, and `build` fails when
/// that store is empty (a minimal container without CA certificates). That is
/// returned as an error, unlike `Client::new`, which would panic.
fn build_client() -> Result<reqwest::Client, reqwest::Error> {
    install_crypto_provider();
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
pub(crate) async fn forward(envelope: Bytes) -> Result<reqwest::StatusCode, reqwest::Error> {
    let upstream = format!("https://{INGEST_HOST}/api/{PROJECT_ID}/envelope/");
    send(&client()?, &upstream, envelope).await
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

    const VALID_DSN: &str = "https://c5757f769377fa9b99d42e5956213cbb@o4512171156045824.ingest.de.sentry.io/4512175383314512";

    fn envelope_with_dsn(dsn: &str) -> Vec<u8> {
        format!("{{\"dsn\":\"{dsn}\"}}\n{{}}\n{{}}").into_bytes()
    }

    /// reqwest 0.13 panics while building a client when rustls has no crypto
    /// provider, so this guards the explicit `ring` installation. It also needs
    /// a system trust store, which every CI runner and the Docker image have.
    #[test]
    fn http_client_builds_with_the_ring_tls_provider() {
        assert!(build_client().is_ok());
    }

    /// Runs `f` with a subscriber that records every event, returning its
    /// result and the formatted log lines.
    fn capture_logs<T>(f: impl FnOnce() -> T) -> (T, String) {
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
            .with_max_level(tracing::Level::TRACE)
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
        // Each test may run alone, so do not rely on another one installing it.
        install_crypto_provider();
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
        assert!(check_envelope(&envelope_with_dsn(VALID_DSN)).is_ok());
    }

    #[test]
    fn rejects_empty_body() {
        assert!(matches!(
            check_envelope(b""),
            Err(EnvelopeError::MissingHeader)
        ));
    }

    #[test]
    fn rejects_header_that_is_not_json() {
        assert!(matches!(
            check_envelope(b"not json\n{}"),
            Err(EnvelopeError::InvalidHeader(_))
        ));
    }

    #[test]
    fn rejects_header_without_dsn() {
        assert!(matches!(
            check_envelope(b"{\"event_id\":\"abc\"}\n{}"),
            Err(EnvelopeError::MissingDsn)
        ));
    }

    #[test]
    fn rejects_dsn_that_is_not_a_url() {
        assert!(matches!(
            check_envelope(&envelope_with_dsn("not a dsn")),
            Err(EnvelopeError::InvalidDsn(_))
        ));
    }

    #[test]
    fn rejects_dsn_for_another_host() {
        let dsn = "https://key@o1.ingest.sentry.io/4512175383314512";
        match check_envelope(&envelope_with_dsn(dsn)) {
            Err(EnvelopeError::ForeignHost(host)) => assert_eq!(host, "o1.ingest.sentry.io"),
            other => panic!("expected ForeignHost, got {other:?}"),
        }
    }

    #[test]
    fn rejects_dsn_for_another_project() {
        let dsn = "https://key@o4512171156045824.ingest.de.sentry.io/999";
        match check_envelope(&envelope_with_dsn(dsn)) {
            Err(EnvelopeError::ForeignProject(project)) => assert_eq!(project, "999"),
            other => panic!("expected ForeignProject, got {other:?}"),
        }
    }
}
