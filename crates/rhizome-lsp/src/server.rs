//! stdio LSP server loop: `initialize` → overlay compile → `publishDiagnostics`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use anyhow::Context as _;
use lsp_server::{Connection, Message, Notification, Request};
use lsp_types::{
    DidChangeTextDocumentParams, DidCloseTextDocumentParams, DidOpenTextDocumentParams,
    InitializeParams, PublishDiagnosticsParams, ServerCapabilities, TextDocumentSyncCapability,
    TextDocumentSyncKind, notification::PublishDiagnostics,
};

use crate::{compile_with_overlay, file_lines, format, hover, line_text_at};

/// Convert an LSP file URI to a filesystem path.
#[must_use]
pub fn uri_to_path(uri: &lsp_types::Url) -> Option<PathBuf> {
    uri.to_file_path()
        .inspect_err(|()| tracing::debug!(%uri, "ignoring URI that is not a local file path"))
        .ok()
}

/// Convert a filesystem path to an LSP file URI.
#[must_use]
pub fn path_to_uri(path: &Path) -> Option<lsp_types::Url> {
    lsp_types::Url::from_file_path(path).ok()
}

/// Workspace root from LSP initialize params, falling back to `cwd`.
#[must_use]
pub fn workspace_root(params: &InitializeParams) -> PathBuf {
    if let Some(folders) = params.workspace_folders.as_ref()
        && let Some(first) = folders.first()
        && let Some(path) = uri_to_path(&first.uri)
    {
        return path;
    }
    if let Some(uri) = params.root_uri.as_ref()
        && let Some(path) = uri_to_path(uri)
    {
        return path;
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

/// JSON-RPC `MethodNotFound` code (`-32601`).
///
/// Named here because `lsp_server::ErrorCode` exposes no `i32` conversion
/// and the workspace denies `as` casts.
const METHOD_NOT_FOUND_CODE: i32 = -32601;

/// Deserialize request/notification params, logging why when they are malformed.
fn parse_params<T: serde::de::DeserializeOwned>(
    method: &str,
    params: serde_json::Value,
) -> Option<T> {
    serde_json::from_value(params)
        .inspect_err(|err| tracing::warn!(method, %err, "malformed LSP params; ignoring"))
        .ok()
}

/// Text of `path`: the open editor buffer, else the file on disk.
fn buffer_or_disk(open: &HashMap<PathBuf, String>, path: &Path) -> Option<String> {
    open.get(path).cloned().or_else(|| {
        std::fs::read_to_string(path)
            .inspect_err(|err| tracing::warn!(path = %path.display(), %err, "cannot read file"))
            .ok()
    })
}

/// Handle one `textDocument/didOpen`: track the buffer, recompile.
fn handle_did_open(
    params: serde_json::Value,
    open: &mut HashMap<PathBuf, String>,
) -> Option<PathBuf> {
    let params: DidOpenTextDocumentParams = parse_params("textDocument/didOpen", params)?;
    let path = uri_to_path(&params.text_document.uri)?;
    open.insert(path.clone(), params.text_document.text);
    Some(path)
}

/// Handle one `textDocument/didChange` (full sync): replace the buffer.
fn handle_did_change(
    params: serde_json::Value,
    open: &mut HashMap<PathBuf, String>,
) -> Option<PathBuf> {
    let params: DidChangeTextDocumentParams = parse_params("textDocument/didChange", params)?;
    let path = uri_to_path(&params.text_document.uri)?;
    if !open.contains_key(&path) {
        tracing::debug!(path = %path.display(), "didChange for a buffer that was never opened; ignoring");
        return None;
    }
    let change = params.content_changes.into_iter().last()?;
    open.insert(path.clone(), change.text);
    Some(path)
}

/// Handle one `textDocument/didClose`: drop the buffer (disk wins again).
fn handle_did_close(
    params: serde_json::Value,
    open: &mut HashMap<PathBuf, String>,
) -> Option<PathBuf> {
    let params: DidCloseTextDocumentParams = parse_params("textDocument/didClose", params)?;
    let path = uri_to_path(&params.text_document.uri)?;
    open.remove(&path);
    Some(path)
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
    let params: InitializeParams =
        serde_json::from_value(init_params).context("initialize params deserialize")?;
    let root = workspace_root(&params);
    tracing::info!(root = %root.display(), "LSP server initialized");

    let mut server = Server {
        connection,
        root,
        warning_level,
        open: HashMap::new(),
        published: HashSet::new(),
    };
    server.publish_all();
    server.run()
}

/// State of one client session.
struct Server {
    /// The client connection.
    connection: Connection,
    /// The project root (the client's workspace folder).
    root: PathBuf,
    /// Warning level diagnostics are compiled at.
    warning_level: rhizome_core::WarningLevel,
    /// Open editor buffers, by path; they shadow the files on disk.
    open: HashMap<PathBuf, String>,
    /// Files whose last publish carried diagnostics. They are published again
    /// on the next pass, even when empty, so the client clears fixed files.
    published: HashSet<PathBuf>,
}

impl Server {
    /// Handle messages until `shutdown` + `exit`.
    fn run(mut self) -> anyhow::Result<()> {
        while let Ok(message) = self.connection.receiver.recv() {
            match message {
                Message::Request(request) => {
                    if self.connection.handle_shutdown(&request)? {
                        break;
                    }
                    handle_request(
                        &self.connection,
                        request,
                        &self.root,
                        &self.open,
                        self.warning_level,
                    );
                }
                Message::Response(_) => {}
                Message::Notification(notification) => self.handle_notification(notification),
            }
        }
        Ok(())
    }

    /// Route one notification; recompile after anything that changes buffers.
    fn handle_notification(&mut self, notification: Notification) {
        let changed = match notification.method.as_str() {
            "textDocument/didOpen" => {
                handle_did_open(notification.params, &mut self.open).is_some()
            }
            "textDocument/didChange" => {
                handle_did_change(notification.params, &mut self.open).is_some()
            }
            "textDocument/didClose" => {
                handle_did_close(notification.params, &mut self.open).is_some()
            }
            // Saving changes nothing in the overlay, but files on disk may
            // have changed meanwhile.
            "textDocument/didSave" => true,
            _ => false,
        };
        if changed {
            self.publish_all();
        }
    }

    /// Recompile and publish diagnostics for every open file, every file that
    /// has diagnostics, and every file that had some last time (so closed
    /// files with errors still surface, and fixed files clear).
    fn publish_all(&mut self) {
        let diagnostics = compile_with_overlay(&self.root, &self.open, self.warning_level);
        let grouped = crate::group_diagnostics_by_file(&diagnostics);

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
            let lines = file_lines(path, &self.open);
            let published = grouped
                .get(path)
                .into_iter()
                .flatten()
                .filter_map(|diagnostic| {
                    let line_text = diagnostic
                        .line
                        .and_then(|line| line_text_at(lines.as_deref()?, line));
                    crate::diagnostic_to_lsp(diagnostic, line_text.as_deref())
                })
                .collect();
            let params = PublishDiagnosticsParams {
                uri,
                diagnostics: published,
                version: None,
            };
            let notification = Notification::new(
                <PublishDiagnostics as lsp_types::notification::Notification>::METHOD.to_owned(),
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
    }
}

/// Dispatch one request to its handler; unknown methods get `MethodNotFound`.
fn handle_request(
    connection: &Connection,
    request: Request,
    root: &Path,
    open: &HashMap<PathBuf, String>,
    warning_level: rhizome_core::WarningLevel,
) {
    match request.method.as_str() {
        "textDocument/formatting" => handle_formatting(connection, request, root, open),
        "textDocument/documentSymbol" => handle_document_symbol(connection, request, open),
        "textDocument/definition" => {
            handle_definition(connection, request, root, open, warning_level);
        }
        "textDocument/hover" => handle_hover(connection, request, root, open, warning_level),
        _ => respond_method_not_found(connection, request),
    }
}

/// Send a response: the JSON value, or null when the request had no answer.
fn respond(
    connection: &Connection,
    id: lsp_server::RequestId,
    result: Option<impl serde::Serialize>,
) {
    let response = lsp_server::Response {
        id,
        result: Some(result.map_or(serde_json::Value::Null, |value| {
            serde_json::to_value(value).unwrap_or_else(|err| {
                tracing::error!(%err, "cannot serialize LSP response; answering null");
                serde_json::Value::Null
            })
        })),
        error: None,
    };
    if connection.sender.send(Message::Response(response)).is_err() {
        tracing::debug!("client connection closed; dropping response");
    }
}

/// Whole-document formatting with the canonical model text.
fn handle_formatting(
    connection: &Connection,
    request: Request,
    root: &Path,
    open: &HashMap<PathBuf, String>,
) {
    let Request { id, params, .. } = request;
    let result =
        parse_params::<lsp_types::DocumentFormattingParams>("textDocument/formatting", params)
            .and_then(|params| {
                let path = uri_to_path(&params.text_document.uri)?;
                let formatted = format::format_document(root, open, &path)?;
                let current = buffer_or_disk(open, &path)?;
                let end_line = u32::try_from(current.lines().count()).unwrap_or(u32::MAX);
                Some(vec![lsp_types::TextEdit {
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
                }])
            });
    respond(connection, id, result);
}

/// Outline of the open (or on-disk) file.
fn handle_document_symbol(
    connection: &Connection,
    request: Request,
    open: &HashMap<PathBuf, String>,
) {
    let Request { id, params, .. } = request;
    let result =
        parse_params::<lsp_types::DocumentSymbolParams>("textDocument/documentSymbol", params)
            .and_then(|params| {
                let path = uri_to_path(&params.text_document.uri)?;
                let text = buffer_or_disk(open, &path)?;
                Some(crate::symbols::document_symbols(&text))
            });
    respond(connection, id, result);
}

/// Jump to the declaration a reference points at.
fn handle_definition(
    connection: &Connection,
    request: Request,
    root: &Path,
    open: &HashMap<PathBuf, String>,
    warning_level: rhizome_core::WarningLevel,
) {
    let Request { id, params, .. } = request;
    let result = parse_params::<lsp_types::GotoDefinitionParams>("textDocument/definition", params)
        .and_then(|params| {
            let position = params.text_document_position_params.position;
            let path = uri_to_path(&params.text_document_position_params.text_document.uri)?;
            let (file, range) = crate::definition::definition_at(
                root,
                open,
                warning_level,
                &path,
                position.line.saturating_add(1),
                position.character,
            )?;
            let uri = path_to_uri(&file)?;
            Some(lsp_types::GotoDefinitionResponse::Scalar(
                lsp_types::Location { uri, range },
            ))
        });
    respond(connection, id, result);
}

/// Diagnostic message plus its full reference doc for the hovered line.
fn handle_hover(
    connection: &Connection,
    request: Request,
    root: &Path,
    open: &HashMap<PathBuf, String>,
    warning_level: rhizome_core::WarningLevel,
) {
    let Request { id, params, .. } = request;
    let result =
        parse_params::<lsp_types::HoverParams>("textDocument/hover", params).and_then(|params| {
            let position = params.text_document_position_params.position;
            let path = uri_to_path(&params.text_document_position_params.text_document.uri)?;
            let line = position.line.saturating_add(1);
            hover::hover_at_request(root, open, warning_level, &path, line)
        });
    respond(connection, id, result);
}

/// Answer an unknown request with `MethodNotFound` so the client can move on.
fn respond_method_not_found(connection: &Connection, request: Request) {
    tracing::debug!(method = %request.method, "unsupported LSP request");
    let response = lsp_server::Response {
        id: request.id,
        result: None,
        error: Some(lsp_server::ResponseError {
            code: METHOD_NOT_FOUND_CODE,
            message: String::from("method not found"),
            data: None,
        }),
    };
    let _ignored = connection.sender.send(Message::Response(response));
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
        assert_eq!(uri_to_path(&uri), Some(path));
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
        assert_eq!(workspace_root(&params), PathBuf::from("/proj"));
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
                            uri_to_path(&params.uri).expect("file URI"),
                            params.diagnostics.len(),
                        ))
                    }
                    _ => None,
                })
                .collect()
        }
    }

    #[test]
    fn fixed_diagnostics_clear_in_files_that_are_not_open() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let main = dir.path().join("main.hcl");
        std::fs::write(&main, "system \"s\" {\n  full_name = \"S\"\n}\n").expect("main writes");
        std::fs::create_dir(dir.path().join("views")).expect("views dir creates");
        let view = dir.path().join("views/v.hcl");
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
}
