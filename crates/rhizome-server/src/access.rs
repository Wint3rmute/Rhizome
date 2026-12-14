//! Who may do what to a project (proposal 0007, task 0007.4).
//!
//! A project has three roles: [`Role::Viewer`][viewer] reads it,
//! [`Role::Editor`][editor] also edits it (only Editors take the lock) and
//! [`Role::Owner`][owner] also manages it: members, visibility, renames,
//! transfers, deleting and restoring. A person's role on a project is the
//! highest of:
//!
//! - [`Role::Owner`][owner] in their own namespace (their handle);
//! - their role in the group that owns the project: group owners are project
//!   Owners, members get the group's default role;
//! - what the project grants them, directly or through one of their groups;
//! - [`Role::Viewer`][viewer] when the project's [`Visibility`][visibility]
//!   lets them see it, or when they are an instance admin, who can see every
//!   project.
//!
//! [`AccessContext`][context] holds what one person's roles depend on, read
//! once per request; [`AccessContext::role`][role] is the one rule both the
//! HTTP API and the MCP tools go through (the database store calls it for
//! every operation).
//!
//! [viewer]: crate::access::Role::Viewer
//! [editor]: crate::access::Role::Editor
//! [owner]: crate::access::Role::Owner
//! [visibility]: crate::access::Visibility
//! [context]: crate::access::AccessContext
//! [role]: crate::access::AccessContext::role

use std::collections::HashMap;
use std::fmt;

/// A role on a project, from least to most.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Role {
    /// Reads, exports and browses the project.
    Viewer,
    /// Also edits it.
    Editor,
    /// Also manages it: members, visibility, rename, transfer, delete.
    Owner,
}

impl Role {
    /// The name the API and the database use.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Viewer => "viewer",
            Self::Editor => "editor",
            Self::Owner => "owner",
        }
    }

    /// The role called `name`, if any.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "viewer" => Some(Self::Viewer),
            "editor" => Some(Self::Editor),
            "owner" => Some(Self::Owner),
            _ => None,
        }
    }
}

impl fmt::Display for Role {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Who may see a project besides its members.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Visibility {
    /// Members only.
    Private,
    /// Every signed-in account, guests included.
    Internal,
    /// Anyone, without signing in.
    Public,
}

impl Visibility {
    /// What new projects get.
    pub const DEFAULT: Self = Self::Public;

    /// The name the API and the database use.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Private => "private",
            Self::Internal => "internal",
            Self::Public => "public",
        }
    }

    /// The visibility called `name`, if any.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "private" => Some(Self::Private),
            "internal" => Some(Self::Internal),
            "public" => Some(Self::Public),
            _ => None,
        }
    }
}

impl fmt::Display for Visibility {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A role in a group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum GroupRole {
    /// Gets the group's default role on its projects.
    Member,
    /// Manages the group and owns its projects.
    Owner,
}

impl GroupRole {
    /// The name the API and the database use.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Member => "member",
            Self::Owner => "owner",
        }
    }

    /// The group role called `name`, if any.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "member" => Some(Self::Member),
            "owner" => Some(Self::Owner),
            _ => None,
        }
    }
}

/// What a project operation needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Read the project: its files, versions and lock state.
    Read,
    /// Change its content, which takes the lock.
    Edit,
    /// Manage it: members, visibility, rename, transfer, delete, restore.
    Manage,
}

impl Action {
    /// The least role that may do it.
    #[must_use]
    pub const fn needs(self) -> Role {
        match self {
            Self::Read => Role::Viewer,
            Self::Edit => Role::Editor,
            Self::Manage => Role::Owner,
        }
    }
}

/// The signed-in person a context is for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Person {
    /// Their account's row id.
    pub id: i64,
    /// Their handle, which is also their namespace.
    pub handle: String,
    /// Whether they are an instance admin.
    pub is_admin: bool,
}

/// What one person's roles depend on: who they are, their role in each
/// group's namespace and what projects grant them. Anonymous visitors (and
/// deactivated accounts) have an empty context.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AccessContext {
    /// The person, or `None` for an anonymous visitor.
    pub person: Option<Person>,
    /// Their role on the projects in each group namespace they belong to,
    /// by group handle: Owner for group owners, the group's default role for
    /// members.
    pub namespaces: HashMap<String, Role>,
    /// The groups they own, by handle: where they may create projects.
    pub owned_groups: Vec<String>,
    /// The best role projects grant them, directly or through a group, by
    /// project row id.
    pub grants: HashMap<i64, Role>,
}

impl AccessContext {
    /// A context for an anonymous visitor.
    #[must_use]
    pub fn anonymous() -> Self {
        Self::default()
    }

