//! stdio LSP server loop: `initialize` → overlay compile → `publishDiagnostics`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use anyhow::Context as _;
use lsp_server::{Connection, Message, Notification, Request, RequestId};
use lsp_types::notification::Notification as NotificationTrait;
use lsp_types::request::Request as RequestTrait;
use lsp_types::{
    DidChangeTextDocumentParams, DidChangeWatchedFilesParams, DidCloseTextDocumentParams,
    DidOpenTextDocumentParams, InitializeParams, PublishDiagnosticsParams, ServerCapabilities,
    TextDocumentSyncCapability, TextDocumentSyncKind, notification::PublishDiagnostics,
};

/// Convert an LSP file URI to a filesystem path, canonicalized.
///
/// Canonicalization collapses symlinked workspace roots (macOS `/tmp` →
/// `/private/tmp`) so an open buffer always matches its project file.
#[must_use]
pub(crate) fn uri_to_path(uri: &lsp_types::Uri) -> Option<PathBuf> {
    let path = url::Url::parse(uri.as_str())
        .ok()
        .and_then(|url| url.to_file_path().ok());
    if path.is_none() {
        tracing::debug!(
            uri = uri.as_str(),
            "ignoring URI that is not a local file path"
        );
    }
    path.map(|path| crate::canonicalize(&path))
}

/// Convert a filesystem path to an LSP file URI.
#[must_use]
pub(crate) fn path_to_uri(path: &Path) -> Option<lsp_types::Uri> {
    let url = url::Url::from_file_path(path).ok()?;
    // `url` follows the WHATWG rules and leaves a few characters bare that the
    // stricter RFC 3986 parser behind `lsp_types::Uri` rejects.
    url.as_str()
        .replace('[', "%5B")
        .replace(']', "%5D")
        .replace('^', "%5E")
        .replace('|', "%7C")
        .parse()
        .inspect_err(|err| tracing::warn!(%url, %err, "cannot express path as an LSP URI"))
        .ok()
}

/// Workspace root from LSP initialize params, falling back to `cwd`.
///
/// The result is canonicalized so `strip_prefix` in project discovery sees
/// through symlinks.
#[must_use]
pub(crate) fn workspace_root(
    params: &InitializeParams,
    root_uri: Option<&lsp_types::Uri>,
) -> PathBuf {
    if let Some(folders) = params.workspace_folders.as_ref()
        && let Some(first) = folders.first()
        && let Some(path) = uri_to_path(&first.uri)
    {
        return path;
    }
    if let Some(uri) = root_uri
        && let Some(path) = uri_to_path(uri)
    {
        return path;
    }
    std::env::current_dir()
        .ok()
        .map_or_else(|| PathBuf::from("."), |cwd| crate::canonicalize(&cwd))
}

/// JSON-RPC `MethodNotFound` code (`-32601`).
///
/// Named here because `lsp_server::ErrorCode` exposes no `i32` conversion
/// and the workspace denies `as` casts.
const METHOD_NOT_FOUND_CODE: i32 = -32601;

/// JSON-RPC `InvalidParams` code (`-32602`).
const INVALID_PARAMS_CODE: i32 = -32602;

/// Cached compile: the last result plus the file texts it was built from.
///
/// Hover, definition and formatting reuse this instead of recompiling on
/// every request; it is cleared whenever the open buffers change or a save
/// (or watched-file event) suggests the disk did.
struct Cached {
    /// The last compile result.
    result: rhizome_core::CompileResult,
    /// Project file contents at compile time, by canonical path.
    texts: HashMap<PathBuf, String>,
}

/// Run the LSP server over stdio until `shutdown` + `exit`.
///
/// The workspace root comes from the client's `initialize` params and is the
/// project root: only `main.hcl`, `views/**.hcl` and `docs/**.md` under it are
/// compiled. When the root holds no `main.hcl` the server still answers (with
/// empty diagnostics) and activates once a `main.hcl` buffer opens or appears.
///
/// # Errors
///
/// Returns an error when stdio setup, initialization, or the message loop
/// fails.
pub fn run_stdio_server(warning_level: rhizome_core::WarningLevel) -> anyhow::Result<()> {
    let (connection, io_threads) = Connection::stdio();
    // `serve` consumes the connection: its sender must be dropped before the
    // join, or the writer thread waits for more messages forever.
    serve(connection, warning_level)?;
    io_threads.join()?;
    Ok(())
}

