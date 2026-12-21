//! Threads on views and the inbox (proposal 0007, task 0007.7).
//!
//! People discuss a system on its views: a thread belongs to one view and is
//! anchored to a point, a node or a connection there. Its first comment
//! opens it and the rest are replies, one level deep.
//!
//! Mentions, replies and new roles reach people through their inbox. These
//! are the types the [`crate::store::Store`] thread and inbox methods take
//! and answer; only database mode has them.

use serde::{Deserialize, Serialize};

use crate::events::{EventActor, EventRecord};

/// The longest comment, in characters.
pub const MAX_BODY: usize = 10_000;

/// Where a thread's pin sits on its view.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Anchor {
    /// A spot on the canvas, in world units; it stays put.
    Point {
        /// Horizontal position.
        x: f64,
        /// Vertical position.
        y: f64,
    },
    /// A spot on a node, which follows the node when it moves or resizes.
    Node {
        /// The node's key (`quadcopter/drone/esc`).
        node: String,
        /// The spot as a fraction of the node's width, 0 to 1.
        fx: f64,
        /// The spot as a fraction of the node's height, 0 to 1.
        fy: f64,
        /// Where the spot was last seen, for when the node is gone.
        x: f64,
        /// See `x`.
        y: f64,
    },
    /// A connection, wherever it is drawn.
    Connection {
        /// The system the connection belongs to.
        system: String,
        /// The connection's label in that system.
        connection: String,
        /// Where it was last seen, for when it is gone.
        x: f64,
        /// See `x`.
        y: f64,
    },
}

/// An [`Anchor`] as the `threads` table stores it, one column each.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AnchorColumns {
    /// `point`, `node` or `connection`.
    pub kind: String,
    /// The pin's position.
    pub x: f64,
    /// See `x`.
    pub y: f64,
    /// A node anchor's key.
    pub node: Option<String>,
    /// A node anchor's horizontal fraction.
    pub fx: Option<f64>,
    /// A node anchor's vertical fraction.
    pub fy: Option<f64>,
    /// A connection anchor's system.
    pub system: Option<String>,
    /// A connection anchor's label.
    pub connection: Option<String>,
}

impl Anchor {
    /// The anchor as stored: the columns [`Self::from_columns`] reads back.
    #[must_use]
    pub fn columns(&self) -> AnchorColumns {
        let (x, y) = self.position();
        let mut columns = AnchorColumns {
            kind: self.kind().to_owned(),
            x,
            y,
            ..AnchorColumns::default()
        };
        match self {
            Self::Point { .. } => {}
            Self::Node { node, fx, fy, .. } => {
                columns.node = Some(node.clone());
                columns.fx = Some(*fx);
                columns.fy = Some(*fy);
            }
            Self::Connection {
                system, connection, ..
            } => {
                columns.system = Some(system.clone());
                columns.connection = Some(connection.clone());
            }
        }
        columns
    }

    /// The anchor stored in `columns`; one whose kind lacks its columns
    /// reads as a plain point, and a node's missing fractions as its middle.
    #[must_use]
    pub fn from_columns(columns: AnchorColumns) -> Self {
        let AnchorColumns {
            kind,
            x,
            y,
            node,
            fx,
            fy,
            system,
            connection,
        } = columns;
        match (kind.as_str(), node, system, connection) {
            ("node", Some(node), _, _) => Self::Node {
                node,
                fx: fx.unwrap_or(0.5),
                fy: fy.unwrap_or(0.5),
                x,
                y,
            },
            ("connection", _, Some(system), Some(connection)) => Self::Connection {
                system,
                connection,
                x,
                y,
            },
            _ => Self::Point { x, y },
        }
    }

    /// `point`, `node` or `connection`, as stored.
    #[must_use]
    pub const fn kind(&self) -> &'static str {
        match self {
            Self::Point { .. } => "point",
            Self::Node { .. } => "node",
            Self::Connection { .. } => "connection",
        }
    }

    /// The pin's position, or its last known one.
    #[must_use]
    pub const fn position(&self) -> (f64, f64) {
        match self {
            Self::Point { x, y } | Self::Node { x, y, .. } | Self::Connection { x, y, .. } => {
                (*x, *y)
            }
        }
    }
}

/// One comment of a thread.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    /// Its id, unique on the instance.
    pub id: i64,
    /// Who wrote it.
    pub author: Option<EventActor>,
    /// Its Markdown; `None` once deleted.
    pub body: Option<String>,
    /// When it was written, RFC 3339.
    pub created_at: String,
    /// When its text last changed.
    pub edited_at: Option<String>,
    /// When it was deleted.
    pub deleted_at: Option<String>,
}

/// A thread on a view, with its comments, oldest first.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    /// Its id, unique on the instance.
    pub id: i64,
    /// The label of the view it is on.
    pub view: String,
    /// Where its pin sits.
    pub anchor: Anchor,
    /// Whether its view, node or connection is gone; the pin then stays at
    /// its last position.
    pub outdated: bool,
    /// The head revision when it was started.
    pub revision: i64,
    /// Who started it.
    pub author: Option<EventActor>,
    /// When it was started.
    pub created_at: String,
    /// When it was resolved, while it is.
    pub resolved_at: Option<String>,
    /// Who resolved it, while it is.
    pub resolved_by: Option<EventActor>,
    /// Its comments, the opening one first.
    pub comments: Vec<Comment>,
}

/// A thread to start.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct NewThread {
    /// The label of the view to start it on.
    pub view: String,
    /// Where its pin sits.
    pub anchor: Anchor,
    /// The opening comment's Markdown.
    pub body: String,
}

