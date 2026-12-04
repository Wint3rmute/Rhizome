//! Go to definition for references: `source`, connection `from`/`to` and
//! `realized_by`, and port `protocol`.
//!
//! The requesting block is matched to its resolved entity by file and
//! identifier line, then the model's already-resolved ids are followed — no
//! resolution logic is duplicated. When several entities share a location
//! (ports and connections a definition lends to each instance), the one whose
//! scope matches the file's enclosing block wins.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use hcl::edit::Span as _;
use hcl::edit::expr::Expression;
use hcl::edit::structure::{Block, Body};

/// A reference under the cursor, with the requesting block's identifier line
/// and its enclosing scope label (a system or definition label).
enum Reference {
    /// `source = "<definition>"` in an instance block.
    Definition {
        /// The referenced top-level definition label.
        label: String,
    },
    /// `from`/`to = "comp[/port]"` in a connection block.
    Endpoint {
        /// 1-based line of the connection block's identifier.
        block_line: u32,
        /// Enclosing system or definition label, for disambiguating copies.
        scope: String,
        /// Whether this is the `from` (rather than `to`) endpoint.
        from: bool,
        /// Whether the cursor sits past the `/`, on the port part.
        port_side: bool,
    },
    /// One entry of `realized_by = [...]` in a connection block.
    RealizedBy {
        /// 1-based line of the connection block's identifier.
        block_line: u32,
        /// Enclosing system or definition label, for disambiguating copies.
        scope: String,
        /// Index of the entry within the `realized_by` list.
        index: usize,
    },
    /// `protocol = "<protocol>"` in a port block.
    Protocol {
        /// 1-based line of the port block's identifier.
        block_line: u32,
        /// Enclosing definition label, for disambiguating port copies.
        scope: String,
    },
}

/// Jump target: the file and whole-line range of the referenced declaration,
/// or `None` when the cursor is not on a resolvable reference.
#[must_use]
pub fn definition_at(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
    warning_level: rhizome_core::WarningLevel,
    path: &Path,
    line_one_based: u32,
    character_utf16: u32,
) -> Option<(PathBuf, lsp_types::Range)> {
    let text = crate::file_lines(path, open)?.join("\n");
    let offset = position_to_offset(&text, line_one_based, character_utf16)?;
    let body = hcl::edit::parser::parse_body(&text).ok()?;
    let reference = find_reference(&text, &body, offset, &mut Vec::new())?;
    let result = crate::compile_model_with_overlay(root, open, warning_level);
    let model = result.model?;
    let (file, line) = resolve_reference(&model, path, &reference)?;
    let lines = crate::file_lines(&file, open);
    let line_text = lines
        .as_ref()
        .and_then(|known| crate::line_text_at(known, line));
    Some((file, crate::line_to_range(line, line_text.as_deref())))
}

/// Byte offset of a 1-based line plus a UTF-16 column, clamped to the line end.
fn position_to_offset(text: &str, line_one_based: u32, character_utf16: u32) -> Option<usize> {
    let mut start = 0;
    for _ in 1..line_one_based {
        let rest = text.get(start..)?;
        start = start.saturating_add(rest.find('\n')?).saturating_add(1);
    }
    let line = text.get(start..)?.lines().next()?;
    let mut offset = start;
    let mut units = 0;
    for ch in line.chars() {
        if units >= character_utf16 {
            break;
        }
        units = units.saturating_add(u32::try_from(ch.len_utf16()).ok()?);
        offset = offset.saturating_add(ch.len_utf8());
    }
    Some(offset)
}

/// Innermost reference whose value span covers `offset`, if any.
///
/// `ancestors` carries the enclosing blocks' `(ident, label)` pairs, outermost
/// first, so matches can be scoped to the file's own declaration.
fn find_reference(
    text: &str,
    body: &Body,
    offset: usize,
    ancestors: &mut Vec<(String, String)>,
) -> Option<Reference> {
    for block in body.blocks() {
        if let Some(reference) = block_reference(text, block, offset, ancestors) {
            return Some(reference);
        }
        let label = block
            .labels
            .first()
            .map_or_else(String::new, |label| label.as_str().to_owned());
        ancestors.push((block.ident.as_str().to_owned(), label));
        let found = find_reference(text, &block.body, offset, ancestors);
        ancestors.pop();
        if found.is_some() {
            return found;
        }
    }
    None
}

