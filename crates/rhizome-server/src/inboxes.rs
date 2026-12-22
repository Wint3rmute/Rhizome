//! Tells open sockets that an account's inbox changed.
//!
//! The store that keeps the notifications knows whose inbox a write changed
//! and says so once the write is committed ([`changed`]). Only the sockets of
//! those accounts hear it ([`watch`]); everyone else's have nothing to read
//! again.
//!
//! [`changed`]: crate::inboxes::Inboxes::changed
//! [`watch`]: crate::inboxes::Inboxes::watch

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use tokio::sync::watch;

/// The watched inboxes, by account.
#[derive(Debug, Default)]
pub struct Inboxes {
    /// One signal per account with a watcher.
    signals: Mutex<HashMap<i64, watch::Sender<()>>>,
}

impl Inboxes {
    /// Locks the map, carrying a poisoned mutex through.
    fn signals(&self) -> MutexGuard<'_, HashMap<i64, watch::Sender<()>>> {
        self.signals.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// What to watch to learn that `user`'s inbox changed. Changes that come
    /// before the watcher looks are one change to it.
    #[must_use]
    pub fn watch(&self, user: i64) -> watch::Receiver<()> {
        let mut signals = self.signals();
        // Accounts nobody watches any more.
        signals.retain(|_, signal| signal.receiver_count() > 0);
        signals
            .entry(user)
            .or_insert_with(|| watch::channel(()).0)
            .subscribe()
    }

    /// The inboxes of `users` changed.
    pub fn changed(&self, users: impl IntoIterator<Item = i64>) {
        let signals = self.signals();
        for user in users {
            if let Some(signal) = signals.get(&user) {
                signal.send_replace(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_wakes_the_accounts_own_watchers_alone() {
        let inboxes = Inboxes::default();
        let mut ada = inboxes.watch(1);
        let second = inboxes.watch(1);
        let bob = inboxes.watch(2);

        inboxes.changed([1, 3]);
        inboxes.changed([1]);

        assert!(ada.has_changed().unwrap());
        assert!(second.has_changed().unwrap());
        assert!(!bob.has_changed().unwrap());
        // Two changes, one wake.
        ada.borrow_and_update();
        assert!(!ada.has_changed().unwrap());
    }

    #[test]
    fn accounts_nobody_watches_are_forgotten() {
        let inboxes = Inboxes::default();
        drop(inboxes.watch(1));
        let _bob = inboxes.watch(2);
        assert_eq!(inboxes.signals().len(), 1);
    }
}
