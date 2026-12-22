// How the work of following and making a one-file change grows with the
// project: it may go through the files a few times, but not once per file.
// Counted in passes over the files timed on the same machine, because the
// times themselves are a few milliseconds and too noisy to compare by size.
import { describe, expect, it } from "vitest";
import { makeFakeFolderServer } from "../testing/fakeFolderServer";
import { readProjectSources } from "./compile";
import { openProjectFs } from "./fs";
import { ServerProjectStore } from "./serverStore";

const ID = "local/big";
const SIZES = [500, 1000, 2000];

/** An open project of `size` files, ten to a directory, and its server. */
async function openProject(size: number) {
  const server = makeFakeFolderServer();
  const files: Record<string, string | null> = { "main.hcl": "" };
  for (let i = 1; i < size; i += 1) {
    const dir = `views/group-${String(Math.floor(i / 10))}`;
    files.views = null;
    files[dir] = null;
    files[`${dir}/view-${String(i)}.hcl`] = `# ${String(i)}\n`.repeat(20);
  }
  server.seed("big", files);
  const store = new ServerProjectStore("http://fake", {
    fetch: server.fetch,
    headers: () => ({ "x-rhizome-tab": "tab-a" }),
  });
  await store.listNodes(ID);
  const project = server.projects.get("big");
  if (project === undefined) throw new Error("the project was not seeded");
  return { store, project, fs: openProjectFs(store, ID) };
}

type Opened = Awaited<ReturnType<typeof openProject>>;

const EDITED = "views/group-1/view-15.hcl";

/** Someone else saves one file, and this tab reads the project again. */
async function followChange({ store, project, fs }: Opened, turn: number) {
  const previous = `v${String(project.version)}`;
  project.version += 1;
  project.files.set(EDITED, `# followed ${String(turn)}\n`);
  store.noteSaved(ID, {
    previous,
    version: `v${String(project.version)}`,
    paths: [EDITED],
  });
  store.invalidate();
  const sources = await readProjectSources(fs);
  expect(sources.find(({ filename }) => filename === EDITED)?.content).toBe(
    `# followed ${String(turn)}\n`,
  );
}

/** This tab saves one file. */
async function saveChange({ project, fs }: Opened, turn: number) {
  await fs.writeFile(EDITED, `# saved ${String(turn)}\n`);
  expect(project.files.get(EDITED)).toBe(`# saved ${String(turn)}\n`);
}

/** The quickest of a few runs, which the rest of the machine disturbs least. */
async function quickest(run: (turn: number) => Promise<void>): Promise<number> {
  let best = Infinity;
  for (let turn = 0; turn < 7; turn += 1) {
    const start = performance.now();
    await run(turn);
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/** Goes through all files of a project once: what linear work costs here. */
function pass(files: [string, string | null][]): Promise<void> {
  const sorted = files.toSorted(([a], [b]) => (a < b ? -1 : 1));
  const byPath = new Map(
    sorted.map(([path, content]) => [path.split("/").join("/"), content]),
  );
  expect(byPath.size).toBe(files.length);
  return Promise.resolve();
}

describe.each(SIZES)("a change of one file among %i", (size) => {
  it.each([
    ["followed", followChange],
    ["saved", saveChange],
  ])(
    "is %s in a few passes over the files",
    async (_, change) => {
      const opened = await openProject(size);
      const files = [...opened.project.files];
      const once = await quickest(() => pass(files));
      const time = await quickest((turn) => change(opened, turn));
      // It takes 2 to 5. Walking the tree once per file took hundreds.
      expect(
        time / once,
        `passes: ${time.toFixed(1)} ms, with ${once.toFixed(1)} ms for one`,
      ).toBeLessThan(30);
    },
    60_000,
  );
});
