//! `rhizome-server` — HTTP server library for the `rhizome web` subcommand.
//!
//! The server serves the compiled [`web`](https://github.com/Wint3rmute/Rhizome/tree/main/web)
//! frontend over HTTP and gives the browser-based virtual filesystem (VFS) a
//! place to keep its projects on disk: one directory of ordinary files per
//! project, so a data dir is a plain directory tree (folder mode, proposal
//! 0007). No authentication or authorization is implemented yet — the server
//! assumes a trusted, public environment.
#![deny(clippy::all)]
#![deny(missing_docs)]
#![deny(clippy::missing_docs_in_private_items)]
#![deny(warnings)]

/// HTTP server layer: router assembly and handlers.
pub mod server;

/// Signal handling for graceful shutdown.
pub mod signal;

/// Compile-time embedding of the web frontend.
pub mod assets;

/// Proof-of-concept MCP endpoint exposing `fetch_projects`.
pub mod mcp;

/// The generated `/llms.txt` index for LLM clients.
pub mod llms;

/// The generated `/.well-known/ard.json` agentic resource discovery manifest.
pub mod ard;

/// Filesystem persistence for the VFS API: one directory per project.
pub mod storage;

/// The SQLite database behind database mode (proposal 0007).
pub mod db;

/// Database mode's store: projects and their history in SQLite.
pub mod database;

/// The storage boundary every server mode implements (proposal 0007).
pub mod store;

/// In-memory browser sessions for folder mode (proposal 0007).
pub mod sessions;

/// Per-project edit locks: one in-memory holder per project (proposal 0004).
pub mod locks;

/// Forwarding of browser Sentry envelopes to Sentry.
pub mod sentry;
