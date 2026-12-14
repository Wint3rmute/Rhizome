// Single entry point for all UI-driven model mutations.
// Execution lives in Rust: the op is sent verbatim to `apply_model_op`
// (`rhizome-core::mutate_to_hcl` via WASM), which parses the primary file,
// applies the op to the raw tree, resolves, and returns canonical HCL plus
// logged actions. Refusals (parse errors, guard failures, resolve errors)
// come back as `{ applied: false, diagnostics }` and leave the file
// untouched — the failure gate is the resolver itself, not a second
// TypeScript model. Reported actions are forwarded to the mutation observers
// so the action log sees exactly what the old store calls emitted.
//
// The UI reads the model back through `modelView.ts`, a flat projection of
// the compiled model — there is no second TypeScript model to keep in sync.

import { type ComponentData, type PortData } from "../modelView";
import type {
  ConnectEnd,
  ConnectionPatch,
  ModelAction,
  ProtocolPatch,
  SystemPatch,
} from "../actionLog";
import { recordModelAction } from "../mutationObserver";
import { apply_model_op, type RenameEffect } from "../rhizome_wasm_wrapper";
import { isLockRefusal } from "../vfs/vfsStore";
import { noteModelChange } from "../vfs/saveHints";

// Minimal filesystem surface the dispatcher needs; `ProjectFs` satisfies it
// structurally.
export interface ModelFileSystem {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
}

// The attributes a definition is created with: `add_component_definition`'s
// `options`, and the flat tail of `create_component` (Rust's
// `DefinitionOptions`). The style values take the inspector's explicit
// defaults (`"default"`, `"solid"`, `"unstyled"`) and write nothing for them.
export interface ComponentDefinitionOptions {
  leaf?: boolean | undefined;
  full_name?: string | undefined;
  tags?: string[] | undefined;
  icon?: string | undefined;
  color?: string | undefined;
  border?: "solid" | "dashed" | "dotted" | undefined;
  font?: string | undefined;
  ports?: PortData[] | undefined;
}

// Declarative model mutations, one per capability the diagram canvas offers. `create_component` / `delete_connection_by_label` are the
// two higher-level ops whose container/scope resolution used to live inline
// in their handlers.
export type ModelMutationOp =
  | { kind: "add_system"; label: string; full_name?: string }
  | {
      kind: "add_component_definition";
      label: string;
      options?: ComponentDefinitionOptions;
    }
  | { kind: "add_instance"; parentPath: string; label: string; source: string }
  | ({
      // Without `sourceLabel`, creates a definition with the given
      // attributes and places an instance of it; with one, places an
      // instance of that definition and ignores the attributes.
      kind: "create_component";
      label: string;
      parentKey?: string;
      sourceLabel?: string;
    } & ComponentDefinitionOptions)
  | {
      kind: "reparent_instance";
      sourcePath: string;
      targetParentPath: string;
    }
  | { kind: "rename_instance"; path: string; newLabel: string }
  | { kind: "rename_component"; path: string; newLabel: string }
  | {
      // Renames a system and rewrites every absolute path (`/system/...`)
      // that names it.
      kind: "rename_system";
      path: string;
      newLabel: string;
    }
  | {
      // Renames a port on the definition `component` names (an instance path
      // redirects) and rewrites every connection endpoint that lands on it.
      kind: "rename_port";
      component: string;
      label: string;
      newLabel: string;
    }
  | { kind: "update_component"; path: string; patch: Partial<ComponentData> }
  | { kind: "update_system"; path: string; patch: SystemPatch }
  | { kind: "delete_component"; path: string }
  | { kind: "delete_instance"; path: string }
  | { kind: "delete_system"; path: string }
  | {
      // A connection together with the ports it ends on (and optionally a
      // stub protocol for them): one gesture, one atomic op.
      kind: "connect_components";
      scopePath: string;
      label: string;
      from: ConnectEnd;
      to: ConnectEnd;
      createProtocol?: string | undefined;
      /** Move an existing typed delegation outer inward: clear the outer
          port and give a new inner port its old type (one atomic step). */
      convertOuterToProxy?: boolean | undefined;
    }
  | { kind: "delete_connection"; scopePath: string; label: string }
  | {
      kind: "delete_connection_by_label";
      label: string;
      /** Declaring scope: names repeat across systems, so this picks the
       * connection. Absent means the first by name (systems, then
       * definitions). */
      scopePath?: string;
      /** Also delete the endpoint ports no other connection uses. */
      removePorts?: boolean;
      /** Only delete these endpoint ports (`definition/port`). Shared ones are kept. */
      ports?: string[];
    }
  | {
      kind: "update_connection";
      scopePath: string;
      label: string;
      patch: ConnectionPatch;
    }
  | {
      // Swaps a connection's `from` and `to` ends (addressed like
      // `update_connection`).
      kind: "reverse_connection";
      scopePath: string;
      label: string;
    }
  | {
      // Renames a connection (addressed like `update_connection`) and
      // rewrites every `realized_by` entry that resolves to it.
      kind: "rename_connection";
      scopePath: string;
      label: string;
      newLabel: string;
    }
  | { kind: "add_protocol"; label: string; options?: ProtocolPatch }
  | { kind: "update_protocol"; path: string; patch: ProtocolPatch }
  | { kind: "delete_protocol"; path: string }
  // Renames a protocol and rewrites every port `protocol` and `encapsulates`
  // entry naming it.
  | { kind: "rename_protocol"; path: string; newLabel: string };

