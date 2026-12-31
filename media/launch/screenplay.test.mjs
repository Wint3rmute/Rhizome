import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { OVERVIEW } from "../remotion/src/launch/script.ts";

test("the opening follows the screenplay in order", () => {
  const script = readFileSync(new URL("./README.md", import.meta.url), "utf8");
  const lines = script
    .split("\n")
    .filter((line) => line.startsWith("> "))
    .map((line) => line.replace(/^> (- )?/, ""));
  const captions = OVERVIEW.flatMap((beat) => [
    beat.text,
    ...(beat.items ?? []),
  ]);
  assert.equal(captions.join(" ").replaceAll("**", ""), lines.join(" "));
});

test("the drone and returning cloud each hold for one second", async () => {
  const { droneProgress, framesOf } =
    await import("../remotion/src/launch/script.ts");
  const beat = OVERVIEW.find((b) => b.show === "derive");
  const progress = Array.from({ length: framesOf(beat.seconds) }, (_, i) =>
    droneProgress(i),
  );
  assert.equal(progress.filter((t) => t === 1).length, framesOf(1));
  assert.equal(
    progress.length - 1 - progress.findLastIndex((t) => t > 0),
    framesOf(1),
  );
});