/// Serve one client over `connection`: initialize, then handle messages
/// until `shutdown` + `exit`.
///
/// # Errors
///
/// Returns an error when initialization or the message loop fails.
pub fn serve(
    connection: Connection,
    warning_level: rhizome_core::WarningLevel,
) -> anyhow::Result<()> {
    let capabilities = serde_json::to_value(ServerCapabilities {
        text_document_sync: Some(TextDocumentSyncCapability::Kind(TextDocumentSyncKind::FULL)),
        hover_provider: Some(lsp_types::HoverProviderCapability::Simple(true)),
        document_formatting_provider: Some(lsp_types::OneOf::Left(true)),
        document_symbol_provider: Some(lsp_types::OneOf::Left(true)),
        definition_provider: Some(lsp_types::OneOf::Left(true)),
        ..Default::default()
    })
    .context("server capabilities serialize")?;
    let init_params = connection.initialize(capabilities)?;
    // `rootUri` is deprecated in favour of `workspaceFolders`, but clients
    // without folder support still send only that.
    let root_uri = init_params
        .get("rootUri")
        .and_then(|value| serde_json::from_value::<lsp_types::Uri>(value.clone()).ok());
    let params: InitializeParams =
        serde_json::from_value(init_params).context("initialize params deserialize")?;
    let root = workspace_root(&params, root_uri.as_ref());
    tracing::info!(root = %root.display(), "LSP server initialized");

    let mut server = Server {
        connection,
        root,
        warning_level,
        open: HashMap::new(),
        published: HashSet::new(),
        cached: None,
        validated: None,
        needs_publish: false,
    };
    server.register_watched_files();
    server.publish_all();
    server.run()
}

/// State of one client session.
struct Server {
    /// The client connection.
    connection: Connection,
    /// The project root (the client's workspace folder, canonicalized).
    root: PathBuf,
    /// Warning level diagnostics are compiled at.
    warning_level: rhizome_core::WarningLevel,
    /// Open editor buffers, by canonical path; they shadow the files on disk.
    open: HashMap<PathBuf, String>,
    /// Files whose last publish carried diagnostics. They are published again
    /// on the next pass, even when empty, so the client clears fixed files.
    published: HashSet<PathBuf>,
    /// Last compile plus the texts it was built from, if any.
    cached: Option<Cached>,
    /// What the project's validators found, or `None` when they have to run
    /// again. They run when a file is opened, saved or changed on disk, not for
    /// every edit: a script may take seconds.
    validated: Option<Vec<rhizome_core::Diagnostic>>,
    /// Whether buffers or the disk changed since the last publish.
    needs_publish: bool,
}

impl Server {
    /// Text of `path`: the open buffer, the cached compile texts, else disk.
    ///
    /// One read covers hover, definition, symbols and formatting; callers
    /// slice lines from it instead of re-reading the file.
    #[must_use]
    fn text(&self, path: &Path) -> Option<String> {
        if let Some(buffer) = self.open.get(path) {
            return Some(buffer.clone());
        }
        if let Some(cached) = self.cached.as_ref()
            && let Some(known) = cached.texts.get(path)
        {
            return Some(known.clone());
        }
        std::fs::read_to_string(path).ok()
    }

    /// Ensure [`Self::cached`] is populated, compiling once when needed.
    fn ensure_cached(&mut self) {
        if self.cached.is_some() {
            return;
        }
        let sources = crate::sources_with_overlay(&self.root, &self.open);
        let mut result = if sources.is_empty() {
            rhizome_core::CompileResult {
                model: None,
                diagnostics: Vec::new(),
            }
        } else {
            rhizome_core::compile_with_warning_level(&sources, self.warning_level)
        };
        let warnings = self.validated.get_or_insert_with(|| {
            let mut sources = sources.clone();
            sources.extend(crate::scripts_with_overlay(&self.root, &self.open));
            let mut warnings = rhizome_core::run_validators(&self.root, &sources);
            warnings.retain(|warning| self.warning_level.reports(warning.code));
            warnings
        });
        result.diagnostics.extend(warnings.iter().cloned());
        let mut texts = HashMap::new();
        for source in &sources {
            texts.insert(PathBuf::from(&source.filename), source.content.clone());
        }
        self.cached = Some(Cached { result, texts });
    }

