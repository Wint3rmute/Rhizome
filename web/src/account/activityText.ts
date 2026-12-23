// Activity entries and audit events in words, for the activity feed on a
// project's Overview and the admins' audit trail. Pure, so the wording is
// unit tested and the components only lay it out.
import type { AuditEvent, EditSession, EventActor, Via } from "./activity";
import {
  changeCount,
  describeChange,
  describeCounts,
  totalChanges,
  type ChangeCounts,
} from "../history/modelDiff";

/** Who acted, by name: the account, or what acted for nobody in particular. */
export function actorName(
  actor: EventActor | null,
  via: Via,
  client: string | null = null,
): string {
  const name =
    actor?.displayName ??
    (via === "cli" ? "Command line" : via === "system" ? "Rhizome" : "Someone");
  return client === null ? name : `${name} via ${client}`;
}

/** A string field of an event's payload, or `fallback`. */
function text(payload: Record<string, unknown>, key: string, fallback = "") {
  const value = payload[key];
  return typeof value === "string" ? value : fallback;
}

/** `Editor` for `editor`. */
function capitalized(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** `@handle`. */
function at(handle: string): string {
  return `@${handle}`;
}

/** How someone signed in, in words. */
function method(payload: Record<string, unknown>): string {
  switch (text(payload, "method")) {
    case "guest":
      return "as a guest";
    case "sign-in-link":
      return "with a sign-in link";
    case "setup":
      return "with the setup link";
    case "token":
      return "with an access token";
    default:
      return "";
  }
}

/**
 * What an event did, as the predicate of a sentence whose subject is
 * `actorName` ("renamed the project from drone to quad").
 */
export function describeEvent(event: AuditEvent): string {
  const p = event.payload;
  const from = text(p, "from");
  const to = text(p, "to");
  const member = at(text(p, "member"));
  switch (event.kind) {
    case "project.created":
      return "created the project";
    case "project.saved":
      return "saved the project";
    case "project.renamed":
      return `renamed the project from ${from} to ${to}`;
    case "project.moved":
      return `moved the project from ${from} to ${to}`;
    case "project.visibility_changed":
      return `made the project ${to}`;
    case "project.deleted":
      return "moved the project to the trash";
    case "project.restored":
      return "restored the project from the trash";
    case "project.purged":
      return "deleted the project for good";
    case "baseline.created":
      return `created the baseline "${text(p, "name")}"`;
    case "baseline.deleted":
      return `deleted the baseline "${text(p, "name")}"`;
    case "embed_link.created":
      return `made an embed link to ${text(p, "view", "a view")}${
        typeof p.baseline === "string" ? ` at the baseline "${p.baseline}"` : ""
      }`;
    case "embed_link.revoked":
      return `revoked an embed link to ${text(p, "view", "a view")}`;
    case "thread.created":
      return `started a thread on ${text(p, "view", "a view")}`;
    case "comment.created":
      return `replied on ${text(p, "view", "a view")}`;
    case "comment.edited":
      return "edited a comment";
    case "admin.event_deleted":
      return `deleted an activity entry (${text(p, "kind", "unknown")})`;
    case "comment.deleted":
      return "deleted a comment";
    case "thread.moved":
      return `moved a thread on ${text(p, "view", "a view")}`;
    case "thread.resolved":
      return `resolved a thread on ${text(p, "view", "a view")}`;
    case "thread.reopened":
      return `reopened a thread on ${text(p, "view", "a view")}`;
    case "member.role_changed":
      return from === ""
        ? `gave ${member} the ${capitalized(to)} role`
        : `changed ${member}'s role from ${capitalized(from)} to ${capitalized(to)}`;
    case "member.removed":
      return `took back ${member}'s role`;
    case "group.created":
      return `created the group ${at(text(p, "handle", event.group ?? ""))}`;
    case "group.updated":
      return `changed the settings of ${at(event.group ?? "")}`;
    case "group.handle_changed":
      return `changed a group's username from ${at(from)} to ${at(to)}`;
    case "group.member_role_changed":
      return from === ""
        ? `added ${member} to ${at(event.group ?? "")} as ${to === "owner" ? "an owner" : "a member"}`
        : `made ${member} ${to === "owner" ? "an owner" : "a member"} of ${at(event.group ?? "")}`;
    case "group.member_removed":
      return `took ${member} out of ${at(event.group ?? "")}`;
    case "user.created":
      return p.guest === true
        ? "joined as a guest"
        : `created the account ${at(text(p, "user"))}${p.admin === true ? " (admin)" : ""}`;
    case "user.renamed":
      return `changed their display name to ${text(p, "displayName")}`;
    case "user.handle_changed":
      return `changed their username from ${at(from)} to ${at(to)}`;
    case "user.deactivated":
      return `deactivated ${at(text(p, "user"))}`;
    case "user.reactivated":
      return `reactivated ${at(text(p, "user"))}`;
    case "auth.login":
      return `signed in ${method(p)}`.trim();
    case "auth.login_failed":
      return `failed to sign in ${method(p)}`.trim();
    case "auth.logout":
      return "signed out";
    case "auth.link_created":
      return `made a sign-in link for ${at(text(p, "user"))}`;
    case "token.created":
      return `created the access token "${text(p, "name")}" (${text(p, "scope")})`;
    case "token.revoked":
      return `revoked the access token "${text(p, "name")}"`;
    case "settings.changed":
      return p.embedLinks === false
        ? "turned embed links off"
        : p.embedLinks === true
          ? "turned embed links on"
          : "changed the instance settings";
    default:
      return event.kind;
  }
}

/** The whole sentence for an event: who, and what they did. */
export function eventSentence(event: AuditEvent): string {
  const client = event.agent ? event.client : null;
  return `${actorName(event.actor, event.via, client)} ${describeEvent(event)}`;
}

/**
 * The Markdown a comment event quotes, or "": shown under its sentence,
 * rendered (see `renderExcerpt`).
 */
export function eventExcerpt(event: AuditEvent): string {
  return text(event.payload, "excerpt");
}

/** The revision an event made or names, or null. */
export function eventRevision(event: AuditEvent): number | null {
  if (event.revision !== null) return event.revision;
  const revision = event.payload.revision;
  return typeof revision === "number" ? revision : null;
}

/** The Lucide icon of each kind of event: a visual cue next to its sentence. */
const EVENT_ICONS: Record<string, string> = {
  "project.created": "folder-plus",
  "project.saved": "save",
  "project.renamed": "pencil-line",
  "project.moved": "folder-input",
  "project.visibility_changed": "eye",
  "project.deleted": "trash",
  "project.restored": "rotate-ccw",
  "project.purged": "trash",
  "baseline.created": "flag",
  "baseline.deleted": "flag-off",
  "embed_link.created": "link",
  "embed_link.revoked": "unlink",
  "thread.created": "message-square-plus",
  "thread.moved": "move",
  "thread.resolved": "message-square-check",
  "thread.reopened": "message-square-dot",
  "comment.created": "message-square",
  "comment.edited": "message-square-text",
  "comment.deleted": "message-square-x",
  "admin.event_deleted": "eraser",
  "member.role_changed": "user-cog",
  "member.removed": "user-minus",
  "group.created": "users",
  "group.updated": "users",
  "group.handle_changed": "users",
  "group.member_role_changed": "user-plus",
  "group.member_removed": "user-minus",
  "user.created": "user-plus",
  "user.renamed": "user-pen",
  "user.handle_changed": "user-pen",
  "user.deactivated": "user-x",
  "user.reactivated": "user-check",
  "auth.login": "log-in",
  "auth.login_failed": "shield-exclamation-point",
  "auth.logout": "log-out",
  "auth.link_created": "link",
  "token.created": "key-round",
  "token.revoked": "key-round",
  "settings.changed": "settings",
};

/** The icon for an event of `kind`. */
export function eventIcon(kind: string): string {
  return EVENT_ICONS[kind] ?? "activity";
}

/** The icon for an editing session, from what it changed in the model. */
export function sessionIcon(session: {
  created: boolean;
  counts: ChangeCounts;
}): string {
  if (session.created) return "folder-plus";
  const total = totalChanges(session.counts);
  if (total === 0) return "save";
  if (total === session.counts.added) return "plus";
  if (total === session.counts.removed) return "minus";
  return "pencil";
}

/** Equal lines once, in order of first appearance, with how often each came. */
export function groupLines(lines: string[]): { text: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts].map(([text, count]) => ({ text, count }));
}

