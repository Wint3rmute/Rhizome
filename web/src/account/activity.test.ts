import { describe, expect, it } from "vitest";
import { ActivityClient, type AuditEvent, type EditSession } from "./activity";
import {
  actorName,
  describeEvent,
  describeSession,
  sessionChangeCounts,
  sessionHighlights,
  eventSentence,
  eventExcerpt,
  eventIcon,
  groupLines,
  sessionIcon,
  sessionRevisions,
} from "./activityText";
import { AccountRequestError } from "./account";
import { builtin } from "../iconHelper";

const ada = { handle: "ada", displayName: "Ada" };

function event(
  kind: string,
  payload: Record<string, unknown> = {},
): AuditEvent {
  return {
    id: 1,
    at: "2026-12-13T10:02:00.000Z",
    kind,
    actor: ada,
    via: "web",
    agent: false,
    client: null,
    token: null,
    project: "ada/drone",
    group: null,
    revision: null,
    payload,
  };
}

function session(overrides: Partial<EditSession> = {}): EditSession {
  return {
    type: "edits",
    actor: ada,
    via: "web",
    agent: false,
    client: null,
    from: "2026-12-13T10:02:00.000Z",
    to: "2026-12-13T10:19:00.000Z",
    firstRevision: 4,
    lastRevision: 9,
    saves: 6,
    created: false,
    labels: [],
    changes: { added: 0, removed: 0, changed: 0, renamed: 0 },
    highlights: [],
    firstEvent: 1,
    lastEvent: 6,
    ...overrides,
  };
}

