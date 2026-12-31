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