/// Where a project's threads and activity stand, for polls to compare.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cursors {
    /// The newest thread or comment event, 0 for none.
    pub threads: i64,
    /// The newest event of any kind, 0 for none.
    pub activity: i64,
}

/// Why a notification reached someone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    /// They, or a group they belong to, were @mentioned.
    Mention,
    /// Someone replied in a thread they take part in.
    Reply,
    /// They were given a role on a project.
    Member,
}

impl Reason {
    /// The name stored in `notifications.reason`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Mention => "mention",
            Self::Reply => "reply",
            Self::Member => "member",
        }
    }

    /// The reason stored as `name`.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "mention" => Some(Self::Mention),
            "reply" => Some(Self::Reply),
            "member" => Some(Self::Member),
            _ => None,
        }
    }
}

/// One entry of someone's inbox.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    /// Its id.
    pub id: i64,
    /// Why it reached them.
    pub reason: Reason,
    /// Whether they have read it.
    pub read: bool,
    /// What happened.
    pub event: EventRecord,
}

/// A page of someone's inbox, newest first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inbox {
    /// The notifications.
    pub notifications: Vec<Notification>,
    /// How many of all their notifications are unread.
    pub unread: i64,
    /// The `before` of the next page, if there is one.
    pub next: Option<i64>,
}

/// The handles a comment @mentions, in order, each once: `@` at the start
/// or after a character that cannot be part of a handle, then the handle's
/// characters (lowercase letters, digits, `-` and `_`).
#[must_use]
pub fn mentions(body: &str) -> Vec<String> {
    let handle_char =
        |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_';
    let mut found: Vec<String> = Vec::new();
    let mut previous: Option<char> = None;
    // The handle being read, while after an `@` that starts one.
    let mut reading: Option<String> = None;
    for c in body.chars().chain(std::iter::once(' ')) {
        if let Some(handle) = reading.as_mut() {
            if handle_char(c) {
                handle.push(c);
                previous = Some(c);
                continue;
            }
            let handle = handle.trim_end_matches(['-', '_']).to_owned();
            if !handle.is_empty() && !found.contains(&handle) {
                found.push(handle);
            }
            reading = None;
        }
        if c == '@' && previous.is_none_or(|p| !(handle_char(p) || p.is_alphanumeric())) {
            reading = Some(String::new());
        }
        previous = Some(c);
    }
    found
}

/// What `send_email` was asked to send, for tests to read back.
#[cfg(test)]
pub static SENT: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());

/// Sends an email: the placeholder for when there is mail. It sends
/// nothing and only writes a log line; invites and password resets are links
/// an admin copies and sends by hand.
pub fn send_email(to: &str, subject: &str, body: &str) {
    tracing::info!(
        to,
        subject,
        chars = body.chars().count(),
        "email not sent: no mail configured"
    );
    #[cfg(test)]
    if let Ok(mut sent) = SENT.lock() {
        sent.push((to.to_owned(), subject.to_owned()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mentions_are_found_once_each_in_order() {
        assert_eq!(
            mentions("@ada can you check this with @crew-a? cc @ada."),
            vec!["ada".to_owned(), "crew-a".to_owned()]
        );
    }

    #[test]
    fn emails_and_words_are_not_mentions() {
        assert_eq!(
            mentions("mail ada@example.com or a@ b"),
            Vec::<String>::new()
        );
        assert_eq!(mentions("(@bob)"), vec!["bob".to_owned()]);
        assert_eq!(mentions("@Bob"), Vec::<String>::new());
    }

    #[test]
    fn anchors_read_and_write_their_kind() {
        let anchor: Anchor = serde_json::from_value(serde_json::json!({
            "kind": "node", "node": "quadcopter/drone", "fx": 0.5, "fy": 0.25, "x": 10.0, "y": 20.0
        }))
        .unwrap();
        assert_eq!(anchor.kind(), "node");
        assert_eq!(anchor.position(), (10.0, 20.0));
        assert_eq!(serde_json::to_value(&anchor).unwrap()["kind"], "node");
    }

    #[test]
    fn anchors_survive_a_round_trip_through_their_columns() {
        let anchors = [
            Anchor::Point { x: 1.0, y: 2.0 },
            Anchor::Node {
                node: "quadcopter/drone".to_owned(),
                fx: 0.25,
                fy: 0.75,
                x: 3.0,
                y: 4.0,
            },
            Anchor::Connection {
                system: "quadcopter".to_owned(),
                connection: "power".to_owned(),
                x: 5.0,
                y: 6.0,
            },
        ];
        for anchor in anchors {
            let columns = anchor.columns();
            assert_eq!(columns.kind, anchor.kind());
            assert_eq!(Anchor::from_columns(columns), anchor);
        }
    }

    #[test]
    fn columns_without_their_anchor_data_read_as_a_point() {
        let columns = AnchorColumns {
            kind: "node".to_owned(),
            x: 7.0,
            y: 8.0,
            ..AnchorColumns::default()
        };
        assert_eq!(
            Anchor::from_columns(columns),
            Anchor::Point { x: 7.0, y: 8.0 }
        );
        let middle = AnchorColumns {
            kind: "node".to_owned(),
            node: Some("a".to_owned()),
            ..AnchorColumns::default()
        };
        assert_eq!(
            Anchor::from_columns(middle),
            Anchor::Node {
                node: "a".to_owned(),
                fx: 0.5,
                fy: 0.5,
                x: 0.0,
                y: 0.0,
            }
        );
    }
}
