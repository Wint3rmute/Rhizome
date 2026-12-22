//! Which versions each tab's own saves made out of which, so that the last
//! save of a closing tab can still be checked against what it read.
//!
//! A page that is being closed cannot wait for the save it has under way, so
//! it cannot know the version that save makes. It names the last version it
//! does know and says that a save is in flight; [`SaveChains`] follows this
//! tab's own saves from there. A save by anyone else is not part of the
//! chain, so the version check still refuses to overwrite it.

use std::collections::{HashMap, VecDeque};

use crate::store::ProjectAddress;

/// How many versions of a project are remembered: far more than a tab can
/// have in flight.
const REMEMBERED: usize = 32;

/// The recent saves of one project, all by one holder.
#[derive(Debug)]
struct Chain {
    /// The id of the holder that made them.
    holder: String,
    /// The version the first one replaced, then the version each one made.
    versions: VecDeque<String>,
}

/// The recent saves of every project, by whoever saved it last.
#[derive(Debug, Default)]
pub(crate) struct SaveChains {
    /// The chains by project address.
    chains: HashMap<ProjectAddress, Chain>,
}

impl SaveChains {
    /// The version that the saves of `holder` made out of `base`, or `base`
    /// itself when none did.
    pub(crate) fn follow(&self, project: &ProjectAddress, holder: &str, base: String) -> String {
        self.chains
            .get(project)
            .filter(|chain| chain.holder == holder && chain.versions.contains(&base))
            .and_then(|chain| chain.versions.back().cloned())
            .unwrap_or(base)
    }

    /// Notes that `holder` replaced version `previous` with `version`.
    pub(crate) fn note(
        &mut self,
        project: &ProjectAddress,
        holder: &str,
        previous: &str,
        version: &str,
    ) {
        let continues = self.chains.get(project).is_some_and(|chain| {
            chain.holder == holder && chain.versions.back().is_some_and(|last| last == previous)
        });
        if !continues {
            self.chains.insert(
                project.clone(),
                Chain {
                    holder: holder.to_owned(),
                    versions: VecDeque::from([previous.to_owned()]),
                },
            );
        }
        if let Some(chain) = self.chains.get_mut(project) {
            chain.versions.push_back(version.to_owned());
            if chain.versions.len() > REMEMBERED {
                chain.versions.pop_front();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `follow` as a plain comparison.
    fn followed(chains: &SaveChains, holder: &str, base: &str) -> String {
        chains.follow(&ProjectAddress::local("drone"), holder, base.to_owned())
    }

    #[test]
    fn a_base_leads_to_the_last_save_of_the_same_tab() {
        let drone = ProjectAddress::local("drone");
        let mut chains = SaveChains::default();
        assert_eq!(followed(&chains, "a", "v1"), "v1");
        chains.note(&drone, "a", "v1", "v2");
        chains.note(&drone, "a", "v2", "v3");
        assert_eq!(followed(&chains, "a", "v1"), "v3");
        assert_eq!(followed(&chains, "a", "v2"), "v3");
        assert_eq!(followed(&chains, "a", "v0"), "v0");
        assert_eq!(followed(&chains, "b", "v1"), "v1");
    }

    #[test]
    fn a_save_by_someone_else_breaks_the_chain() {
        let drone = ProjectAddress::local("drone");
        let mut chains = SaveChains::default();
        chains.note(&drone, "a", "v1", "v2");
        // v3 was made on disk or over MCP, then the tab read it.
        chains.note(&drone, "a", "v3", "v4");
        assert_eq!(followed(&chains, "a", "v1"), "v1");
        assert_eq!(followed(&chains, "a", "v3"), "v4");
        chains.note(&drone, "b", "v4", "v5");
        assert_eq!(followed(&chains, "a", "v3"), "v3");
    }

    #[test]
    fn only_recent_versions_are_remembered() {
        let drone = ProjectAddress::local("drone");
        let mut chains = SaveChains::default();
        for n in 0..100 {
            chains.note(&drone, "a", &format!("v{n}"), &format!("v{}", n + 1));
        }
        assert_eq!(followed(&chains, "a", "v1"), "v1");
        assert_eq!(followed(&chains, "a", "v99"), "v100");
    }
}
