//! Which web pages are this server's own.
//!
//! A WebSocket cannot carry the CSRF header, so the live socket is opened
//! only for pages of this server's own origin: the same scheme, host and
//! port. The server itself speaks plain HTTP and cannot see how a page
//! reached it through a proxy, so the origin is either configured
//! ([`crate::origin::PublicOrigin`]) or worked out from what the proxy passes on.

use axum::http::{HeaderMap, header};
use url::Url;

/// The origin the server is reached at, as configured: `https://host[:port]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicOrigin(url::Origin);

impl PublicOrigin {
    /// Parses the URL the server is reached at.
    ///
    /// # Errors
    ///
    /// Fails when the value is not an `http` or `https` URL, or when it names
    /// more than an origin (a path, a query, a user).
    pub fn parse(value: &str) -> Result<Self, String> {
        let url = Url::parse(value).map_err(|err| format!("not a valid URL: {err}"))?;
        if !matches!(url.scheme(), "http" | "https") {
            return Err("must start with http:// or https://".to_owned());
        }
        let extra = url.path() != "/"
            || url.query().is_some()
            || url.fragment().is_some()
            || !url.username().is_empty()
            || url.password().is_some();
        if extra {
            return Err("must be only a scheme, a host and a port".to_owned());
        }
        Ok(Self(url.origin()))
    }
}

/// Whether a request comes from a page of this server's own origin, which is
/// `public` when that is configured.
///
/// Otherwise it is the host the browser asked for (`Host`), over the scheme
/// a proxy says it used (`x-forwarded-proto`, which a page cannot set on a
/// WebSocket), or plain HTTP without a proxy.
///
/// A request without an `Origin` header does not come from a browser page, so
/// it cannot ride on a visitor's cookie, and is let through.
pub(crate) fn is_own_page(headers: &HeaderMap, public: Option<&PublicOrigin>) -> bool {
    let Some(origin) = headers.get(header::ORIGIN) else {
        return true;
    };
    let page = origin
        .to_str()
        .ok()
        .and_then(|origin| Url::parse(origin).ok())
        .map(|page| page.origin());
    let own = public
        .map(|public| public.0.clone())
        .or_else(|| requested_origin(headers));
    // Two origins without a host ("null") are never the same.
    let same = page.is_some() && page == own;
    if !same {
        tracing::warn!(
            page = ?origin,
            own = %own.map_or_else(|| "unknown".to_owned(), |own| own.ascii_serialization()),
            "refused a live socket to a page of another origin; behind a proxy, set RHIZOME_PUBLIC_URL or have it send x-forwarded-proto"
        );
    }
    same
}

/// The origin the browser sent this request to, as far as its headers tell.
fn requested_origin(headers: &HeaderMap) -> Option<url::Origin> {
    let host = headers.get(header::HOST)?.to_str().ok()?.trim();
    let forwarded = match headers.get("x-forwarded-proto") {
        // The first one is what the browser used.
        Some(proto) => proto.to_str().ok()?.split(',').next()?.trim(),
        None => "http",
    };
    // Some proxies name the scheme of the socket, not of the page.
    let scheme = match forwarded.to_ascii_lowercase().as_str() {
        "https" | "wss" => "https",
        "http" | "ws" => "http",
        _ => return None,
    };
    Some(Url::parse(&format!("{scheme}://{host}")).ok()?.origin())
}

#[cfg(test)]
mod tests {
    use axum::http::{HeaderName, HeaderValue};

    use super::*;

    /// Whether a page at `origin` may open a socket, given the other headers.
    fn allowed(origin: &str, others: &[(&str, &str)], public: Option<&str>) -> bool {
        let mut headers = HeaderMap::new();
        for (name, value) in [&[("origin", origin)], others].concat() {
            headers.insert(
                HeaderName::from_bytes(name.as_bytes()).unwrap(),
                HeaderValue::from_str(value).unwrap(),
            );
        }
        let public = public.map(|url| PublicOrigin::parse(url).unwrap());
        is_own_page(&headers, public.as_ref())
    }