export interface ApplyMutationResult {
  applied: boolean;
  /** Path of the created component (`create_component` only). */
  path?: string;
  /** Why the op was refused (`applied: false` only): the resolver's error messages, for the user. */
  refusal?: string;
  /** The write was refused because someone else holds the project lock (`applied: false` only). */
  locked?: boolean;
  /** What a rename changed outside the model file (`rename_*` only): view
   * bindings, node keys, `port` and `connection` blocks, and the doc file.
   * Callers follow them with `followRenames`. */
  renames?: RenameEffect[];
}

type MutationPlan =
  | {
      ok: true;
      hcl: string;
      path: string | undefined;
      actions: ModelAction[];
      renames: RenameEffect[];
    }
  | { ok: false; refusal: string };

// Runs the op in Rust against the baseline without touching the file. Shared
// by the write path and the dry-run check, so both give the same verdict.
function planModelMutation(
  primaryPath: string,
  baselineContent: string,
  op: ModelMutationOp,
): MutationPlan {
  const fallback = "the change would leave the model invalid";
  let result;
  try {
    // The op JSON matches the Rust `ModelOp` schema field-for-field, so it
    // passes through verbatim — no translation layer to drift.
    result = apply_model_op(primaryPath, baselineContent, op);
  } catch (error) {
    console.warn(`Model mutation (${op.kind}) failed to serialize`, error);
    return { ok: false, refusal: fallback };
  }
  if (!result.applied) {
    const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
    console.warn(
      `Refusing model mutation (${op.kind}): ${
        codes.join(", ") || "guard refusal"
      }`,
    );
    // Errors only: warnings ride along on a refusal but do not cause it.
    const errors = result.diagnostics
      .filter((diagnostic) => diagnostic.code.startsWith("E"))
      .map((diagnostic) => diagnostic.message);
    return { ok: false, refusal: errors.join("; ") || fallback };
  }
  if (result.hcl === undefined) {
    console.warn(`Model mutation (${op.kind}) returned no HCL`);
    return { ok: false, refusal: fallback };
  }
  return {
    ok: true,
    hcl: result.hcl,
    path: result.path,
    actions: result.actions,
    renames: result.renames,
  };
}

/**
 * Dry run: returns why `op` would be refused, or `undefined` when it would
 * apply. Never writes, so a caller can reject an op before asking the user
 * to confirm it.
 */
export function checkModelMutation(
  primaryPath: string,
  baselineContent: string,
  op: ModelMutationOp,
): string | undefined {
  const plan = planModelMutation(primaryPath, baselineContent, op);
  return plan.ok ? undefined : plan.refusal;
}

export async function applyModelMutation(
  fs: ModelFileSystem,
  primaryPath: string,
  baselineContent: string,
  op: ModelMutationOp,
): Promise<ApplyMutationResult> {
  const plan = planModelMutation(primaryPath, baselineContent, op);
  if (!plan.ok) return { applied: false, refusal: plan.refusal };
  // The save this write causes tells the server what it did.
  noteModelChange(plan.actions, plan.renames);
  try {
    await fs.writeFile(primaryPath, plan.hcl);
  } catch (error) {
    if (isLockRefusal(error)) {
      return { applied: false, refusal: "project is locked", locked: true };
    }
    throw error;
  }
  for (const action of plan.actions) recordModelAction(action);
  const result: ApplyMutationResult = { applied: true };
  if (plan.path !== undefined) result.path = plan.path;
  if (plan.renames.length > 0) result.renames = plan.renames;
  return result;
}
