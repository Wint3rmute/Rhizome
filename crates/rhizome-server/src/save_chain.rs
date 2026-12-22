//! Which versions each tab's own saves made out of which, so that the last
//! save of a closing tab can still be checked against what it read.
//!
//! A page that is being closed cannot wait for the save it has under way, so
//! it cannot know the version that save makes. It names the last version it
//! does know and says that a save is in flight; [`SaveChains`] follows this
//! tab's own saves from there. A save by anyone else is not part of the
//! chain, so the version check still refuses to overwrite it.
//!
//! The saves of one project take turns, so that each one sees what the one
//! before it made. Those of different projects do not wait for each other.
//! In database mode a version names its project (see [`crate::database`]), so
//! the chain of a project that left an address leads nowhere for the next one
//! there.
//!
//! [`SaveChains`] also remembers the mark a tab gave the save that created a
//! project. A tab whose first save got no answer tells by it whether the
//! project now at the address is its own.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use tokio::sync::OwnedMutexGuard;

use crate::storage::NO_PROJECT_VERSION;
use crate::store::ProjectAddress;

/// How many versions of a project are remembered: far more than a tab can
/// have in flight.
const REMEMBERED: usize = 32;

/// How many projects are remembered: far more than have a closing tab at any
/// time. Forgetting one that does only means that its last save is refused
/// when another one was still under way.
const REMEMBERED_PROJECTS: usize = 1024;

/// The longest mark remembered; a client's are a few dozen characters.
const LONGEST_MARK: usize = 64;

/// What tells the project a version is of from any other one that is or was
/// at the same address. Folder mode knows nothing that does.
fn identity(version: &str) -> Option<&str> {
    version.split_once('-').map(|(_, identity)| identity)
}

/// The save that created a project.
#[derive(Debug)]
struct Creation {
    /// What the tab that made it called it.
    mark: String,
    /// The version it made.
    version: String,
}

/// The recent saves of one project, all by one holder.
#[derive(Debug)]
struct Chain {
    /// The id of the holder that made them.
    holder: String,
    /// The version the first one replaced, then the version each one made.
    versions: VecDeque<String>,
}

/// One project's place among the remembered ones.
#[derive(Debug, Default)]
struct Slot {
    /// Its recent saves, by whoever saved it last; held for each save.
    chain: Arc<tokio::sync::Mutex<Option<Chain>>>,
    /// The save that created it, when that is known.
    creation: Option<Creation>,
    /// When it was last saved, as a count of saves.
    used: u64,
}

/// The remembered projects.
#[derive(Debug, Default)]
struct Slots {
    /// Each one's slot, by its address.
    projects: HashMap<ProjectAddress, Slot>,
    /// How many saves there were.
    saves: u64,
}

/// The recent saves of every project.
#[derive(Debug, Default)]
pub(crate) struct SaveChains {
    /// Locked only to find a slot, never while saving.
    slots: Mutex<Slots>,
}

/// A save's turn on its project: the next one waits until this is dropped.
#[derive(Debug)]
pub(crate) struct SaveTurn<'a> {
    /// Where the slot is.
    chains: &'a SaveChains,
    /// The project being saved.
    project: &'a ProjectAddress,
    /// Its recent saves.
    chain: OwnedMutexGuard<Option<Chain>>,
}

impl SaveChains {
    /// Waits for the saves of `project` under way, then takes the turn.
    pub(crate) async fn turn<'a>(&'a self, project: &'a ProjectAddress) -> SaveTurn<'a> {
        let chain = {
            let mut slots = self.slots();
            slots.saves = slots.saves.saturating_add(1);
            let used = slots.saves;
            let slot = slots.projects.entry(project.clone()).or_default();
            slot.used = used;
            Arc::clone(&slot.chain)
        };
        SaveTurn {
            chains: self,
            project,
            chain: chain.lock_owned().await,
        }
    }

    /// The mark of the save that created the project now at `project`, which
    /// is at `version`.
    pub(crate) fn creation(&self, project: &ProjectAddress, version: &str) -> Option<String> {
        self.slots()
            .projects
            .get(project)?
            .creation
            .as_ref()
            .filter(|creation| identity(&creation.version) == identity(version))
            .map(|creation| creation.mark.clone())
    }

    /// Forgets who created the project at `project`: it is not there any
    /// more.
    pub(crate) fn left(&self, project: &ProjectAddress) {
        if let Some(slot) = self.slots().projects.get_mut(project) {
            slot.creation = None;
        }
    }

