import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ComponentVisualSnapshot,
  WorkspaceHarness,
} from "./WorkspaceHarness";

const FIXTURES = ["empty", "drone", "software-house", "apollo-11"] as const;
type Fixture = (typeof FIXTURES)[number];

const COLORS = [undefined, "violet", "green", "amber"] as const;
const BORDERS = [undefined, "solid", "dashed", "dotted"] as const;
const FONTS = [undefined, "bold", "italic", "underline"] as const;

interface GeneratedEdit {
  kind: "visual" | "move" | "diagram" | "create" | "delete" | "undo";
  componentSelector: number;
  colorSelector: number;
  borderSelector: number;
  fontSelector: number;
  x: number;
  y: number;
  diagramSelector: number;
}

async function createFixture(fixture: Fixture): Promise<WorkspaceHarness> {
  return fixture === "empty"
    ? await WorkspaceHarness.empty()
    : await WorkspaceHarness.fromExample(fixture);
}

function expectUnrelatedVisualsUnchanged(
  before: Record<string, ComponentVisualSnapshot>,
  after: Record<string, ComponentVisualSnapshot>,
  changedKey: string,
): void {
  for (const [key, visuals] of Object.entries(before)) {
    if (key === changedKey) continue;
    expect(
      after[key],
      `mutation-isolation: unexpected change to ${key}`,
    ).toEqual(visuals);
  }
}

const editArbitrary = fc.record({
  kind: fc.constantFrom(
    "visual",
    "move",
    "diagram",
    "create",
    "delete",
    "undo",
  ),
  componentSelector: fc.nat(),
  colorSelector: fc.nat(),
  borderSelector: fc.nat(),
  fontSelector: fc.nat(),
  x: fc.integer({ min: -2_000, max: 2_000 }),
  y: fc.integer({ min: -2_000, max: 2_000 }),
  diagramSelector: fc.nat(),
});

describe("deterministic workspace simulation", () => {
  it("preserves invariants across 300 generated multi-step mutation sequences", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...FIXTURES),
        fc.array(editArbitrary, { minLength: 2, maxLength: 6 }),
        async (fixture, edits) => {
          const workspace = await createFixture(fixture);
          workspace.assertInvariants();

          const editableKeys = workspace.editableComponentKeys();
          const allKeys = workspace.componentKeys;

          for (const edit of edits as GeneratedEdit[]) {
            if (edit.kind === "diagram") {
              const selectionBefore = workspace.selectedComponentKey;
              expect(
                await workspace.dispatch({
                  type: "add-diagram-view",
                  name: `generated-${String(edit.diagramSelector % 8)}`,
                }),
              ).toBe(true);
              workspace.assertInvariants();
              expect(workspace.selectedComponentKey).toBe(selectionBefore);
              continue;
            }

            if (edit.kind === "undo") {
              // Reversibility: undo then redo must both preserve
              // invariants; redo restores what undo removed.
              if (!workspace.canUndo) continue;
              expect(await workspace.dispatch({ type: "undo" })).toBe(true);
              workspace.assertInvariants();
              if (workspace.canRedo) {
                expect(await workspace.dispatch({ type: "redo" })).toBe(true);
                workspace.assertInvariants();
              }
              continue;
            }

            // Model-structure ops respect editableComponentKeys guards:
            // single primary HCL file, apollo-11 excluded, visual-owners
            // only (sourced instances edit shared definitions).
            if (edit.kind === "create") {
              const editable = workspace.editableComponentKeys();
              // Empty fixture has no editable owners yet but can still
              // create into a fresh "main" system via the dispatcher
              // fallback; other guarded fixtures skip when empty.
              if (editable.length === 0 && workspace.componentKeys.length > 0)
                continue;
              const label = `gen-${String(edit.diagramSelector % 8)}-${String(
                edit.componentSelector % 32,
              )}`;
              // Collisions refuse; both outcomes are valid, invariants must
              // hold either way.
              const created: boolean = await workspace.dispatch({
                type: "create-component",
                label,
              });
              expect(typeof created).toBe("boolean");
              workspace.assertInvariants();
              continue;
            }

            if (edit.kind === "delete") {
              const editable = workspace.editableComponentKeys();
              if (editable.length === 0) continue;
              const key = editable[edit.componentSelector % editable.length];
              if (!key) continue;
              // Deletes that would dangle (E014) refuse; both outcomes are
              // valid, invariants still hold either way.
              const deleted: boolean = await workspace.dispatch({
                type: "delete-component",
                component: key,
              });
              expect(typeof deleted).toBe("boolean");
              workspace.assertInvariants();
              continue;
            }

            const candidates = edit.kind === "visual" ? editableKeys : allKeys;
            if (candidates.length === 0) continue;
            const key = candidates[edit.componentSelector % candidates.length];
            if (!key) {
              throw new Error("generated component key did not resolve");
            }

            if (edit.kind === "move") {
              const visualsBefore = workspace.componentVisuals();
              const selectionBefore = workspace.selectedComponentKey;
              expect(
                await workspace.dispatch({
                  type: "move-node",
                  component: key,
                  x: edit.x,
                  y: edit.y,
                }),
              ).toBe(true);
              workspace.assertInvariants();
              expect(workspace.layoutPosition(key)).toEqual({
                x: edit.x,
                y: edit.y,
              });
              expect(workspace.selectedComponentKey).toBe(selectionBefore);
              expect(workspace.componentVisuals()).toEqual(visualsBefore);
              continue;
            }

            const before = workspace.componentVisuals();
            expect(
              await workspace.dispatch({
                type: "set-node-visuals",
                component: key,
                color: COLORS[edit.colorSelector % COLORS.length],
                border: BORDERS[edit.borderSelector % BORDERS.length],
                font: FONTS[edit.fontSelector % FONTS.length],
              }),
            ).toBe(true);
            workspace.assertInvariants();
            expect(workspace.selectedComponentKey).toBe(key);
            expectUnrelatedVisualsUnchanged(
              before,
              workspace.componentVisuals(),
              key,
            );
          }
        },
      ),
      {
        // 500 runs took 60-67 s on CI runners, at or over the 60 s timeout
        // below, and failed the job at random. 300 keeps the run well under
        // it while still generating many multi-step sequences per run.
        numRuns: 300,
        endOnFailure: true,
      },
    );
  }, 60_000);
});
