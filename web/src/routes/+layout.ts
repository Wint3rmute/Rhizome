import init from "rhizome";
import { getInstance } from "../instance";

export const ssr = false;
export const prerender = false;

// The compiler (WASM) and the instance (browser-only, or which server mode)
// are both needed before any page renders: the instance decides where the
// projects live and whether a project takes locks.
export async function load() {
  await Promise.all([init(), getInstance()]);
  return {};
}
