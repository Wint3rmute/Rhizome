import { describe, expect, it } from "vitest";
import { TransactionManager } from "./TransactionManager";

describe("TransactionManager", () => {
  it("executes, undoes, and redoes a transaction", async () => {
    const manager = new TransactionManager();
    let value = 0;
    const applied = await manager.execute({
      label: "inc",
      do: () => {
        value += 1;
        return true;
      },
      undo: () => {
        value -= 1;
      },
    });
    expect(applied).toBe(true);
    expect(value).toBe(1);
    expect(manager.canUndo).toBe(true);

    expect(await manager.undo()).toBe(true);
    expect(value).toBe(0);
    expect(manager.canRedo).toBe(true);

    expect(await manager.redo()).toBe(true);
    expect(value).toBe(1);
  });

  it("does not push refused transactions and clears redo on new work", async () => {
    const manager = new TransactionManager();
    let value = 0;
    expect(
      await manager.execute({
        label: "refused",
        do: () => false,
        undo: () => {
          value = 99;
        },
      }),
    ).toBe(false);
    expect(manager.canUndo).toBe(false);
    expect(value).toBe(0);
    expect(await manager.undo()).toBe(false);
    expect(await manager.redo()).toBe(false);

    const inc = (label: string) => ({
      label,
      do: () => {
        value += 1;
        return true;
      },
      undo: () => {
        value -= 1;
      },
    });
    await manager.execute(inc("a"));
    await manager.execute(inc("b"));
    expect(value).toBe(2);
    await manager.undo();
    expect(value).toBe(1);
    await manager.execute(inc("c"));
    expect(value).toBe(2);
    expect(manager.canRedo).toBe(false);
  });

  it("caps history at the limit, keeping the most recent entries", async () => {
    const manager = new TransactionManager(2);
    let value = 0;
    for (const label of ["a", "b", "c"]) {
      await manager.execute({
        label,
        do: () => {
          value += 1;
          return true;
        },
        undo: () => {
          value -= 1;
        },
      });
    }
    expect(manager.undoDepth).toBe(2);
    await manager.undo();
    await manager.undo();
    expect(value).toBe(1);
    expect(await manager.undo()).toBe(false);
  });
});
