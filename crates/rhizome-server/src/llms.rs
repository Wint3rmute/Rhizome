//! The `/llms.txt` index (<https://llmstxt.org>), generated from sources that
//! already exist so it cannot go stale:
//!
//! - the mdBook table of contents (`book/src/SUMMARY.md`) and the intro's
//!   first paragraph, embedded at compile time;
//! - the MCP tool list, read from the live tool dispatch table.
//!
//! Adding a book chapter or an MCP tool changes the served file with no
//! further edit.

use std::fmt::Write as _;
use std::sync::OnceLock;

use crate::mcp;

/// The book's table of contents.
const SUMMARY: &str = include_str!("../../../book/src/SUMMARY.md");

/// The book's introduction page.
const INTRO: &str = include_str!("../../../book/src/intro.md");

/// Where the book is published (same value as `BOOK_URL` in the web app).
const BOOK_URL: &str = "https://wint3rmute.github.io/Rhizome/book/";

/// Source repository, home of the language spec.
const REPO_URL: &str = "https://github.com/Wint3rmute/Rhizome";

/// One `[title](path.md)` entry of the book's table of contents.
#[derive(Debug, PartialEq, Eq)]
struct Entry<'a> {
    /// Chapter title.
    title: &'a str,
    /// Source path relative to `book/src`, e.g. `01_basics.md`.
    path: &'a str,
    /// Section heading (`# Proposals`) the entry sits under, if any.
    section: Option<&'a str>,
}

/// Parses `SUMMARY.md` into chapter entries, remembering the `# Heading`
/// each one falls under. Lines that aren't links (blank, separators) are
/// ignored.
fn parse_summary(summary: &str) -> Vec<Entry<'_>> {
    let mut section = None;
    let mut entries = Vec::new();
    for line in summary.lines() {
        let line = line.trim();
        if let Some(heading) = line.strip_prefix("# ") {
            section = (heading != "Summary").then_some(heading);
            continue;
        }
        let line = line.strip_prefix("- ").unwrap_or(line);
        let Some(rest) = line.strip_prefix('[') else {
            continue;
        };
        let Some((title, rest)) = rest.split_once("](") else {
            continue;
        };
        let Some((path, _)) = rest.split_once(')') else {
            continue;
        };
        entries.push(Entry {
            title,
            path,
            section,
        });
    }
    entries
}

/// First prose paragraph of the intro page, flattened to one line.
fn intro_blurb(intro: &str) -> String {
    intro
        .split("\n\n")
        .map(str::trim)
        .find(|p| !p.is_empty() && !p.starts_with('#') && !p.starts_with("!["))
        .map(|p| p.split_whitespace().collect::<Vec<_>>().join(" "))
        .unwrap_or_default()
}

/// First sentence of a tool description (tools are listed one line each).
fn first_sentence(description: &str) -> &str {
    description
        .split_once(". ")
        .map_or_else(|| description.trim_end_matches('.'), |(first, _)| first)
}

/// Builds the file from explicit inputs, so tests can feed fixtures.
fn build(summary: &str, intro: &str, tools: &[(String, String)]) -> String {
    let mut out = String::from("# Rhizome\n\n");
    let blurb = intro_blurb(intro);
    if !blurb.is_empty() {
        let _ = write!(out, "> {blurb}\n\n");
    }
    let _ = writeln!(
        out,
        "Systems are described in `.hcl` files. The language specification lives in \
         the repository: [SPEC.md]({REPO_URL}/blob/main/SPEC.md)."
    );

    let mut current: Option<Option<&str>> = None;
    let entries = parse_summary(summary);
    for entry in &entries {
        if current != Some(entry.section) {
            current = Some(entry.section);
            let _ = write!(out, "\n## {}\n\n", entry.section.unwrap_or("Docs"));
        }
        let page = entry.path.strip_suffix(".md").unwrap_or(entry.path);
        let _ = writeln!(out, "- [{}]({BOOK_URL}{page}.html)", entry.title);
    }

    let _ = write!(
        out,
        "\n## MCP\n\nThe server exposes a Model Context Protocol endpoint (streamable HTTP) at \
         `{}/mcp`. The tools that change a project need a personal access token with the \
         `write` scope, made on the server's `/settings/tokens` page and sent as \
         `Authorization: Bearer rhz_pat_…`; edits made with it are credited to its owner. \
         Without a token only the reading tools work. The tools:\n\n",
        rhizome_core::PUBLIC_URL
    );
    for (name, description) in tools {
        let _ = writeln!(out, "- `{name}`: {}", first_sentence(description));
    }
    out
}

/// The `/llms.txt` body, built once per process.
#[must_use]
pub fn render() -> &'static str {
    static BODY: OnceLock<String> = OnceLock::new();
    BODY.get_or_init(|| build(SUMMARY, INTRO, &mcp::tool_summaries()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_entries_with_their_sections() {
        let summary = "# Summary\n\n[Intro](intro.md)\n\n- [Basics](01.md)\n\n# Proposals\n\n- [Index](p/README.md)\n";
        let entries = parse_summary(summary);
        assert_eq!(
            entries,
            vec![
                Entry {
                    title: "Intro",
                    path: "intro.md",
                    section: None
                },
                Entry {
                    title: "Basics",
                    path: "01.md",
                    section: None
                },
                Entry {
                    title: "Index",
                    path: "p/README.md",
                    section: Some("Proposals")
                },
            ]
        );
    }

    #[test]
    fn blurb_skips_heading_and_image() {
        let intro = "# Title\n\n![](./a.jpg)\n\nFirst line\nsecond line.\n\nOther.";
        assert_eq!(intro_blurb(intro), "First line second line.");
    }

    #[test]
    fn build_links_chapters_and_lists_tools() {
        let tools = vec![("do_it".to_string(), "Does it. Extra detail.".to_string())];
        let text = build("# Summary\n\n- [One](one.md)\n", "# T\n\nHello.", &tools);
        assert!(text.starts_with("# Rhizome\n\n> Hello.\n"));
        assert!(text.contains(&format!("- [One]({BOOK_URL}one.html)")));
        assert!(text.contains("- `do_it`: Does it\n"));
    }

    #[test]
    fn real_output_covers_every_chapter_and_tool() {
        let text = render();
        for entry in parse_summary(SUMMARY) {
            assert!(
                text.contains(entry.title),
                "missing chapter {}",
                entry.title
            );
        }
        let tools = mcp::tool_summaries();
        assert!(tools.iter().any(|(name, _)| name == "fetch_projects"));
        for (name, _) in tools {
            assert!(text.contains(&format!("`{name}`")), "missing tool {name}");
        }
    }
}
