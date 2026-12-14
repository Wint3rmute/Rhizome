import init from "rhizome";
import { getInstance } from "../instance";
import { refreshAccount } from "../account/accountState.svelte";

export const ssr = false;
export const prerender = false;

// The compiler (WASM) and the instance (browser-only, or which server mode)
// are both needed before any page renders: the instance decides where the
// projects live and whether a project takes locks. In database mode the
// account is read too, so the navbar and the lock badge know who you are.
export async function load() {
  await Promise.all([init(), getInstance().then(() => refreshAccount())]);
  return {};
}
