//! The `/.well-known/ard.json` Agentic Resource Discovery manifest.
//!
//! See <https://agenticresourcediscovery.org/spec>. Like [`crate::llms`], it
//! is generated from sources that already exist so it cannot go stale:
//!
//! - the MCP endpoint, described inline as a server card whose tool list is
//!   read from the live tool dispatch table;
//! - the `/llms.txt` index.
//!
//! Adding an MCP tool changes the served manifest with no further edit.

use std::sync::OnceLock;

use serde_json::{Value, json};

use crate::mcp;

/// Builds the manifest from an explicit tool list, so tests can feed
/// fixtures. `tools` holds `(name, description)` pairs.
fn build(tools: &[(String, String)]) -> Value {
    let host = rhizome_core::PUBLIC_HOST;
    let url = rhizome_core::PUBLIC_URL;
    let tool_names: Vec<&str> = tools.iter().map(|(name, _)| name.as_str()).collect();
    let tool_cards: Vec<Value> = tools
        .iter()
        .map(|(name, description)| json!({ "name": name, "description": description }))
        .collect();
    json!({
        "entries": [
            {
                "identifier": format!("urn:air:{host}:mcp-server"),
                "displayName": "Rhizome MCP server",
                "type": "application/mcp-server-card+json",
                "description": "Read and edit Rhizome systems engineering models \
                    (components, systems, protocols, connections) over the Model \
                    Context Protocol.",
                "version": rhizome_core::VERSION,
                "representativeQueries": [
                    "list my Rhizome projects",
                    "add a component definition to a Rhizome model",
                    "connect two component instances in a system",
                    "check a Rhizome project for errors"
                ],
                "capabilities": tool_names,
                "tags": ["mbse", "systems-engineering", "architecture", "hcl"],
                "data": {
                    "serverInfo": {
                        "name": "rhizome",
                        "title": "Rhizome",
                        "version": rhizome_core::VERSION
                    },
                    "transport": {
                        "type": "streamable-http",
                        "endpoint": format!("{url}/mcp")
                    },
                    "capabilities": { "tools": {} },
                    "tools": tool_cards
                }
            },
            {
                "identifier": format!("urn:air:{host}:llms-txt"),
                "displayName": "Rhizome documentation index (llms.txt)",
                "type": "text/markdown",
                "description": "Index of the Rhizome book chapters and MCP tools for LLM clients.",
                "representativeQueries": [
                    "how do I describe a system in Rhizome",
                    "Rhizome HCL language reference",
                    "which MCP tools does Rhizome offer"
                ],
                "url": format!("{url}/llms.txt")
            }
        ]
    })
}

/// The `/.well-known/ard.json` body, built once per process.
#[must_use]
pub fn render() -> &'static str {
    static BODY: OnceLock<String> = OnceLock::new();
    // `{:#}` is `Value`'s infallible pretty-printer.
    BODY.get_or_init(|| format!("{:#}", build(&mcp::tool_summaries())))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The identifier pattern from the ARD entry JSON schema, checked by hand
    /// (publisher is a domain, then one or two non-empty segments).
    fn is_valid_urn(identifier: &str) -> bool {
        let Some(rest) = identifier.strip_prefix("urn:air:") else {
            return false;
        };
        let parts: Vec<&str> = rest.split(':').collect();
        (2..=3).contains(&parts.len())
            && parts.iter().all(|p| !p.is_empty())
            && parts[0]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    }

    #[test]
    fn the_mcp_server_reports_the_build_version() {
        let manifest: Value = serde_json::from_str(render()).unwrap();
        let server = &manifest["entries"][0];
        assert_eq!(server["version"], rhizome_core::VERSION);
        assert_eq!(
            server["data"]["serverInfo"]["version"],
            rhizome_core::VERSION
        );
    }

    #[test]
    fn every_entry_meets_the_ard_requirements() {
        let manifest: Value = serde_json::from_str(render()).unwrap();
        let entries = manifest["entries"].as_array().unwrap();
        assert_ne!(entries.len(), 0);
        for entry in entries {
            let identifier = entry["identifier"].as_str().unwrap();
            assert!(is_valid_urn(identifier), "bad identifier {identifier}");
            assert!(entry["displayName"].is_string(), "{identifier}");
            let media_type = entry["type"].as_str().unwrap();
            assert!(
                media_type.parse::<mime_guess::mime::Mime>().is_ok(),
                "bad type {media_type}"
            );
            // Exactly one of `url` / `data`.
            assert_ne!(
                entry.get("url").is_some(),
                entry.get("data").is_some(),
                "{identifier}"
            );
            let queries = entry["representativeQueries"].as_array().unwrap();
            assert!((2..=5).contains(&queries.len()), "{identifier}");
            assert!(queries.iter().all(Value::is_string), "{identifier}");
        }
    }

    #[test]
    fn mcp_entry_lists_every_tool() {
        let tools = vec![("do_it".to_string(), "Does it.".to_string())];
        let manifest = build(&tools);
        let mcp = &manifest["entries"][0];
        assert_eq!(mcp["capabilities"], json!(["do_it"]));
        assert_eq!(mcp["data"]["tools"][0]["name"], "do_it");
        assert_eq!(
            mcp["data"]["transport"]["endpoint"],
            format!("{}/mcp", rhizome_core::PUBLIC_URL)
        );
    }

    #[test]
    fn real_manifest_has_the_live_tools() {
        let manifest: Value = serde_json::from_str(render()).unwrap();
        let capabilities = manifest["entries"][0]["capabilities"].as_array().unwrap();
        assert!(capabilities.iter().any(|c| c == "fetch_projects"));
        assert_eq!(capabilities.len(), mcp::tool_summaries().len());
    }
}
