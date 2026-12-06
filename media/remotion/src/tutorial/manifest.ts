// The capture-bundle contract written by media/tutorials/director.ts. Keep the
// two in step; bump `version` on any incompatible change.

export type Box = { x: number; y: number; width: number; height: number };

export type StepKind = "click" | "type" | "show";

export type ManifestStep = {
  kind: StepKind;
  say: string;
  text?: string;
  pre: string;
  post: string;
  preBox: Box | null;
  postBox: Box | null;
  /** Session-video timestamps (ms from its first frame). */
  actionStartMs: number;
  settledMs: number;
};

export type Manifest = {
  version: 1;
  slug: string;
  title: string;
  viewport: { width: number; height: number };
  video: string;
  steps: ManifestStep[];
};
