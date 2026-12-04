//! stdio LSP server loop: `initialize` → overlay compile → `publishDiagnostics`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use anyhow::Context as _;
use lsp_server::{Connection, Message, Notification, Request};
use lsp_types::{
    DidChangeTextDocumentParams, DidCloseTextDocumentParams, DidOpenTextDocumentParams,
    InitializeParams, PublishDiagnosticsParams, ServerCapabilities, TextDocumentSyncCapability,
    TextDocumentSyncKind,
};

use crate::{compile_with_overlay, diagnostics_for_file, file_lines, format, hover, line_text_at};

/// Convert an LSP file URI to a filesystem path.
#[must_use]
pub fn uri_to_path(uri: &lsp_types::Url) -> Option<PathBuf> {
    let path = url::Url::parse(uri.as_str())
        .ok()
        .and_then(|url| url.to_file_path().ok());
    if path.is_none() {
        tracing::debug!(%uri, "ignoring URI that is not a local file path");
    }
    path
}

/// Convert a filesystem path to an LSP file URI.
#[must_use]
pub fn path_to_uri(path: &Path) -> Option<lsp_types::Url> {
    let url = url::Url::from_file_path(path).ok()?;
    lsp_types::Url::parse(url.as_str()).ok()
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

/// Recompile and publish diagnostics for every open file plus every file that
/// has diagnostics (so closed files with errors still surface, and fixed
/// files clear).
fn publish_all(
    connection: &Connection,
    root: &Path,
    open: &HashMap<PathBuf, String>,
    warning_level: rhizome_core::WarningLevel,
) {
    let diagnostics = compile_with_overlay(root, open, warning_level);
    let grouped = crate::group_diagnostics_by_file(&diagnostics);

    let mut paths: HashSet<PathBuf> = open.keys().cloned().collect();
    paths.extend(grouped.keys().cloned());

    let mut paths: Vec<PathBuf> = paths.into_iter().collect();
    paths.sort();

    for path in paths {
        let Some(uri) = path_to_uri(&path) else {
            continue;
        };
        let lines = file_lines(&path, open);
        let get_line_text = |line: u32| lines.as_ref().and_then(|known| line_text_at(known, line));
        let empty = Vec::new();
        let file_diagnostics = grouped.get(&path).map_or(empty.as_slice(), Vec::as_slice);
        let owned: Vec<rhizome_core::Diagnostic> = file_diagnostics
            .iter()
            .map(|diagnostic| (*diagnostic).clone())
            .collect();
        let published = diagnostics_for_file(&owned, &path, get_line_text);
        let params = PublishDiagnosticsParams {
            uri,
            diagnostics: published,
            version: None,
        };
        let notification = Notification {
            method: String::from("textDocument/publishDiagnostics"),
            params: serde_json::to_value(params).unwrap_or(serde_json::Value::Null),
        };
        if connection
            .sender
            .send(Message::Notification(notification))
            .is_err()
        {
            break;
        }
    }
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

    let mut open: HashMap<PathBuf, String> = HashMap::new();
    publish_all(&connection, &root, &open, warning_level);

    for message in &connection.receiver {
        match message {
            Message::Request(request) => {
                if connection.handle_shutdown(&request)? {
                    break;
                }
                handle_request(&connection, request, &root, &open, warning_level);
            }
            Message::Response(_) => {}
            Message::Notification(notification) => {
                handle_notification(&connection, notification, &root, &mut open, warning_level);
            }
        }
    }

    io_threads.join()?;
    Ok(())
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

/// Route one notification; recompile after anything that changes buffers.
fn handle_notification(
    connection: &Connection,
    notification: Notification,
    root: &Path,
    open: &mut HashMap<PathBuf, String>,
    warning_level: rhizome_core::WarningLevel,
) {
    match notification.method.as_str() {
        "textDocument/didOpen" => {
            if handle_did_open(notification.params, open).is_some() {
                publish_all(connection, root, open, warning_level);
            }
        }
        "textDocument/didChange" => {
            if handle_did_change(notification.params, open).is_some() {
                publish_all(connection, root, open, warning_level);
            }
        }
        "textDocument/didClose" => {
            if handle_did_close(notification.params, open).is_some() {
                publish_all(connection, root, open, warning_level);
            }
        }
        "textDocument/didSave" => {
            publish_all(connection, root, open, warning_level);
        }
        _ => {}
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
}