    /// [`Self::invalidate`], and have the validators run again as well.
    fn revalidate(&mut self) {
        self.validated = None;
        self.invalidate();
    }

    /// Mark the cached compile stale; the next idle moment recompiles once.
    fn invalidate(&mut self) {
        self.cached = None;
        self.needs_publish = true;
    }

    /// Ask the client to send `workspace/didChangeWatchedFiles`.
    ///
    /// Files changed outside the editor (the web app, `git checkout`) only
    /// show up through this; without it the server would keep serving stale
    /// diagnostics until the next editor event.
    fn register_watched_files(&self) {
        use lsp_types::request::RegisterCapability;
        let watchers = vec![
            lsp_types::FileSystemWatcher {
                glob_pattern: lsp_types::GlobPattern::String("**/*.hcl".to_owned()),
                kind: None,
            },
            lsp_types::FileSystemWatcher {
                glob_pattern: lsp_types::GlobPattern::String("**/*.md".to_owned()),
                kind: None,
            },
            lsp_types::FileSystemWatcher {
                glob_pattern: lsp_types::GlobPattern::String("**/scripts/**/*.js".to_owned()),
                kind: None,
            },
        ];
        let options = lsp_types::DidChangeWatchedFilesRegistrationOptions { watchers };
        let Ok(register_options) = serde_json::to_value(options) else {
            tracing::warn!("cannot serialize watched-files registration; skipping");
            return;
        };
        let params = lsp_types::RegistrationParams {
            registrations: vec![lsp_types::Registration {
                id: String::from("rhizome-watched-files"),
                method: String::from(
                    <lsp_types::notification::DidChangeWatchedFiles as NotificationTrait>::METHOD,
                ),
                register_options: Some(register_options),
            }],
        };
        let request = Request::new(
            RequestId::from(String::from("rhizome-register-watched-files")),
            String::from(<RegisterCapability as RequestTrait>::METHOD),
            params,
        );
        if self
            .connection
            .sender
            .send(Message::Request(request))
            .is_err()
        {
            tracing::debug!("client connection closed; skipping watched-files registration");
        }
    }

    /// Handle messages until `shutdown` + `exit`.
    fn run(mut self) -> anyhow::Result<()> {
        while let Ok(message) = self.connection.receiver.recv() {
            match message {
                Message::Request(request) => {
                    if self.connection.handle_shutdown(&request)? {
                        if self.needs_publish {
                            self.publish_all();
                        }
                        break;
                    }
                    self.handle_request(request);
                }
                Message::Response(_) => {}
                Message::Notification(notification) => self.handle_notification(notification),
            }
            // Coalesce bursts: when several `didChange`s are queued, only the
            // latest recompiles. Requests in between still compile once via
            // `ensure_cached`, and the publish below reuses that result.
            if self.connection.receiver.is_empty() && self.needs_publish {
                self.publish_all();
            }
        }
        Ok(())
    }