/// A reference in one block's attributes, if the cursor is inside a value.
fn block_reference(
    text: &str,
    block: &Block,
    offset: usize,
    ancestors: &[(String, String)],
) -> Option<Reference> {
    let ident = block.ident.as_str();
    let block_line =
        crate::symbols::offset_to_line(text, block.ident.span().map_or(0, |span| span.start));
    let scope_of = || {
        ancestors
            .last()
            .map_or_else(String::new, |(_, label)| label.clone())
    };
    for attr in block.body.attributes() {
        let key = attr.key.as_str();
        let Some(value_span) = attr.value.span() else {
            continue;
        };
        if offset < value_span.start || offset > value_span.end {
            continue;
        }
        match (ident, key) {
            ("instance", "source") => {
                let Some(label) = string_value(&attr.value) else {
                    continue;
                };
                return Some(Reference::Definition {
                    label: label.to_owned(),
                });
            }
            ("connection", "from" | "to") => {
                if string_value(&attr.value).is_none() {
                    continue;
                }
                let start = value_span.start;
                let port_side = text
                    .get(value_span)
                    .and_then(|raw| raw.find('/'))
                    .is_some_and(|slash| offset > start.saturating_add(slash));
                return Some(Reference::Endpoint {
                    block_line,
                    scope: scope_of(),
                    from: key == "from",
                    port_side,
                });
            }
            ("connection", "realized_by") => {
                let Expression::Array(array) = &attr.value else {
                    continue;
                };
                let mut found = None;
                for (index, element) in array.iter().enumerate() {
                    let Some(span) = element.span() else {
                        continue;
                    };
                    if offset >= span.start && offset <= span.end {
                        found = Some(index);
                        break;
                    }
                }
                let Some(index) = found else {
                    continue;
                };
                return Some(Reference::RealizedBy {
                    block_line,
                    scope: scope_of(),
                    index,
                });
            }
            ("port", "protocol") => {
                if string_value(&attr.value).is_none() {
                    continue;
                }
                return Some(Reference::Protocol {
                    block_line,
                    scope: scope_of(),
                });
            }
            _ => {}
        }
    }
    None
}

/// A plain string attribute value, if the expression is one.
fn string_value(expr: &Expression) -> Option<&str> {
    match expr {
        Expression::String(value) => Some(value.value()),
        _ => None,
    }
}

/// Follow a reference through the resolved model to a file and 1-based line.
fn resolve_reference(
    model: &rhizome_core::Model,
    path: &Path,
    reference: &Reference,
) -> Option<(PathBuf, u32)> {
    match reference {
        Reference::Definition { label, .. } => model.definitions.iter().find_map(|id| {
            let component = model.component(*id)?;
            if component.label == *label {
                target(component.location.as_ref())
            } else {
                None
            }
        }),
        Reference::Endpoint {
            block_line,
            scope,
            from,
            port_side,
        } => {
            let (_, connection) = connection_at(model, path, *block_line, scope)?;
            let endpoint = if *from {
                &connection.from
            } else {
                &connection.to
            };
            if *port_side && let Some(port) = endpoint.port.and_then(|id| model.port(id)) {
                return target(port.location.as_ref());
            }
            target(model.component(endpoint.component)?.location.as_ref())
        }
        Reference::RealizedBy {
            block_line,
            scope,
            index,
        } => {
            let (_, connection) = connection_at(model, path, *block_line, scope)?;
            let id = connection.realized_by_ids.get(*index)?;
            target(model.connection(*id)?.location.as_ref())
        }
        Reference::Protocol { block_line, scope } => {
            let keys = model.component_keys();
            let mut candidates: Vec<(usize, &rhizome_core::Port)> = model
                .ports
                .iter()
                .enumerate()
                .filter(|(_, port)| at_location(port.location.as_ref(), path, *block_line))
                .collect();
            candidates.sort_by_key(|(_, port)| {
                keys.get(port.owner.0).map(String::as_str) != Some(scope.as_str())
            });
            let (_, port) = candidates.into_iter().next()?;
            if let Some(protocol) = port.protocol_id.and_then(|id| model.protocol(id)) {
                return target(protocol.location.as_ref());
            }
            let protocol = model
                .protocols
                .iter()
                .find(|protocol| protocol.label == port.protocol)?;
            target(protocol.location.as_ref())
        }
    }
}

/// The connection declared by the block at `(path, block_line)`, preferring
/// the one whose scope matches the file's enclosing block.
fn connection_at<'model>(
    model: &'model rhizome_core::Model,
    path: &Path,
    block_line: u32,
    scope: &str,
) -> Option<(usize, &'model rhizome_core::Connection)> {
    let mut candidates: Vec<(usize, &rhizome_core::Connection)> = model
        .connections
        .iter()
        .enumerate()
        .filter(|(_, connection)| at_location(connection.location.as_ref(), path, block_line))
        .collect();
    candidates.sort_by_key(|(index, _)| {
        model
            .connection_scope_path(rhizome_core::ConnectionId(*index))
            .as_deref()
            != Some(scope)
    });
    candidates.into_iter().next()
}

/// Whether an entity was declared by the block at `(path, line)`.
fn at_location(location: Option<&rhizome_core::SourceLocation>, path: &Path, line: u32) -> bool {
    location.is_some_and(|location| location.file.as_path() == path && location.line == line)
}

