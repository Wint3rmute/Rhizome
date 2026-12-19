import { describe, expect, it } from "vitest";
import { exploreRedirect } from "./redirect";

const BASE = "/projects/local/drone/modeling";

function from(search: string): URL {
  return new URL(`http://app/projects/local/drone/explore${search}`);
}

describe("exploreRedirect", () => {
  it("opens the linked view in Modeling", () => {
    expect(exploreRedirect(BASE, from("?diagram=quadcopter.hcl"))).toBe(
      `${BASE}/quadcopter.hcl`,
    );
  });

  it("keeps a nested view path", () => {
    expect(
      exploreRedirect(`${BASE}/`, from("?diagram=drone/airframe.hcl")),
    ).toBe(`${BASE}/drone/airframe.hcl`);
  });

  it("lands on Modeling's default view without a diagram", () => {
    expect(exploreRedirect(BASE, from(""))).toBe(BASE);
  });

  it("carries the revision, baseline and thread, and nothing else", () => {
    expect(
      exploreRedirect(
        BASE,
        from("?diagram=mission.hcl&revision=4&thread=7&baseline=v1&x=1"),
      ),
    ).toBe(`${BASE}/mission.hcl?revision=4&baseline=v1&thread=7`);
  });
});