    /// Route one notification; mark stale instead of recompiling immediately.
    fn handle_notification(&mut self, notification: Notification) {
        use lsp_types::notification::{
            DidChangeTextDocument, DidChangeWatchedFiles, DidCloseTextDocument,
            DidOpenTextDocument, DidSaveTextDocument,
        };
        if notification.method == <DidOpenTextDocument as NotificationTrait>::METHOD {
            let Ok(params): Result<DidOpenTextDocumentParams, _> =
                serde_json::from_value(notification.params)
            else {
                tracing::warn!("malformed textDocument/didOpen params; ignoring");
                return;
            };
            let Some(path) = uri_to_path(&params.text_document.uri) else {
                return;
            };
            self.open.insert(path, params.text_document.text);
            self.revalidate();
            return;
        }
        if notification.method == <DidChangeTextDocument as NotificationTrait>::METHOD {
            let Ok(params): Result<DidChangeTextDocumentParams, _> =
                serde_json::from_value(notification.params)
            else {
                tracing::warn!("malformed textDocument/didChange params; ignoring");
                return;
            };
            let Some(path) = uri_to_path(&params.text_document.uri) else {
                return;
            };
            if !self.open.contains_key(&path) {
                tracing::debug!(path = %path.display(), "didChange for a buffer that was never opened; ignoring");
                return;
            }
            let Some(change) = params.content_changes.into_iter().last() else {
                return;
            };
            self.open.insert(path, change.text);
            self.invalidate();
            return;
        }
        if notification.method == <DidCloseTextDocument as NotificationTrait>::METHOD {
            let Ok(params): Result<DidCloseTextDocumentParams, _> =
                serde_json::from_value(notification.params)
            else {
                tracing::warn!("malformed textDocument/didClose params; ignoring");
                return;
            };
            let Some(path) = uri_to_path(&params.text_document.uri) else {
                return;
            };
            self.open.remove(&path);
            self.revalidate();
            return;
        }
        if notification.method == <DidSaveTextDocument as NotificationTrait>::METHOD {
            // Saving changes nothing in the overlay, but files on disk may
            // have changed meanwhile.
            self.revalidate();
            return;
        }
        if notification.method == <DidChangeWatchedFiles as NotificationTrait>::METHOD {
            let Ok(_params): Result<DidChangeWatchedFilesParams, _> =
                serde_json::from_value(notification.params)
            else {
                tracing::warn!("malformed workspace/didChangeWatchedFiles params; ignoring");
                return;
            };
            self.revalidate();
        }
    }

    /// Recompile (when stale) and publish diagnostics for every open file,
    /// every file that has diagnostics, and every file that had some last
    /// time (so closed files with errors still surface, and fixed files
    /// clear).
    fn publish_all(&mut self) {
        self.ensure_cached();
        let Some(cached) = self.cached.as_ref() else {
            return;
        };
        let grouped = crate::group_diagnostics_by_file(&cached.result.diagnostics);

        let mut paths: Vec<&PathBuf> = self
            .open
            .keys()
            .chain(grouped.keys())
            .chain(&self.published)
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        paths.sort();

        for path in paths {
            let Some(uri) = path_to_uri(path) else {
                continue;
            };
            let text = self.text(path);
            let published: Vec<lsp_types::Diagnostic> = grouped
                .get(path)
                .into_iter()
                .flatten()
                .filter_map(|diagnostic| {
                    let line_text = diagnostic.line.and_then(|line| {
                        text.as_ref()
                            .and_then(|known| crate::line_in_text(known, line))
                    });
                    crate::diagnostic_to_lsp(diagnostic, line_text.as_deref())
                })
                .collect();
            let params = PublishDiagnosticsParams {
                uri,
                diagnostics: published,
                version: None,
            };
            let notification = Notification::new(
                <PublishDiagnostics as NotificationTrait>::METHOD.to_owned(),
                params,
            );
            if self
                .connection
                .sender
                .send(Message::Notification(notification))
                .is_err()
            {
                break;
            }
        }
        self.published = grouped.into_keys().collect();
        self.needs_publish = false;
    }

    /// Dispatch one request through a typed handler.
    ///
    /// When the method matches `R` but the params do not deserialize, answer
    /// `InvalidParams` instead of the silent null the untyped path returned.
    fn on<R>(
        &mut self,
        request: Request,
        handle: impl FnOnce(&mut Self, RequestId, &R::Params),
    ) -> Option<Request>
    where
        R: RequestTrait,
    {
        if request.method != R::METHOD {
            return Some(request);
        }
        let Request { id, params, .. } = request;
        match serde_json::from_value::<R::Params>(params) {
            Ok(parsed) => {
                handle(self, id, &parsed);
            }
            Err(err) => {
                tracing::warn!(method = R::METHOD, %err, "malformed LSP params; answering InvalidParams");
                self.respond_invalid_params(
                    id,
                    format!("malformed {method}: {err}", method = R::METHOD),
                );
            }
        }
        None
    }

    /// Dispatch one request to its handler; unknown methods get `MethodNotFound`.
    fn handle_request(&mut self, request: Request) {
        use lsp_types::request::{DocumentSymbolRequest, Formatting, GotoDefinition, HoverRequest};
        let Some(request) = self.on::<Formatting>(request, Self::handle_formatting) else {
            return;
        };
        let Some(request) = self.on::<DocumentSymbolRequest>(request, Self::handle_document_symbol)
        else {
            return;
        };
        let Some(request) = self.on::<GotoDefinition>(request, Self::handle_definition) else {
            return;
        };
        let Some(request) = self.on::<HoverRequest>(request, Self::handle_hover) else {
            return;
        };
        self.respond_method_not_found(request);
    }

