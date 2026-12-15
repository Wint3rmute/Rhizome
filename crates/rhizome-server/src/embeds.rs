//! Embed links (proposal 0007, task 0007.8).
//!
//! An embed link lets anyone who has it view one view of a project, for
//! example in an iframe on a Confluence page, without signing in.
//!
//! The link carries its token after `#share=`, so it never reaches access
//! logs or `Referer` headers; the embed page sends it as
//! `Authorization: Bearer rhz_share_…`. The token reads `main.hcl` and the
//! view's file, at the newest revision or at a baseline, and nothing else.
//!
//! These are the types the [`crate::store::Store`] embed link methods take
//! and answer; database mode implements them, folder mode has none.

use serde::{Deserialize, Serialize};

use crate::events::EventActor;
use crate::history::Baseline;
use crate::storage::ProjectFile;
use crate::store::ProjectAddress;

/// What every embed link token starts with.
pub const EMBED_TOKEN_PREFIX: &str = "rhz_share_";

/// The longest expiry an embed link may be given, in days.
pub const MAX_EMBED_DAYS: u64 = 366;

/// An embed link, as the project's Editors see it. The token itself is
/// shown once, when the link is made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedLink {
    /// Its id within the instance, for revoking it.
    pub id: i64,
    /// The label of the view it shows.
    pub view: String,
    /// The slug of the baseline it shows; the newest revision when `None`.
    pub baseline: Option<String>,
    /// Who made it.
    pub creator: Option<EventActor>,
    /// When it was made, RFC 3339.
    pub created_at: String,
    /// When it stops working, RFC 3339; never when `None`.
    pub expires_at: Option<String>,
    /// When it was last used (at most once a minute is recorded).
    pub last_used_at: Option<String>,
}

/// An embed link to make.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEmbedLink {
    /// The label of the view to show.
    pub view: String,
    /// The slug of the baseline to show; the newest revision when left out.
    #[serde(default)]
    pub baseline: Option<String>,
    /// How many days it works, 1 to [`MAX_EMBED_DAYS`]; for good when left
    /// out.
    #[serde(default)]
    pub expires_in_days: Option<u64>,
}

/// What an embed link shows: the files of one view at the state it pins.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmbedView {
    /// The project's address now (it may have moved since the link was
    /// made).
    pub project: ProjectAddress,
    /// The project's display name.
    pub name: String,
    /// The view's label.
    pub view: String,
    /// The view file's path, `views/…`.
    pub path: String,
    /// The number of the revision read.
    pub revision: i64,
    /// The baseline read, when the link pins one.
    pub baseline: Option<Baseline>,
    /// `main.hcl` (when the project has one) and the view's file.
    pub files: Vec<ProjectFile>,
}
