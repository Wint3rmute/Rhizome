// Centralized undo/redo for UI-driven mutations.
//
// Today `Ctrl+Z` only reverts the layout-only snapshot in
// `routes/projects/[namespace]/[project]/modeling/history.ts`; model writes
// through `applyModelMutation` have no `undo()` — so add/remove leaves
// `main.hcl` behind. This manager consolidates both domains: each action
// encapsulates bidirectional execution (`do()` / `undo()`), covering the
// primary HCL write *and* the corresponding `views/<label>.hcl` layout write.
//
// There is no second TypeScript model on the write path — transactions go
// through the single entry point `applyModelMutation` (Rust-owned
// `apply_model_op` via WASM) plus a layout mutator, never a second
// dispatcher.
//
// Snapshot-pair is preferred over hand-written inverses: undoing a create
// must remove exactly what the dispatcher created (container fallback,
// definition+instance creation, instance-under-instance redirection, LCA
// scope resolution), which snapshots get for free.

import { StaleFilesError } from "../vfs/operations";
import { withSaveLabel } from "../vfs/saveHints";

/** What this tab last wrote to each file. */
export type WrittenFiles = ReadonlyMap<string, string | null>;

export interface Transaction {
  label: string;
  /** Runs the action. Return `false` to refuse (nothing is pushed). A redo
   * gets `written`, and rejects like `undo` does. */
  do(written?: WrittenFiles): Promise<boolean> | boolean;
  /** Restores the pre-`do()` state. Only called after a `true` `do()`.
   * Rejects with `StaleFilesError`, having changed nothing, when that would
   * write over a change made elsewhere. */
  undo(written?: WrittenFiles): Promise<void> | void;
  /** What the entry did, for the page that undoes or redoes it to show (e.g.
   * which entity a rename moved). Never required to undo or redo. */
  info?: unknown;
}

export class TransactionManager {
  private undoStack: Transaction[] = [];
  private redoStack: Transaction[] = [];
  private readonly limit: number;
  private readonly seqs = new WeakMap<Transaction, number>();
  private seqCounter = 0;
  private readonly onStale: () => void;
  private readonly settled: () => Promise<void>;
  private cleared = 0;
  private readonly written = new Map<string, string | null>();
  // Steps run one at a time: each checks the files the one before it wrote.
  private steps: Promise<unknown> = Promise.resolve();