    /// Send a response: the JSON value, or null when the request had no answer.
    fn respond(&self, id: RequestId, result: Option<impl serde::Serialize>) {
        let response = lsp_server::Response {
            id,
            response_result: Ok(result.map_or(serde_json::Value::Null, |value| {
                serde_json::to_value(value).unwrap_or_else(|err| {
                    tracing::error!(%err, "cannot serialize LSP response; answering null");
                    serde_json::Value::Null
                })
            })),
        };
        if self
            .connection
            .sender
            .send(Message::Response(response))
            .is_err()
        {
            tracing::debug!("client connection closed; dropping response");
        }
    }

    /// Answer a request with a JSON-RPC error.
    fn respond_err(&self, id: RequestId, code: i32, message: String) {
        let response = lsp_server::Response::new_err(id, code, message);
        let _ignored = self.connection.sender.send(Message::Response(response));
    }

    /// Answer an unknown request with `MethodNotFound` so the client can move on.
    fn respond_method_not_found(&self, request: Request) {
        tracing::debug!(method = %request.method, "unsupported LSP request");
        let response = lsp_server::Response::new_err(
            request.id,
            METHOD_NOT_FOUND_CODE,
            String::from("method not found"),
        );
        let _ignored = self.connection.sender.send(Message::Response(response));
    }

    /// Answer with `InvalidParams` when params fail to deserialize.
    fn respond_invalid_params(&self, id: RequestId, message: String) {
        self.respond_err(id, INVALID_PARAMS_CODE, message);
    }

    /// Whole-document formatting with the canonical model text.
    fn handle_formatting(&mut self, id: RequestId, params: &lsp_types::DocumentFormattingParams) {
        let Some(path) = uri_to_path(&params.text_document.uri) else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        if path != self.root.join(rhizome_core::PROJECT_MARKER) {
            self.respond(id, None::<serde_json::Value>);
            return;
        }
        let Some(current) = self.text(&path) else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        self.ensure_cached();
        let model = self
            .cached
            .as_ref()
            .and_then(|cached| cached.result.model.as_ref());
        let result = crate::format::format_cached(model, &current).map(|formatted| {
            let end_line = u32::try_from(current.lines().count()).unwrap_or(u32::MAX);
            vec![lsp_types::TextEdit {
                range: lsp_types::Range {
                    start: lsp_types::Position {
                        line: 0,
                        character: 0,
                    },
                    end: lsp_types::Position {
                        line: end_line,
                        character: 0,
                    },
                },
                new_text: formatted,
            }]
        });
        self.respond(id, result);
    }

    /// Outline of the open (or on-disk) file.
    fn handle_document_symbol(&mut self, id: RequestId, params: &lsp_types::DocumentSymbolParams) {
        let result = uri_to_path(&params.text_document.uri).and_then(|path| {
            let text = self.text(&path)?;
            Some(crate::symbols::document_symbols(&text))
        });
        self.respond(id, result);
    }

    /// Jump to the declaration a reference points at.
    fn handle_definition(&mut self, id: RequestId, params: &lsp_types::GotoDefinitionParams) {
        let position = params.text_document_position_params.position;
        let Some(path) = uri_to_path(&params.text_document_position_params.text_document.uri)
        else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        let Some(text) = self.text(&path) else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        self.ensure_cached();
        let model = self
            .cached
            .as_ref()
            .and_then(|cached| cached.result.model.as_ref());
        let Some(model) = model else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        let line = position.line.saturating_add(1);
        let Some((file, target_line)) =
            crate::definition::definition_at(model, &text, &path, line, position.character)
        else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        let target_text = self.text(&file);
        let line_text = target_text
            .as_ref()
            .and_then(|known| crate::line_in_text(known, target_line));
        let Some(uri) = path_to_uri(&file) else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        let range = crate::line_to_range(target_line, line_text.as_deref());
        self.respond(
            id,
            Some(lsp_types::GotoDefinitionResponse::Scalar(
                lsp_types::Location { uri, range },
            )),
        );
    }

