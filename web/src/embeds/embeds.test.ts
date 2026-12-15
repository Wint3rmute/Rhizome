import { describe, expect, it } from "vitest";
import {
  EmbedLinksClient,
  iframeSnippet,
  isExpired,
  shareTokenFromHash,
  shareUrl,
  viewLabelOf,
} from "./embeds";
import {
  fakeEmbedLink,
  fakeEmbedServer,
  fakeEmbedView,
} from "../testing/fakeEmbedServer";

describe("embed link helpers", () => {
  it("read the token from the fragment, and only an embed link's", () => {
    expect(shareTokenFromHash("#share=rhz_share_abc")).toBe("rhz_share_abc");
    expect(shareTokenFromHash("share=rhz_share_abc&x=1")).toBe("rhz_share_abc");
    for (const hash of ["", "#", "#share=", "#share=rhz_pat_abc", "#x=1"]) {
      expect(shareTokenFromHash(hash)).toBeNull();
    }
  });

  it("name a view by its file's name", () => {
    expect(viewLabelOf("drone.hcl")).toBe("drone");
    expect(viewLabelOf("views/more/power.hcl")).toBe("power");
    expect(viewLabelOf("main")).toBe("main");
  });

  it("put the token after the fragment's share=", () => {
    const url = "https://rhizome.example/projects/ada/drone/embed/drone.hcl";
    expect(shareUrl(url, "rhz_share_k3")).toBe(`${url}#share=rhz_share_k3`);
    expect(shareUrl(`${url}#old`, "rhz_share_k3")).toBe(
      `${url}#share=rhz_share_k3`,
    );
    expect(iframeSnippet(url)).toContain(`<iframe src="${url}"`);
  });

  it("tell an expired link", () => {
    const now = new Date("2026-12-15T00:00:00.000Z");
    expect(isExpired(fakeEmbedLink(1, "drone"), now)).toBe(false);
    expect(
      isExpired(
        fakeEmbedLink(1, "drone", { expiresAt: "2026-12-14T00:00:00.000Z" }),
        now,
      ),
    ).toBe(true);
  });
});

describe("EmbedLinksClient", () => {
  it("makes, lists and revokes a project's links", async () => {
    const server = fakeEmbedServer();
    const client = new EmbedLinksClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const created = await client.create("ada/drone", {
      view: "drone",
      baseline: "pdr",
      expiresInDays: 30,
    });
    expect(created.token).toMatch(/^rhz_share_/);
    expect(created.link).toMatchObject({ view: "drone", baseline: "pdr" });
    expect(await client.links("ada/drone")).toEqual([created.link]);
    await client.revoke("ada/drone", created.link.id);
    expect(await client.links("ada/drone")).toEqual([]);
    expect(server.requests).toEqual([
      "POST /api/projects/ada/drone/embed-links",
      "GET /api/projects/ada/drone/embed-links",
      `DELETE /api/projects/ada/drone/embed-links/${String(created.link.id)}`,
      "GET /api/projects/ada/drone/embed-links",
    ]);
  });

  it("reads what a token shows with the token as a bearer token", async () => {
    const view = fakeEmbedView();
    const server = fakeEmbedServer({ tokens: { rhz_share_ok: view } });
    const client = new EmbedLinksClient({ fetch: server.fetch });
    expect(await client.view("rhz_share_ok")).toEqual(view);
    await expect(client.view("rhz_share_revoked")).rejects.toThrow(
      "does not work",
    );
  });

  it("reads and turns the instance's embed links switch", async () => {
    const server = fakeEmbedServer();
    const client = new EmbedLinksClient({ fetch: server.fetch });
    expect(await client.settings()).toEqual({ embedLinks: true });
    expect(await client.updateSettings({ embedLinks: false })).toEqual({
      embedLinks: false,
    });
    await expect(
      client.create("ada/drone", { view: "drone" }),
    ).rejects.toThrow();
  });
});
