// Types for the pure-JS brand generator in molecule.mjs, consumed by the
// Remotion intro composition (see remotion/src/intro/).

export interface MoleculeNode {
  x: number;
  y: number;
  r: number;
  kind?: string;
}

export interface MoleculeEdge {
  a: number;
  b: number;
  w: number;
}

export interface MoleculeGraph {
  nodes: MoleculeNode[];
  edges: MoleculeEdge[];
}

export interface MoleculeBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type MoleculeCfg = Record<string, number>;

export interface RenderMoleculeOpts {
  seed?: number;
  preset?: string | null;
  fill?: string;
  [key: string]: number | string | null | undefined;
}

export interface RenderMoleculeResult {
  svg: string;
  bounds: MoleculeBounds;
  graph: MoleculeGraph;
  cfg: MoleculeCfg;
  d: string;
  guides: unknown[];
}

export function renderMolecule(opts?: RenderMoleculeOpts): RenderMoleculeResult;

export function mulberry32(seed: number): () => number;
