//! `rhizome-server` — HTTP server library for the `rhizome web` subcommand.
//!
//! The server serves the compiled [`web`](https://github.com/Wint3rmute/Rhizome/tree/main/web)
//! frontend over HTTP and gives the browser-based virtual filesystem (VFS) a
//! place to keep its projects on disk: one directory of ordinary files per
//! project, so a data dir is a plain directory tree (folder mode, proposal
//! 0007), or in one SQLite database with accounts and history (database
//! mode, the default).
#![deny(clippy::all)]
#![deny(missing_docs)]
#![deny(clippy::missing_docs_in_private_items)]
#![deny(warnings)]

/// HTTP server layer: router assembly and handlers.
pub mod server;

/// Prometheus metrics: HTTP request instrumentation and the scrape endpoint.
mod metrics;

/// How many API requests each caller has made lately, in memory.
pub mod usage;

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

/// Browser sessions and who sent a request (proposal 0007).
pub mod sessions;

/// Accounts, sessions and access tokens for database mode (proposal 0007).
pub mod accounts;

/// Roles, visibility and the one rule for who may do what (proposal 0007).
pub mod access;

/// The account routes of the HTTP API (proposal 0007).
pub(crate) mod account_api;

/// The activity feed and audit trail routes of the HTTP API (proposal 0007).
pub(crate) mod activity_api;

/// The group and handle routes of the HTTP API (proposal 0007).
pub(crate) mod group_api;

/// A project's revisions and baselines (proposal 0007).
pub mod history;
/// What each revision changed in model terms (proposal 0007).
pub(crate) mod model_diffs;
pub mod threads;

/// Tells open sockets that an account's inbox changed.
pub mod inboxes;

/// Embed links to one view of a project (proposal 0007).
pub mod embeds;

/// Settings an admin changes without a redeploy (proposal 0007).
pub mod settings;

/// The history and baseline routes of the HTTP API (proposal 0007).
pub(crate) mod history_api;
pub(crate) mod threads_api;

/// The embed link and settings routes of the HTTP API (proposal 0007).
pub(crate) mod embeds_api;

/// The audit trail and the activity feed (proposal 0007).
pub mod events;

/// Per-project edit locks: one in-memory holder per project (proposal 0004).
pub mod locks;

/// Forwarding of browser Sentry envelopes to Sentry.
pub mod sentry;

/// Which web pages are this server's own.
pub mod origin;
/// The saves each tab made out of each other, for the last one of a closing tab.
pub(crate) mod save_chain;
#[cfg(test)]
mod slow_store;

/// Live project updates: the hub that tells open tabs what changed.
pub(crate) mod live;

/// The store wrapper that announces every change to the live hub.
pub(crate) mod live_store;

/// The `/api/live` WebSocket that carries live updates to the web app.
pub(crate) mod live_api;