    /// The person's role on a project, or `None` when they may not even see
    /// it.
    #[must_use]
    pub fn role(&self, project_id: i64, namespace: &str, visibility: Visibility) -> Option<Role> {
        let seen = match visibility {
            Visibility::Public => Some(Role::Viewer),
            Visibility::Internal => self.person.as_ref().map(|_| Role::Viewer),
            Visibility::Private => None,
        };
        let Some(person) = &self.person else {
            return seen;
        };
        let own = (person.handle == namespace).then_some(Role::Owner);
        let admin = person.is_admin.then_some(Role::Viewer);
        [
            seen,
            own,
            admin,
            self.namespaces.get(namespace).copied(),
            self.grants.get(&project_id).copied(),
        ]
        .into_iter()
        .flatten()
        .max()
    }

    /// Whether the person may create projects in `namespace`: their own, or
    /// a group they own.
    #[must_use]
    pub fn may_create_in(&self, namespace: &str) -> bool {
        self.person.as_ref().is_some_and(|person| {
            person.handle == namespace || self.owned_groups.iter().any(|group| group == namespace)
        })
    }

    /// Whether the person is an instance admin.
    #[must_use]
    pub fn is_admin(&self) -> bool {
        self.person.as_ref().is_some_and(|person| person.is_admin)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ada() -> AccessContext {
        AccessContext {
            person: Some(Person {
                id: 1,
                handle: "ada".to_owned(),
                is_admin: false,
            }),
            ..AccessContext::default()
        }
    }

    #[test]
    fn roles_and_visibilities_round_trip_and_order() {
        for role in [Role::Viewer, Role::Editor, Role::Owner] {
            assert_eq!(Role::parse(role.as_str()), Some(role));
        }
        for visibility in [
            Visibility::Private,
            Visibility::Internal,
            Visibility::Public,
        ] {
            assert_eq!(Visibility::parse(visibility.as_str()), Some(visibility));
        }
        for role in [GroupRole::Member, GroupRole::Owner] {
            assert_eq!(GroupRole::parse(role.as_str()), Some(role));
        }
        assert_eq!(Role::parse("admin"), None);
        assert!(Role::Viewer < Role::Editor && Role::Editor < Role::Owner);
        assert_eq!(Action::Read.needs(), Role::Viewer);
        assert_eq!(Action::Edit.needs(), Role::Editor);
        assert_eq!(Action::Manage.needs(), Role::Owner);
    }

    #[test]
    fn visibility_decides_what_outsiders_see() {
        let anonymous = AccessContext::anonymous();
        assert_eq!(
            anonymous.role(7, "bob", Visibility::Public),
            Some(Role::Viewer)
        );
        assert_eq!(anonymous.role(7, "bob", Visibility::Internal), None);
        assert_eq!(anonymous.role(7, "bob", Visibility::Private), None);
        let ada = ada();
        assert_eq!(ada.role(7, "bob", Visibility::Public), Some(Role::Viewer));
        assert_eq!(ada.role(7, "bob", Visibility::Internal), Some(Role::Viewer));
        assert_eq!(ada.role(7, "bob", Visibility::Private), None);
    }

    #[test]
    fn people_own_their_namespace_whatever_its_visibility() {
        let ada = ada();
        assert_eq!(ada.role(7, "ada", Visibility::Private), Some(Role::Owner));
        assert!(ada.may_create_in("ada"));
        assert!(!ada.may_create_in("bob"));
        assert!(!AccessContext::anonymous().may_create_in("ada"));
    }

    #[test]
    fn groups_and_grants_add_up_to_the_highest_role() {
        let mut ada = ada();
        ada.namespaces.insert("crew".to_owned(), Role::Viewer);
        ada.namespaces.insert("owners".to_owned(), Role::Owner);
        ada.owned_groups.push("owners".to_owned());
        ada.grants.insert(7, Role::Editor);
        // A group member gets the group's default role on its projects …
        assert_eq!(ada.role(1, "crew", Visibility::Private), Some(Role::Viewer));
        // … unless the project grants more.
        assert_eq!(ada.role(7, "crew", Visibility::Private), Some(Role::Editor));
        // Group owners own the group's projects, and create them.
        assert_eq!(
            ada.role(2, "owners", Visibility::Private),
            Some(Role::Owner)
        );
        assert!(ada.may_create_in("owners"));
        assert!(!ada.may_create_in("crew"));
        // A grant works outside any group too.
        assert_eq!(ada.role(7, "bob", Visibility::Private), Some(Role::Editor));
    }

    #[test]
    fn admins_see_every_project_but_do_not_edit_it() {
        let mut admin = ada();
        if let Some(person) = admin.person.as_mut() {
            person.is_admin = true;
        }
        assert!(admin.is_admin());
        assert_eq!(
            admin.role(7, "bob", Visibility::Private),
            Some(Role::Viewer)
        );
        assert!(!ada().is_admin());
    }
}