    /// The slots.
    fn slots(&self) -> MutexGuard<'_, Slots> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl SaveTurn<'_> {
    /// The version that the saves of `holder` made out of `base`, or `base`
    /// itself when none did.
    pub(crate) fn follow(&self, holder: &str, base: String) -> String {
        self.chain
            .as_ref()
            .filter(|chain| chain.holder == holder && chain.versions.contains(&base))
            .and_then(|chain| chain.versions.back().cloned())
            .unwrap_or(base)
    }

    /// Notes that the save marked `mark` replaced `previous` with `version`,
    /// which created the project when there was none.
    pub(crate) fn note_creation(&self, mark: Option<String>, previous: &str, version: &str) {
        if previous != NO_PROJECT_VERSION {
            return;
        }
        if let Some(slot) = self.chains.slots().projects.get_mut(self.project) {
            slot.creation = mark
                .filter(|mark| mark.len() <= LONGEST_MARK)
                .map(|mark| Creation {
                    mark,
                    version: version.to_owned(),
                });
        }
    }

    /// Notes that `holder` replaced version `previous` with `version`.
    pub(crate) fn note(&mut self, holder: &str, previous: &str, version: &str) {
        let continued = self.chain.take().filter(|chain| {
            chain.holder == holder && chain.versions.back().is_some_and(|last| last == previous)
        });
        let mut chain = continued.unwrap_or_else(|| Chain {
            holder: holder.to_owned(),
            versions: VecDeque::from([previous.to_owned()]),
        });
        chain.versions.push_back(version.to_owned());
        if chain.versions.len() > REMEMBERED {
            chain.versions.pop_front();
        }
        *self.chain = Some(chain);
    }
}

impl Drop for SaveTurn<'_> {
    /// Forgets the project when nothing is known of it (its save was
    /// refused), and the one not saved for longest when there are too many.
    fn drop(&mut self) {
        let mut slots = self.chains.slots();
        // Whoever waits for a slot, or has the turn, holds it besides the
        // map. New ones have to pass the lock taken above.
        let ours = |slot: &Slot| Arc::strong_count(&slot.chain) == 2;
        if self.chain.is_none() && slots.projects.get(self.project).is_some_and(ours) {
            slots.projects.remove(self.project);
        }
        if slots.projects.len() > REMEMBERED_PROJECTS {
            let oldest = slots
                .projects
                .iter()
                .filter(|(_, slot)| Arc::strong_count(&slot.chain) == 1)
                .min_by_key(|(_, slot)| slot.used)
                .map(|(project, _)| project.clone());
            if let Some(project) = oldest {
                slots.projects.remove(&project);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Has `holder` replace `previous` with `version` in `project`.
    async fn note(chains: &SaveChains, project: &str, holder: &str, saved: (&str, &str)) {
        let project = ProjectAddress::local(project);
        chains.turn(&project).await.note(holder, saved.0, saved.1);
    }

    /// Where `base` leads for `holder` in `project`.
    async fn followed(chains: &SaveChains, project: &str, holder: &str, base: &str) -> String {
        let project = ProjectAddress::local(project);
        chains.turn(&project).await.follow(holder, base.to_owned())
    }

    #[tokio::test]
    async fn a_base_leads_to_the_last_save_of_the_same_tab() {
        let chains = SaveChains::default();
        assert_eq!(followed(&chains, "drone", "a", "v1").await, "v1");
        note(&chains, "drone", "a", ("v1", "v2")).await;
        note(&chains, "drone", "a", ("v2", "v3")).await;
        assert_eq!(followed(&chains, "drone", "a", "v1").await, "v3");
        assert_eq!(followed(&chains, "drone", "a", "v2").await, "v3");
        assert_eq!(followed(&chains, "drone", "a", "v0").await, "v0");
        assert_eq!(followed(&chains, "drone", "b", "v1").await, "v1");
        assert_eq!(followed(&chains, "quad", "a", "v1").await, "v1");
    }

    #[tokio::test]
    async fn a_save_by_someone_else_breaks_the_chain() {
        let chains = SaveChains::default();
        note(&chains, "drone", "a", ("v1", "v2")).await;
        // v3 was made on disk or over MCP, then the tab read it.
        note(&chains, "drone", "a", ("v3", "v4")).await;
        assert_eq!(followed(&chains, "drone", "a", "v1").await, "v1");
        assert_eq!(followed(&chains, "drone", "a", "v3").await, "v4");
        note(&chains, "drone", "b", ("v4", "v5")).await;
        assert_eq!(followed(&chains, "drone", "a", "v3").await, "v3");
    }

    #[tokio::test]
    async fn only_recent_versions_are_remembered() {
        let chains = SaveChains::default();
        for n in 0..100 {
            let saved = (format!("v{n}"), format!("v{}", n + 1));
            note(&chains, "drone", "a", (&saved.0, &saved.1)).await;
        }
        assert_eq!(followed(&chains, "drone", "a", "v1").await, "v1");
        assert_eq!(followed(&chains, "drone", "a", "v99").await, "v100");
    }

    #[tokio::test]
    async fn only_recently_saved_projects_are_remembered() {
        let chains = SaveChains::default();
        let busy = ProjectAddress::local("busy");
        let turn = chains.turn(&busy).await;
        note(&chains, "drone", "a", ("v1", "v2")).await;
        for n in 0..REMEMBERED_PROJECTS {
            note(&chains, &format!("p{n}"), "a", ("v1", "v2")).await;
            // Saved again and again, unlike `p0`.
            note(&chains, "kept", "a", ("v1", "v2")).await;
        }
        assert_eq!(chains.slots().projects.len(), REMEMBERED_PROJECTS);
        assert_eq!(followed(&chains, "kept", "a", "v1").await, "v2");
        assert_eq!(followed(&chains, "drone", "a", "v1").await, "v1");
        assert_eq!(followed(&chains, "p0", "a", "v1").await, "v1");
        // A project being saved keeps its turn, however old.
        assert!(chains.slots().projects.contains_key(&busy));
        drop(turn);
        // Nothing was saved there, so there is nothing to remember.
        assert!(!chains.slots().projects.contains_key(&busy));
    }
}
