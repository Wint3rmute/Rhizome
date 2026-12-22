// How the work of following and making a one-file change grows with the
// project. The time per file must stay about the same: work that walks the
// tree once per file takes four times as long per file in a tree four times
// the size.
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

describe("a change of one file in a large project", () => {
  it.each([
    ["followed", followChange],
    ["saved", saveChange],
  ])(
    "is %s in time that grows with the number of files",
    async (_, change) => {
      const times: number[] = [];
      for (const size of SIZES) {
        const opened = await openProject(size);
        times.push(await quickest((turn) => change(opened, turn)));
      }
      const [small = 0, , large = 0] = times;
      // Four times the files: linear work takes 4 times as long, quadratic 16.
      expect(
        large / small,
        `ms for ${SIZES.join("/")} files: ${times.map((ms) => ms.toFixed(1)).join("/")}`,
      ).toBeLessThan(8);
    },
    60_000,
  );
});
