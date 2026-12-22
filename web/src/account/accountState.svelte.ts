// Who is signed in, shared by the whole app (proposal 0007).
//
// Only a server in database mode has accounts (its `/api/instance` lists the
// `accounts` feature). The account is read once at start-up and again after
// the first save, since a visitor's first change makes their guest account
// on the server. Everything else reads it from here: the navbar's account
// menu, the lock badge ("You are …") and the store, which creates projects
// in the account's namespace.
//
// The live socket belongs to an account too. It is opened again when the
// account changes here, and when it says that this browser's account changed
// (signed out in another tab, deactivated) the account is read again.
import { currentInstance } from "../instance";
import { projectLock } from "../collab/projectLock.svelte";
import { AccountClient, type Account } from "./account";

let account = $state<Account | null>(null);
const client = new AccountClient();

/** Whether this instance has accounts (database mode). */
export function hasAccounts(): boolean {
  return currentInstance()?.features.includes("accounts") ?? false;
}

/** The signed-in account, or null for a visitor without one (so far). */
export function getAccount(): Account | null {
  return account;
}

/** Replaces the shared account (after signing in, renaming, …). */
export function setAccount(next: Account | null): void {
  account = next;
  projectLock.accountChanged(next?.handle ?? null);
}

projectLock.onAccount = (handle) => {
  if (handle !== (account?.handle ?? null)) void refreshAccount();
};

/** The client the shared state talks through. */
export function accountClient(): AccountClient {
  return client;
}

/** Reads the account from the server again. Never throws. */
export async function refreshAccount(): Promise<Account | null> {
  if (!hasAccounts()) return null;
  try {
    setAccount(await client.me());
  } catch (error) {
    console.warn("Could not read the account", error);
  }
  return account;
}

/**
 * Reads the account after a change when none is known yet: the change may
 * have made the visitor's guest account.
 */
export function noteChange(): void {
  if (account === null && hasAccounts()) void refreshAccount();
}

/** The account, making a guest account first when there is none. */
export async function ensureAccount(): Promise<Account> {
  const ensured = await client.ensure();
  setAccount(ensured);
  return ensured;
}

/** Renames the account; returns it renamed. */
export async function renameAccount(displayName: string): Promise<Account> {
  const renamed = await client.rename(displayName);
  setAccount(renamed);
  return renamed;
}

/** Signs this browser out. */
export async function signOut(): Promise<void> {
  await client.logout();
  setAccount(null);
}