    /// Diagnostic messages plus their full reference docs for the hovered line.
    fn handle_hover(&mut self, id: RequestId, params: &lsp_types::HoverParams) {
        let position = params.text_document_position_params.position;
        let Some(path) = uri_to_path(&params.text_document_position_params.text_document.uri)
        else {
            self.respond(id, None::<serde_json::Value>);
            return;
        };
        let line = position.line.saturating_add(1);
        self.ensure_cached();
        let diagnostics = self
            .cached
            .as_ref()
            .map(|cached| cached.result.diagnostics.clone())
            .unwrap_or_default();
        let text = self.text(&path);
        let result = crate::hover::hover_at(&diagnostics, &path, line, |wanted| {
            text.as_ref()
                .and_then(|known| crate::line_in_text(known, wanted))
        });
        self.respond(id, result);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uri_round_trips_through_file_paths() {
        let path = if cfg!(windows) {
            PathBuf::from("C:\\tmp\\main.hcl")
        } else {
            PathBuf::from("/tmp/main.hcl")
        };
        let uri = path_to_uri(&path).expect("path converts to a URI");
        assert_eq!(uri_to_path(&uri), Some(crate::canonicalize(&path)));
    }

    #[test]
    fn paths_with_characters_rfc_3986_forbids_round_trip() {
        let path = PathBuf::from("/tmp/[a] b^c|d #e%f/zażółć.hcl");
        let uri = path_to_uri(&path).expect("path converts to a URI");
        assert_eq!(uri_to_path(&uri), Some(crate::canonicalize(&path)));
    }

    #[test]
    fn workspace_root_prefers_first_workspace_folder() {
        let uri = path_to_uri(Path::new("/proj")).expect("path converts");
        let params = InitializeParams {
            workspace_folders: Some(vec![lsp_types::WorkspaceFolder {
                uri,
                name: String::from("proj"),
            }]),
            ..Default::default()
        };
        assert_eq!(
            workspace_root(&params, None),
            crate::canonicalize(Path::new("/proj"))
        );
    }

    /// Client side of an in-memory session with a server running [`serve`]
    /// on its own thread.
    struct Client {
        /// The client's end of the in-memory connection.
        connection: Connection,
        /// The server thread, joined by [`Client::shutdown`].
        server: std::thread::JoinHandle<anyhow::Result<()>>,
    }

    impl Client {
        /// Start a server and complete the `initialize` handshake at `root`.
        fn start(root: &Path) -> Self {
            let (server_side, connection) = Connection::memory();
            let server = std::thread::spawn(move || {
                serve(server_side, rhizome_core::WarningLevel::Component)
            });
            let client = Self { connection, server };
            client.request(
                1,
                "initialize",
                serde_json::json!({
                    "capabilities": {},
                    "rootUri": path_to_uri(root).expect("root converts"),
                }),
            );
            client.notify("initialized", serde_json::json!({}));
            client
        }

        /// Send a request; its response is skipped by [`Client::publishes`].
        fn request(&self, id: i32, method: &str, params: serde_json::Value) {
            self.connection
                .sender
                .send(Message::Request(Request::new(
                    id.into(),
                    method.to_owned(),
                    params,
                )))
                .expect("server is listening");
        }

        /// Send a notification.
        fn notify(&self, method: &str, params: serde_json::Value) {
            self.connection
                .sender
                .send(Message::Notification(Notification::new(
                    method.to_owned(),
                    params,
                )))
                .expect("server is listening");
        }

        /// Shut the server down; returns every `publishDiagnostics` it sent,
        /// in order, as `(path, diagnostic count)`.
        fn shutdown(self) -> Vec<(PathBuf, usize)> {
            self.request(99, "shutdown", serde_json::Value::Null);
            self.notify("exit", serde_json::Value::Null);
            self.server
                .join()
                .expect("server thread does not panic")
                .expect("server exits cleanly");
            self.connection
                .receiver
                .try_iter()
                .filter_map(|message| match message {
                    Message::Notification(notification)
                        if notification.method == "textDocument/publishDiagnostics" =>
                    {
                        let params: PublishDiagnosticsParams =
                            serde_json::from_value(notification.params).expect("params parse");
                        Some((
                            crate::canonicalize(&uri_to_path(&params.uri).expect("file URI")),
                            params.diagnostics.len(),
                        ))
                    }
                    _ => None,
                })
                .collect()
        }

        /// Shut down and return every server-to-client response.
        fn shutdown_responses(self) -> Vec<lsp_server::Response> {
            self.request(99, "shutdown", serde_json::Value::Null);
            self.notify("exit", serde_json::Value::Null);
            self.server
                .join()
                .expect("server thread does not panic")
                .expect("server exits cleanly");
            self.connection
                .receiver
                .try_iter()
                .filter_map(|message| match message {
                    Message::Response(response) => Some(response),
                    _ => None,
                })
                .collect()
        }
    }

    #[test]
    fn fixed_diagnostics_clear_in_files_that_are_not_open() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let main = crate::canonicalize(&dir.path().join("main.hcl"));
        std::fs::write(&main, "system \"s\" {\n  full_name = \"S\"\n}\n").expect("main writes");
        std::fs::create_dir(dir.path().join("views")).expect("views dir creates");
        let view = crate::canonicalize(&dir.path().join("views/v.hcl"));
        // E006: the view names a system the model does not define (yet).
        std::fs::write(&view, "view \"v\" {\n  system = \"t\"\n}\n").expect("view writes");

        let client = Client::start(dir.path());
        // Renaming the system in the open `main.hcl` buffer fixes the view,
        // which the editor does not have open.
        client.notify(
            "textDocument/didOpen",
            serde_json::json!({"textDocument": {
                "uri": path_to_uri(&main).expect("main converts"),
                "languageId": "hcl",
                "version": 1,
                "text": "system \"t\" {\n  full_name = \"T\"\n}\n",
            }}),
        );
        let view_publishes: Vec<usize> = client
            .shutdown()
            .into_iter()
            .filter(|(path, _)| *path == view)
            .map(|(_, count)| count)
            .collect();
        assert!(
            view_publishes.first().is_some_and(|count| *count > 0),
            "the broken view publishes its E006 first: {view_publishes:?}"
        );
        assert_eq!(
            view_publishes.last(),
            Some(&0),
            "the fixed view is republished empty: {view_publishes:?}"
        );
    }