/** "1 save", "3 saves". */
function saves(count: number): string {
  return count === 1 ? "1 save" : `${String(count)} saves`;
}

/**
 * What an editing session did ("edited the project: 14 changes"). The count
 * is the model changes the server worked out from the saves; a session that
 * changed no model (only views or docs) counts its saves.
 */
export function describeSession(
  session: Pick<EditSession, "created" | "changes" | "saves">,
): string {
  const what = session.created ? "created the project" : "edited the project";
  const changes = totalChanges(session.changes);
  return `${what}: ${changes > 0 ? changeCount(changes) : saves(session.saves)}`;
}

/** The session's changes by kind ("9 added, 1 renamed"); "" for none. */
export function sessionChangeCounts(session: EditSession): string {
  return describeCounts(session.changes);
}

/**
 * The changes a session lists, one sentence each, and how many more it made
 * than it lists.
 */
export function sessionHighlights(session: EditSession): {
  lines: string[];
  more: number;
} {
  const lines = session.highlights.map(describeChange);
  return {
    lines,
    more: Math.max(0, totalChanges(session.changes) - lines.length),
  };
}

/** The revisions an editing session made ("revision 4", "revisions 4 to 9"). */
export function sessionRevisions(session: EditSession): string {
  const { firstRevision: first, lastRevision: last } = session;
  if (first === null || last === null) return "";
  return first === last
    ? `revision ${String(first)}`
    : `revisions ${String(first)} to ${String(last)}`;
}

/** "10:02" for an RFC 3339 time, in the viewer's time zone. */
function clock(time: string): string {
  return new Date(time).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** When something happened: "13 Dec, 10:02", or a span "13 Dec, 10:02 to 10:19". */
export function when(from: string, to: string = from): string {
  const start = new Date(from);
  const day = start.toLocaleDateString([], { day: "numeric", month: "short" });
  if (from === to) return `${day}, ${clock(from)}`;
  const sameDay = new Date(to).toDateString() === start.toDateString();
  return sameDay
    ? `${day}, ${clock(from)} to ${clock(to)}`
    : `${day}, ${clock(from)} to ${when(to)}`;
}
