import { describe, expect, it } from "vitest";
import { InMemoryProjectStore } from "../../../../../vfs/vfsStore";
import { openProjectFs } from "../../../../../vfs/fs";
import {
  ComponentDocs,
  type DocumentedComponent,
} from "./componentDocs.svelte";
import { DOCS_DIR } from "./docs";

function component(label: string, tags: string[] = []): DocumentedComponent {
  return { label, full_name: ` ${label} board `, tags };
}

async function withDoc(key: string, content: string) {
  const store = new InMemoryProjectStore();
  const project = await store.createProject("component-docs-test");
  const fs = openProjectFs(store, project.id);
  await fs.mkdir(DOCS_DIR, { recursive: true });
  await fs.writeFile(`${DOCS_DIR}/${key}.md`, content);
  return fs;
}

describe("ComponentDocs", () => {
  it("shows nothing for a component without a doc or tags", () => {
    const docs = new ComponentDocs();
    expect(docs.hoverDoc(component("mcu"))).toBeNull();
    expect(docs.hoverDoc(undefined)).toBeNull();
  });

  it("shows a component's tags even without a doc", () => {
    const docs = new ComponentDocs();
    expect(docs.hoverDoc(component("mcu", ["compute"]))).toEqual({
      title: "mcu board",
      tags: ["compute"],
      content: undefined,
    });
  });

  it.each(["", "  "])(
    "titles a component with full_name %j by its label",
    (full_name) => {
      const docs = new ComponentDocs();
      const unnamed = { ...component("mcu", ["compute"]), full_name };
      expect(docs.hoverDoc(unnamed)?.title).toBe("mcu");
    },
  );

  it("shows the doc whose key is the component's label once loaded", async () => {
    const docs = new ComponentDocs();
    const fs = await withDoc("mcu", "# MCU");
    docs.load(fs);
    await expect
      .poll(() => docs.hoverDoc(component("mcu"))?.content)
      .toBe("# MCU");
  });

  it("ignores a read that was superseded", async () => {
    const docs = new ComponentDocs();
    const stale = await withDoc("mcu", "# Old");
    const stop = docs.load(stale);
    stop();
    docs.load(null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(docs.hoverDoc(component("mcu"))).toBeNull();
  });
});
