import { describe, expect, it } from "vitest";
import { parseBackend } from "./backend";

describe("parseBackend", () => {
  it("knows the two kinds of build and nothing else", () => {
    expect(parseBackend("server")).toBe("server");
    expect(parseBackend("none")).toBe("none");
    expect(parseBackend(undefined)).toBeNull();
    expect(parseBackend("")).toBeNull();
    expect(parseBackend("Server")).toBeNull();
  });
});