    #[test]
    fn watched_files_recompile_the_project() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let main = dir.path().join("main.hcl");
        std::fs::write(&main, "system \"s\" {\n  full_name = \"S\"\n}\n").expect("main writes");
        std::fs::create_dir(dir.path().join("views")).expect("views dir creates");
        let view = dir.path().join("views/v.hcl");
        std::fs::write(&view, "view \"v\" {\n  system = \"s\"\n}\n").expect("view writes");
        let canonical_view = crate::canonicalize(&view);

        let client = Client::start(dir.path());
        // Break the view on disk without any editor event, then tell the
        // server the disk changed (as the web app or git would).
        std::fs::write(&view, "view \"v\" {\n  system = \"missing\"\n}\n").expect("view breaks");
        client.notify(
            "workspace/didChangeWatchedFiles",
            serde_json::json!({"changes": [{
                "uri": path_to_uri(&view).expect("view converts"),
                "type": 2,
            }]}),
        );
        let view_publishes: Vec<usize> = client
            .shutdown()
            .into_iter()
            .filter(|(path, _)| *path == canonical_view)
            .map(|(_, count)| count)
            .collect();
        assert!(
            view_publishes.iter().any(|count| *count > 0),
            "the watched change republishes the broken view: {view_publishes:?}"
        );
    }

    #[test]
    fn validators_run_when_a_file_is_opened_or_saved_but_not_for_edits() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let main = crate::canonicalize(&dir.path().join("main.hcl"));
        let text = "system \"s\" {\n  full_name = \"S\"\n}\n";
        std::fs::write(&main, text).expect("main writes");
        let validators = dir.path().join("scripts/validators");
        std::fs::create_dir_all(&validators).expect("validators dir creates");
        let script = validators.join("names.js");
        std::fs::write(&script, "report.error('from disk');").expect("script writes");
        let script = crate::canonicalize(&script);

        let mut server = Server {
            connection: Connection::memory().0,
            root: crate::canonicalize(dir.path()),
            warning_level: rhizome_core::WarningLevel::Business,
            open: HashMap::new(),
            published: HashSet::new(),
            cached: None,
            validated: None,
            needs_publish: false,
        };
        let warnings = |server: &mut Server| -> Vec<(PathBuf, String)> {
            server.ensure_cached();
            let cached = server.cached.as_ref().expect("just compiled");
            let found = cached.result.diagnostics.iter();
            found
                .filter(|d| d.code == rhizome_core::DiagnosticCode::W028)
                .map(|d| (d.file.clone().unwrap_or_default(), d.message.clone()))
                .collect()
        };
        let notify = |server: &mut Server, method: &str, params: serde_json::Value| {
            server.handle_notification(Notification::new(method.to_owned(), params));
        };
        assert_eq!(
            warnings(&mut server),
            [(script.clone(), "from disk".to_owned())]
        );

        let uri = path_to_uri(&script).expect("script converts");
        notify(
            &mut server,
            "textDocument/didOpen",
            serde_json::json!({"textDocument": {
                "uri": uri, "languageId": "javascript", "version": 1,
                "text": "report.error('from the editor');",
            }}),
        );
        assert_eq!(
            warnings(&mut server),
            [(script.clone(), "from the editor".to_owned())]
        );

        notify(
            &mut server,
            "textDocument/didChange",
            serde_json::json!({
                "textDocument": {"uri": uri, "version": 2},
                "contentChanges": [{"text": "report.error('edited', project.systems[0]);"}],
            }),
        );
        assert_eq!(
            warnings(&mut server),
            [(script, "from the editor".to_owned())]
        );
        notify(
            &mut server,
            "textDocument/didSave",
            serde_json::json!({"textDocument": {"uri": uri}}),
        );
        assert_eq!(
            warnings(&mut server),
            [(main, "edited (`scripts/validators/names.js`)".to_owned())]
        );
    }

    #[test]
    fn validators_wait_for_a_main_hcl() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let validators = dir.path().join("scripts/validators");
        std::fs::create_dir_all(&validators).expect("validators dir creates");
        std::fs::write(validators.join("a.js"), "report.error('ran');").expect("script writes");
        let client = Client::start(dir.path());
        // Not saved yet.
        let main = crate::canonicalize(dir.path()).join("main.hcl");
        client.notify(
            "textDocument/didOpen",
            serde_json::json!({"textDocument": {
                "uri": path_to_uri(&main).expect("main converts"),
                "languageId": "hcl",
                "version": 1,
                "text": "system \"s\" {\n  full_name = \"S\"\n}\n",
            }}),
        );
        let counts: Vec<usize> = client
            .shutdown()
            .into_iter()
            .filter(|(path, _)| path.ends_with("scripts/validators/a.js"))
            .map(|(_, count)| count)
            .collect();
        assert_eq!(counts, [1]);
    }

    #[test]
    fn malformed_request_answers_invalid_params() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let main = dir.path().join("main.hcl");
        std::fs::write(&main, "system \"s\" {\n  full_name = \"S\"\n}\n").expect("main writes");
        let client = Client::start(dir.path());
        // `textDocument/hover` needs a position; a bare null is malformed.
        client.request(2, "textDocument/hover", serde_json::Value::Null);
        let responses = client.shutdown_responses();
        let hover = responses.iter().find(|response| response.id == 2.into());
        let Some(response) = hover else {
            panic!("hover request gets a response");
        };
        let Some(error) = response.response_result.as_ref().err() else {
            panic!("malformed hover gets an error, not a null result");
        };
        assert_eq!(error.code, INVALID_PARAMS_CODE);
    }

    #[test]
    fn unknown_request_answers_method_not_found() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let main = dir.path().join("main.hcl");
        std::fs::write(&main, "system \"s\" {\n  full_name = \"S\"\n}\n").expect("main writes");
        let client = Client::start(dir.path());
        client.request(2, "textDocument/unknown", serde_json::Value::Null);
        let responses = client.shutdown_responses();
        let unknown = responses.iter().find(|response| response.id == 2.into());
        let Some(response) = unknown else {
            panic!("unknown request gets a response");
        };
        let Some(error) = response.response_result.as_ref().err() else {
            panic!("unknown method gets an error");
        };
        assert_eq!(error.code, METHOD_NOT_FOUND_CODE);
    }
}