/// File and 1-based line of an entity's declaration block.
fn target(location: Option<&rhizome_core::SourceLocation>) -> Option<(PathBuf, u32)> {
    let location = location?;
    Some((location.file.clone(), location.line))
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEFS: &str = "component \"def\" {\n  full_name = \"D\"\n  leaf = false\n  port \"p\" {\n    protocol = \"proto\"\n  }\n  instance \"child\" {\n    source = \"leaf\"\n  }\n}\ncomponent \"leaf\" {\n  full_name = \"L\"\n  leaf = true\n}\nprotocol \"proto\" {\n  full_name = \"P\"\n}\n";
    const SYSTEM: &str = "system \"s\" {\n  full_name = \"S\"\n  instance \"a\" {\n    source = \"def\"\n  }\n  connection \"link\" {\n    full_name = \"L\"\n    from = \"a/p\"\n    to = \"a/p\"\n  }\n  connection \"top\" {\n    full_name = \"T\"\n    from = \"a/p\"\n    to = \"a/p\"\n    realized_by = [\"link\"]\n  }\n}\n";

    fn write(path: &Path, content: &str) {
        std::fs::write(path, content).expect("fixture writes");
    }

    /// Temp project whose single `main.hcl` holds the system followed by the
    /// definitions (only `main.hcl` belongs to a project). Returns
    /// `(dir, main_path, content)`.
    fn project() -> (tempfile::TempDir, PathBuf, String) {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let main = dir.path().join("main.hcl");
        let content = format!("{SYSTEM}{DEFS}");
        write(&main, &content);
        (dir, main, content)
    }

    /// Line (1-based) at which the definitions start inside [`project`]'s file.
    fn defs_offset() -> u32 {
        u32::try_from(SYSTEM.lines().count()).unwrap_or(u32::MAX)
    }

    /// 1-based line and 0-based UTF-16 column of `needle`'s first occurrence
    /// on the line containing `anchor`.
    fn cursor(content: &str, anchor: &str, needle: &str) -> (u32, u32) {
        let line = content
            .lines()
            .position(|line| line.contains(anchor))
            .expect("anchor line exists");
        let column = content
            .lines()
            .nth(line)
            .expect("anchor line exists")
            .find(needle)
            .expect("needle exists on its line");
        (
            u32::try_from(line.saturating_add(1)).unwrap_or(u32::MAX),
            u32::try_from(column).unwrap_or(u32::MAX),
        )
    }

    fn jump(
        dir: &tempfile::TempDir,
        path: &Path,
        content: &str,
        anchor: &str,
        needle: &str,
    ) -> Option<(PathBuf, u32)> {
        let open = HashMap::new();
        let (line, character) = cursor(content, anchor, needle);
        definition_at(
            dir.path(),
            &open,
            rhizome_core::WarningLevel::Component,
            path,
            line,
            character,
        )
        .map(|(file, range)| (file, range.start.line.saturating_add(1)))
    }

    #[test]
    fn source_jumps_to_the_definition() {
        let (dir, main, content) = project();
        let target =
            jump(&dir, &main, &content, "source = \"def\"", "def").expect("source resolves");
        assert_eq!(target.0, main);
        assert_eq!(target.1, defs_offset() + 1);
    }

    #[test]
    fn endpoint_port_side_jumps_to_the_port() {
        let (dir, main, content) = project();
        let target =
            jump(&dir, &main, &content, "from = \"a/p\"", "p\"").expect("endpoint resolves");
        assert_eq!(target.0, main);
        assert_eq!(target.1, defs_offset() + 4);
    }

    #[test]
    fn endpoint_component_side_jumps_to_the_instance() {
        let (dir, main, content) = project();
        let target =
            jump(&dir, &main, &content, "from = \"a/p\"", "a/p").expect("endpoint resolves");
        assert_eq!(target.0, main);
        assert_eq!(target.1, 3);
    }

    #[test]
    fn realized_by_jumps_to_the_realizing_connection() {
        let (dir, main, content) = project();
        let target =
            jump(&dir, &main, &content, "realized_by", "link").expect("realized_by resolves");
        assert_eq!(target.0, main);
        assert_eq!(target.1, 6);
    }

    #[test]
    fn protocol_jumps_to_the_protocol_block() {
        let (dir, main, content) = project();
        // `proto"` (not `proto`) so the cursor lands in the value: the key
        // `protocol` itself contains `proto`.
        let target = jump(&dir, &main, &content, "protocol = \"proto\"", "proto\"")
            .expect("protocol resolves");
        assert_eq!(target.0, main);
        assert_eq!(target.1, defs_offset() + 15);
    }

    #[test]
    fn unknown_labels_do_not_jump() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let system = dir.path().join("main.hcl");
        write(
            &system,
            "system \"s\" {\n  full_name = \"S\"\n  instance \"a\" {\n    source = \"missing\"\n  }\n}\n",
        );
        let open = HashMap::new();
        let content = std::fs::read_to_string(&system).expect("fixture reads");
        let (line, character) = cursor(&content, "source", "missing");
        assert!(
            definition_at(
                dir.path(),
                &open,
                rhizome_core::WarningLevel::Component,
                &system,
                line,
                character,
            )
            .is_none()
        );
    }

    #[test]
    fn plain_attributes_do_not_jump() {
        let (dir, main, content) = project();
        assert!(
            jump(&dir, &main, &content, "full_name = \"S\"", "S").is_none(),
            "a full_name value is not a reference"
        );
    }
}
