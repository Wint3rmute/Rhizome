import init from "rhizome";
import * as nodeFs from "node:fs/promises";
import * as nodePath from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { compile_system } from "../../../../../rhizome_wasm_wrapper";
import { buildDeleteConnectionRequest } from "./deleteConnection";

beforeAll(async () => {
  const wasmPath = nodePath.resolve(
    __dirname,
    "../../../../../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  const buffer = await nodeFs.readFile(wasmPath);
  await init({ module_or_path: buffer });
});

function request(hcl: string, label: string) {
  const model = compile_system([
    { filename: "main.hcl", content: hcl },
  ]).model();
  return buildDeleteConnectionRequest(model, label);
}

const LINKED = `
component "a" {
  leaf = true
  port "out" {}
}
component "b" {
  leaf = true
  port "in" {}
}
system "demo" {
  instance "a" { source = "a" }
  instance "b" { source = "b" }
  connection "link" {
    from = "a/out"
    to   = "b/in"
  }
}
`;

describe("deleteConnectionRequest", () => {
  it("is undefined without a model or an unknown connection", () => {
    expect(buildDeleteConnectionRequest(undefined, "link")).toBeUndefined();
    expect(request(LINKED, "nope")).toBeUndefined();
  });

  it("names both endpoints and every unused endpoint port", () => {
    const found = request(LINKED, "link");
    expect(found?.from).toEqual({ component: "a", port: "out" });
    expect(found?.to).toEqual({ component: "b", port: "in" });
    expect(found?.removablePorts).toEqual([
      { definition: "a", port: "out", component: "a" },
      { definition: "b", port: "in", component: "b" },
    ]);
    expect(found?.keptPorts).toEqual([]);
  });

  it("keeps a port another connection still uses, and says which", () => {
    const found = request(
      `
component "a" {
  leaf = true
  port "out" {}
}
component "b" {
  leaf = true
  port "in" {}
  port "spare" {}
}
system "demo" {
  instance "a" { source = "a" }
  instance "b" { source = "b" }
  connection "one" {
    from = "a/out"
    to   = "b/in"
  }
  connection "two" {
    from = "a/out"
    to   = "b/spare"
  }
}
`,
      "one",
    );
    expect(found?.keptPorts).toEqual([
      {
        definition: "a",
        port: "out",
        component: "a",
        usedBy: ["two"],
      },
    ]);
    expect(found?.removablePorts).toEqual([
      { definition: "b", port: "in", component: "b" },
    ]);
  });

  it("does not count copies of the same declaration as other users", () => {
    const found = request(
      `
component "x" {
  leaf = true
  port "out" {}
}
component "y" {
  leaf = true
  port "in" {}
}
component "pair" {
  instance "x" { source = "x" }
  instance "y" { source = "y" }
  connection "link" {
    from = "x/out"
    to   = "y/in"
  }
}
system "demo" {
  instance "p1" { source = "pair" }
  instance "p2" { source = "pair" }
}
`,
      "link",
    );
    expect(found?.keptPorts).toEqual([]);
    expect(found?.removablePorts).toEqual([
      { definition: "x", port: "out", component: "x" },
      { definition: "y", port: "in", component: "y" },
    ]);
  });

  it("attributes a nested endpoint port to its definition", () => {
    const found = request(
      `
component "child" {
  leaf = true
  port "inner" {}
}
component "parent" {
  port "outer" {}
  instance "c" { source = "child" }
}
system "demo" {
  instance "p" { source = "parent" }
  connection "cross" {
    from = "p/c/inner"
    to   = "p/outer"
  }
}
`,
      "cross",
    );
    expect(found?.from).toMatchObject({ component: "c", port: "inner" });
    expect(found?.to).toMatchObject({ component: "p", port: "outer" });
    expect(found?.removablePorts).toEqual([
      { definition: "child", port: "inner", component: "c" },
      { definition: "parent", port: "outer", component: "p" },
    ]);
  });

  it("offers a definition's own port when the definition is an endpoint", () => {
    const found = request(
      `
component "child" {
  leaf = true
  port "inner" {}
}
component "parent" {
  port "outer" { external = true }
  instance "c" { source = "child" }
  connection "delegation" {
    from = "./outer"
    to   = "c/inner"
  }
}
system "demo" {}
`,
      "delegation",
    );
    expect(found).toBeDefined();
    expect(found?.removablePorts).toContainEqual(
      expect.objectContaining({ definition: "parent", port: "outer" }),
    );
  });
});

describe("deleteConnectionRequest with the view's connection", () => {
  const TWO_SYSTEMS = `
component "box" {
  leaf = true
  port "p" {}
  port "q" {}
}
system "alpha" {
  instance "a1" { source = "box" }
  instance "a2" { source = "box" }
  connection "link" {
    from = "a1/p"
    to   = "a2/p"
  }
}
system "beta" {
  instance "b1" { source = "box" }
  instance "b2" { source = "box" }
  connection "link" {
    from = "b1/q"
    to   = "b2/q"
  }
}
`;

  it("describes the addressed connection and carries its scope", () => {
    const model = compile_system([
      { filename: "main.hcl", content: TWO_SYSTEMS },
    ]).model();
    expect(model).toBeDefined();
    if (model === undefined) return;
    const beta = model.connections().find((c) => c.scope_path === "beta");
    expect(beta).toBeDefined();
    if (beta === undefined) return;
    const found = buildDeleteConnectionRequest(model, "link", {
      scopePath: beta.scope_path,
      from: beta.from,
      to: beta.to,
    });
    expect(found?.scopePath).toBe("beta");
    expect(found?.from).toEqual({ component: "b1", port: "q" });
    expect(found?.to).toEqual({ component: "b2", port: "q" });
    // alpha's `link` ends on `p`, beta's on `q`: different declarations, so
    // `q` is removable while `p` is not this connection's port at all.
    expect(found?.removablePorts).toEqual([
      expect.objectContaining({ definition: "box", port: "q" }),
    ]);
  });

  it("without an address, describes the first by name and carries no scope", () => {
    const found = request(TWO_SYSTEMS, "link");
    expect(found?.from).toEqual({ component: "a1", port: "p" });
    expect(found?.scopePath).toBeUndefined();
  });
});