  /** `onStale` runs when a step is dropped because the project changed
   * elsewhere (see `Transaction.undo`); `settled` waits for the writes under
   * way, so a step checks the files as they leave them. */
  constructor(
    limit = 100,
    hooks: { onStale?: () => void; settled?: () => Promise<void> } = {},
  ) {
    this.limit = limit;
    this.onStale = hooks.onStale ?? (() => undefined);
    this.settled = hooks.settled ?? (() => Promise.resolve());
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get redoDepth(): number {
    return this.redoStack.length;
  }

  /** A fresh ordering number. Entries get one when executed; a page that
   * keeps its own stack beside this one (layout-only ticks) takes numbers
   * from here too, so both stacks can be undone in true last-first order. */
  nextSeq(): number {
    return ++this.seqCounter;
  }

  /** The ordering number of the entry `undo` would step back, if any. */
  get undoSeq(): number | undefined {
    const tx = this.undoStack[this.undoStack.length - 1];
    return tx === undefined ? undefined : this.seqs.get(tx);
  }

  /** The ordering number of the entry `redo` would run again, if any. */
  get redoSeq(): number | undefined {
    const tx = this.redoStack[this.redoStack.length - 1];
    return tx === undefined ? undefined : this.seqs.get(tx);
  }

  /** The entry `undo` would step back, without stepping. */
  peekUndo(): Transaction | undefined {
    return this.undoStack[this.undoStack.length - 1];
  }

  /** The entry `redo` would run again, without running it. */
  peekRedo(): Transaction | undefined {
    return this.redoStack[this.redoStack.length - 1];
  }

  /** Executes `tx`, pushing it for undo on success. Clears redo. */
  async execute(tx: Transaction): Promise<boolean> {
    const applied = await withSaveLabel(tx.label, () => tx.do());
    if (!applied) return false;
    this.seqs.set(tx, this.nextSeq());
    this.undoStack.push(tx);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    return true;
  }

  /**
   * Notes that this tab replaces the text `before` of `path` with `after`.
   * When `before` is not what this tab last wrote there, someone else changed
   * the file in between, and the entries recorded until now would undo that
   * change too: they are forgotten. An unknown `before` (`undefined`) tells
   * nothing.
   */
  noteWrite(
    path: string,
    before: string | null | undefined,
    after: string | null,
  ): void {
    if (
      before !== undefined &&
      this.written.has(path) &&
      this.written.get(path) !== before
    ) {
      this.clear();
    }
    this.written.set(path, after);
  }

  private step(run: () => Promise<boolean>): Promise<boolean> {
    const result = this.steps.then(run);
    this.steps = result.catch(() => undefined);
    return result;
  }

  /**
   * Runs `step` of `tx`, taken off `stack`. Returns `false` when it did not
   * apply. An entry that failed goes back, to be tried again, unless the
   * project turned out to have changed elsewhere: then every entry goes.
   */
  private async attempt(
    tx: Transaction,
    stack: Transaction[],
    name: string,
    step: (written: WrittenFiles) => Promise<boolean> | boolean,
  ): Promise<boolean> {
    const { cleared } = this;
    const putBack = (): void => {
      if (this.cleared === cleared) stack.push(tx);
    };
    try {
      // A copy: the step's own writes are noted before they are checked.
      const written = new Map(this.written);
      const applied = await withSaveLabel(`${name} ${tx.label}`, () =>
        step(written),
      );
      if (!applied) putBack();
      return applied;
    } catch (error) {
      if (!(error instanceof StaleFilesError)) {
        putBack();
        throw error;
      }
      this.clear();
      this.onStale();
      return false;
    }
  }

  /** Steps one entry back. Returns `false` when there is nothing to undo, or
   * when undoing would write over a change made elsewhere. */
  undo(): Promise<boolean> {
    return this.step(() => this.undoNow());
  }

  /** Steps one entry forward. Returns `false` when there is nothing to redo,
   * or when redoing would write over a change made elsewhere. */
  redo(): Promise<boolean> {
    return this.step(() => this.redoNow());
  }

  private async undoNow(): Promise<boolean> {
    await this.settled();
    const tx = this.undoStack.pop();
    if (!tx) return false;
    const undone = await this.attempt(
      tx,
      this.undoStack,
      "Undo",
      async (written) => {
        await tx.undo(written);
        return true;
      },
    );
    if (!undone) return false;
    this.redoStack.push(tx);
    while (this.redoStack.length > this.limit) this.redoStack.shift();
    return true;
  }

  private async redoNow(): Promise<boolean> {
    await this.settled();
    const tx = this.redoStack.pop();
    if (!tx) return false;
    const redone = await this.attempt(tx, this.redoStack, "Redo", (written) =>
      tx.do(written),
    );
    if (!redone) return false;
    this.undoStack.push(tx);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    return true;
  }

  clear(): void {
    this.cleared += 1;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.written.clear();
  }
}

/**
 * Builds a snapshot-pair transaction over opaque state.
 *
 * Captures `before` lazily on `do()` (so the transaction can be constructed
 * before the mutation runs), runs `apply()`, captures `after`, and restores
 * via `restore()`. `apply()` returning `false` refuses the transaction —
 * nothing is pushed and `restore()` is never called.
 */
export function snapshotTransaction<T>(options: {
  label: string;
  snapshot: () => Promise<T> | T;
  apply: () => Promise<boolean> | boolean;
  restore: (snapshot: T) => Promise<void> | void;
  isEqual?: (a: T, b: T) => boolean;
}): Transaction {
  let before: T | undefined;
  let after: T | undefined;
  return {
    label: options.label,
    async do(): Promise<boolean> {
      // Redo re-runs `apply()` against the restored `before` state; the
      // first run captures `before`, later runs re-capture an equal one.
      before = await options.snapshot();
      const applied = await options.apply();
      if (!applied) {
        before = undefined;
        return false;
      }
      after = await options.snapshot();
      if (
        before !== undefined &&
        after !== undefined &&
        options.isEqual?.(before, after) === true
      ) {
        // No-op: don't pollute history with an undo point that changes
        // nothing (e.g. a redundant alignment write).
        before = undefined;
        after = undefined;
        return false;
      }
      return true;
    },
    async undo(): Promise<void> {
      if (before === undefined) return;
      await options.restore(before);
      // Keep `after` for redo: redo re-runs `apply()` rather than
      // restoring `after`, so layout writes stay canonical.
    },
  };
}