/** A fetch that answers `body` and remembers the URLs it was asked for. */
function answering(body: unknown, status = 200) {
  const urls: string[] = [];
  const fetchImpl = (input: RequestInfo | URL) => {
    urls.push(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  };
  return { urls, fetch: fetchImpl };
}

describe("ActivityClient", () => {
  it("reads a project's feed page by page", async () => {
    const server = answering({
      entries: [session(), { type: "event", ...event("project.renamed") }],
      next: 7,
    });
    const client = new ActivityClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const page = await client.projectActivity("ada/drone", {
      before: 12,
      limit: 5,
    });
    expect(server.urls).toEqual([
      "/api/projects/ada/drone/activity?before=12&limit=5",
    ]);
    expect(page.entries.map((entry) => entry.type)).toEqual(["edits", "event"]);
    expect(page.next).toBe(7);
  });

  it("reads the audit trail with a kind filter", async () => {
    const server = answering({ events: [event("auth.login")], next: null });
    const client = new ActivityClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const page = await client.auditTrail({ kind: "auth." });
    expect(server.urls).toEqual(["/api/admin/events?kind=auth."]);
    expect(page.events[0]?.kind).toBe("auth.login");
    await client.auditTrail();
    expect(server.urls[1]).toBe("/api/admin/events");
  });

  it("says why the server refused", async () => {
    const server = answering({ message: "only admins can do this" }, 403);
    const client = new ActivityClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const refused = client.auditTrail();
    await expect(refused).rejects.toBeInstanceOf(AccountRequestError);
    await expect(refused).rejects.toThrow("only admins can do this");
  });
});

describe("activity in words", () => {
  it("names who acted, agents with their client", () => {
    expect(actorName(ada, "web")).toBe("Ada");
    expect(actorName(ada, "mcp", "claude-code")).toBe("Ada via claude-code");
    expect(actorName(null, "cli")).toBe("Command line");
    expect(actorName(null, "system")).toBe("Rhizome");
    expect(actorName(null, "web")).toBe("Someone");
  });

  it("describes project changes", () => {
    expect(
      describeEvent(
        event("project.renamed", { from: "ada/drone", to: "ada/quad" }),
      ),
    ).toBe("renamed the project from ada/drone to ada/quad");
    expect(
      describeEvent(
        event("project.visibility_changed", { from: "public", to: "private" }),
      ),
    ).toBe("made the project private");
    expect(
      describeEvent(
        event("member.role_changed", {
          member: "bob",
          from: null,
          to: "editor",
        }),
      ),
    ).toBe("gave @bob the Editor role");
    expect(
      describeEvent(
        event("member.role_changed", {
          member: "bob",
          from: "editor",
          to: "viewer",
        }),
      ),
    ).toBe("changed @bob's role from Editor to Viewer");
    // Revision numbers belong to the details, not the sentence.
    expect(describeEvent({ ...event("project.saved"), revision: 4 })).toBe(
      "saved the project",
    );
  });

  it("describes sign-ins, tokens and accounts", () => {
    expect(eventSentence(event("auth.login", { method: "sign-in-link" }))).toBe(
      "Ada signed in with a sign-in link",
    );
    expect(
      eventSentence({
        ...event("auth.login_failed", { method: "token" }),
        actor: null,
        via: "mcp",
      }),
    ).toBe("Someone failed to sign in with an access token");
    expect(
      describeEvent(event("token.created", { name: "laptop", scope: "write" })),
    ).toBe('created the access token "laptop" (write)');
    expect(describeEvent(event("user.created", { guest: true }))).toBe(
      "joined as a guest",
    );
    expect(
      eventSentence({
        ...event("user.deactivated", { user: "grace" }),
        actor: null,
        via: "cli",
      }),
    ).toBe("Command line deactivated @grace");
    expect(describeEvent(event("something.new"))).toBe("something.new");
    expect(
      describeEvent(event("baseline.created", { name: "PDR", revision: 12 })),
    ).toBe('created the baseline "PDR"');
    expect(describeEvent(event("baseline.deleted", { name: "PDR" }))).toBe(
      'deleted the baseline "PDR"',
    );
    expect(
      describeEvent(
        event("thread.created", { view: "drone", excerpt: "Too heavy?" }),
      ),
    ).toBe("started a thread on drone");
    expect(describeEvent(event("thread.resolved", { view: "drone" }))).toBe(
      "resolved a thread on drone",
    );
    expect(
      describeEvent(
        event("embed_link.created", { view: "drone", baseline: "pdr" }),
      ),
    ).toBe('made an embed link to drone at the baseline "pdr"');
    expect(describeEvent(event("embed_link.revoked", { view: "drone" }))).toBe(
      "revoked an embed link to drone",
    );
    expect(
      describeEvent(event("settings.changed", { embedLinks: false })),
    ).toBe("turned embed links off");
  });

  it("counts a session's model changes instead of its saves", () => {
    const changes = { added: 9, removed: 0, changed: 2, renamed: 1 };
    const highlights = [
      {
        entity: "system" as const,
        path: "quad",
        change: "renamed" as const,
        from: "drone",
      },
      { entity: "component" as const, path: "esc", change: "added" as const },
    ];
    const busy = session({ changes, highlights });
    expect(describeSession(busy)).toBe("edited the project: 12 changes");
    expect(
      describeSession(session({ created: true, changes, highlights })),
    ).toBe("created the project: 12 changes");
    expect(sessionChangeCounts(busy)).toBe("9 added, 2 changed, 1 renamed");
    expect(sessionHighlights(busy)).toEqual({
      lines: ["renamed system drone to quad", "added component esc"],
      more: 10,
    });
    expect(sessionChangeCounts(session())).toBe("");
    expect(sessionHighlights(session())).toEqual({ lines: [], more: 0 });
  });

  it("sums up an editing session", () => {
    expect(describeSession(session())).toBe("edited the project: 6 saves");
    expect(describeSession(session({ created: true, saves: 1 }))).toBe(
      "created the project: 1 save",
    );
    expect(sessionRevisions(session())).toBe("revisions 4 to 9");
    expect(sessionRevisions(session({ firstRevision: 9 }))).toBe("revision 9");
  });
});

describe("ActivityClient.deleteEvent", () => {
  it("sends DELETE for the entry", async () => {
    const calls: { url: string; method: string | undefined }[] = [];
    const client = new ActivityClient({
      fetch: (input, init) => {
        calls.push({
          url:
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.href
                : input.url,
          method: init?.method,
        });
        return Promise.resolve(new Response(null, { status: 204 }));
      },
      headers: () => ({}),
    });
    await client.deleteEvent("ada/drone", 7);
    expect(calls).toEqual([
      { url: "/api/projects/ada/drone/activity/7", method: "DELETE" },
    ]);
  });

  it("surfaces a refusal", async () => {
    const client = new ActivityClient({
      fetch: () =>
        Promise.resolve(
          Response.json({ message: "only owners" }, { status: 403 }),
        ),
      headers: () => ({}),
    });
    await expect(client.deleteEvent("ada/drone", 7)).rejects.toBeInstanceOf(
      AccountRequestError,
    );
  });
});

describe("describeEvent for deleted entries", () => {
  it("names the kind, not the content", () => {
    expect(
      describeEvent(event("admin.event_deleted", { kind: "thread.created" })),
    ).toBe("deleted an activity entry (thread.created)");
  });
});

describe("activity icons", () => {
  it("has a drawing for every icon it names", () => {
    for (const kind of [
      "project.created",
      "project.saved",
      "project.renamed",
      "project.moved",
      "project.visibility_changed",
      "project.deleted",
      "project.restored",
      "project.purged",
      "baseline.created",
      "baseline.deleted",
      "embed_link.created",
      "embed_link.revoked",
      "thread.created",
      "thread.moved",
      "thread.resolved",
      "thread.reopened",
      "comment.created",
      "comment.edited",
      "comment.deleted",
      "admin.event_deleted",
      "member.role_changed",
      "member.removed",
      "group.created",
      "group.updated",
      "group.handle_changed",
      "group.member_role_changed",
      "group.member_removed",
      "user.created",
      "user.renamed",
      "user.handle_changed",
      "user.deactivated",
      "user.reactivated",
      "auth.login",
      "auth.login_failed",
      "auth.logout",
      "auth.link_created",
      "token.created",
      "token.revoked",
      "settings.changed",
    ]) {
      expect(() => builtin(eventIcon(kind))).not.toThrow();
    }
  });

  it("tells events apart at a glance", () => {
    expect(eventIcon("project.created")).toBe("folder-plus");
    expect(eventIcon("project.deleted")).toBe("trash");
    expect(eventIcon("baseline.created")).toBe("flag");
    expect(eventIcon("comment.created")).toBe("message-square");
    expect(eventIcon("member.removed")).toBe("user-minus");
    expect(eventIcon("auth.login_failed")).toBe("shield-exclamation-point");
    expect(eventIcon("token.created")).toBe("key-round");
    expect(eventIcon("something.new")).toBe("activity");
  });

  it("picks a session's icon from what it changed", () => {
    const none = { added: 0, removed: 0, changed: 0, renamed: 0 };
    const icon = (counts: Partial<typeof none>) =>
      sessionIcon({ created: false, counts: { ...none, ...counts } });
    expect(sessionIcon({ created: true, counts: none })).toBe("folder-plus");
    expect(icon({ added: 2 })).toBe("plus");
    expect(icon({ removed: 1 })).toBe("minus");
    expect(icon({ added: 1, changed: 1 })).toBe("pencil");
    expect(icon({})).toBe("save");
  });

  it("counts repeated changes once", () => {
    expect(groupLines(["a", "b", "a", "a"])).toEqual([
      { text: "a", count: 3 },
      { text: "b", count: 1 },
    ]);
  });
});

describe("comment excerpts", () => {
  it("are shown apart from the sentence, to render as Markdown", () => {
    const reply = event("comment.created", {
      view: "drone",
      excerpt: "**Too** heavy?",
    });
    expect(describeEvent(reply)).toBe("replied on drone");
    expect(eventExcerpt(reply)).toBe("**Too** heavy?");
    expect(eventExcerpt(event("thread.resolved", { view: "drone" }))).toBe("");
  });
});