    #[test]
    fn a_direct_server_is_plain_http() {
        let same = |origin: &str, host: &str| allowed(origin, &[("host", host)], None);
        assert!(same("http://localhost:8080", "localhost:8080"));
        assert!(same("http://LocalHost:8080", "localhost:8080"));
        assert!(same("http://[::1]:8080", "[::1]:8080"));
        assert!(same("http://rhizome.example", "rhizome.example"));
        assert!(same("http://rhizome.example", "rhizome.example:80"));

        assert!(!same("https://localhost:8080", "localhost:8080"));
        assert!(!same("https://rhizome.example", "rhizome.example"));
        assert!(!same("https://rhizome.example", "rhizome.example:443"));
        assert!(!same("http://localhost:5173", "localhost:8080"));
        assert!(!same("http://evil.example", "rhizome.example"));
        assert!(!same("http://rhizome.example.evil", "rhizome.example"));
        assert!(!same("null", "rhizome.example"));
        assert!(!same("null", "null"));
        assert!(!allowed("http://rhizome.example", &[], None));
    }

    #[test]
    fn a_proxy_names_the_scheme() {
        let proxied = |origin: &str, host: &str, proto: &str| {
            allowed(
                origin,
                &[("host", host), ("x-forwarded-proto", proto)],
                None,
            )
        };
        let host = "rhizome.example";
        assert!(proxied("https://rhizome.example", host, "https"));
        assert!(proxied("https://rhizome.example", host, "HTTPS, http"));
        assert!(proxied("https://rhizome.example", host, "wss"));
        assert!(proxied("http://rhizome.example", host, "ws"));
        assert!(proxied(
            "https://rhizome.example",
            "rhizome.example:443",
            "https"
        ));
        assert!(proxied(
            "https://rhizome.example:8443",
            "rhizome.example:8443",
            "https"
        ));

        assert!(!proxied("http://rhizome.example", host, "https"));
        assert!(!proxied("https://rhizome.example", host, "http"));
        assert!(!proxied("https://rhizome.example", host, "gopher"));
        assert!(!proxied("https://rhizome.example:8443", host, "https"));
        assert!(!proxied("https://evil.example", host, "https"));
        // The scheme's own port, not the other one's.
        assert!(!proxied(
            "https://rhizome.example",
            "rhizome.example:80",
            "https"
        ));
    }

    #[test]
    fn a_configured_origin_is_the_only_one() {
        let public = Some("https://rhizome.example");
        // Whatever the proxy makes of the headers.
        let inner = [("host", "10.0.0.7:8080")];
        assert!(allowed("https://rhizome.example", &inner, public));
        assert!(allowed("https://rhizome.example:443", &inner, public));
        assert!(allowed("https://rhizome.example", &[], public));

        assert!(!allowed("http://10.0.0.7:8080", &inner, public));
        assert!(!allowed("http://rhizome.example", &inner, public));
        assert!(!allowed("https://rhizome.example:8443", &inner, public));
        assert!(!allowed("https://evil.example", &inner, public));
        assert!(!allowed("null", &inner, public));
    }

    #[test]
    fn a_request_without_an_origin_is_not_a_page() {
        // Nothing to hijack.
        assert!(is_own_page(&HeaderMap::new(), None));
        let public = PublicOrigin::parse("https://rhizome.example").unwrap();
        assert!(is_own_page(&HeaderMap::new(), Some(&public)));
    }

    #[test]
    fn a_public_url_is_only_an_origin() {
        for good in ["https://rhizome.example", "http://localhost:8080/"] {
            assert!(PublicOrigin::parse(good).is_ok(), "{good}");
        }
        for bad in [
            "rhizome.example",
            "ftp://rhizome.example",
            "https://rhizome.example/app",
            "https://rhizome.example/?a",
            "https://ada@rhizome.example",
            "",
        ] {
            assert!(PublicOrigin::parse(bad).is_err(), "{bad}");
        }
    }
}
