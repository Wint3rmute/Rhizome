//! A project's history (proposal 0007, task 0007.6).
//!
//! Its revisions, reading the project as it was at one of them, restoring
//! one, and baselines, the named revisions that review documents pin to.
//!
//! These are the types the [`crate::store::Store`] history methods take and
//! answer; database mode implements them, folder mode keeps no history.

use rhizome_core::ModelDiff;
use serde::Serialize;
use serde_json::Value;

use crate::events::EventActor;
use crate::store::ProjectSnapshot;

/// Which state of a project a read answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum At {
    /// The newest revision.
    Head,
    /// The revision with this number.
    Revision(i64),
    /// The revision the baseline with this slug pins.
    Baseline(String),
}

impl At {
    /// The state a `revision` or `baseline` names; the head for neither.
    ///
    /// # Errors
    ///
    /// Returns why when it names both.
    pub fn of(revision: Option<i64>, baseline: Option<String>) -> Result<Self, String> {
        match (revision, baseline) {
            (Some(_), Some(_)) => Err("pass a revision or a baseline, not both".to_owned()),
            (Some(number), None) => Ok(Self::Revision(number)),
            (None, Some(slug)) => Ok(Self::Baseline(slug)),
            (None, None) => Ok(Self::Head),
        }
    }
}

/// One revision of a project, as the History page and `list_revisions`
/// list it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionInfo {
    /// Its number in the project, from 1.
    pub number: i64,
    /// When it was saved, RFC 3339.
    pub created_at: String,
    /// The account that saved it, when there is one.
    pub author: Option<EventActor>,
    /// The name the save was made under (the account's or tab's display
    /// name at the time).
    pub author_name: String,
    /// `web`, `mcp`, `cli` or `system`.
    pub via: String,
    /// Whether an AI agent saved it.
    pub agent: bool,
    /// The MCP client's name.
    pub client: Option<String>,
    /// The edit hold it was saved under, which groups one editing session.
    pub hold: Option<String>,
    /// What the save did, as its audit event recorded it: the undo `label`,
    /// the MCP `tool`, `files` added, changed and removed, `restoredFrom`.
    /// Empty for revisions saved before the audit trail existed.
    pub details: Value,
    /// What the save changed in model terms: the systems, components, ports,
    /// connections and protocols it added, removed, changed or renamed.
    pub model_diff: ModelDiff,
}

/// A baseline: a named, frozen revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Baseline {
    /// Its address within the project (`?baseline=<slug>`).
    pub slug: String,
    /// Its name.
    pub name: String,
    /// What it is for.
    pub description: String,
    /// The number of the revision it pins.
    pub revision: i64,
    /// Who created it.
    pub author: Option<EventActor>,
    /// When it was created, RFC 3339.
    pub created_at: String,
}

/// A baseline to create.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewBaseline {
    /// Its name; the slug is derived from it.
    pub name: String,
    /// What it is for.
    pub description: String,
    /// The revision to pin; the head when `None`.
    pub revision: Option<i64>,
}

/// A project as it was at a past state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PastSnapshot {
    /// The project's tree at that state; its `version` is still the head's,
    /// since a save is always based on the head.
    pub snapshot: ProjectSnapshot,
    /// The number of the revision read.
    pub revision: i64,
    /// The baseline read, when the read named one.
    pub baseline: Option<Baseline>,
}

/// Which revisions a read answers: the newest `limit` (at most
/// [`crate::events::MAX_PAGE`]) below revision `before`, newest first.
pub type RevisionPage = crate::events::Page;
