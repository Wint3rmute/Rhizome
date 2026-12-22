import init from "rhizome";
import { getInstance, ServerUnreachableError } from "../instance";
import { refreshAccount } from "../account/accountState.svelte";

export const ssr = false;
export const prerender = false;

// The compiler (WASM) and the instance (browser-only, or which server mode)
// are both needed before any page renders: the instance decides where the
// projects live and whether a project takes locks. In database mode the
// account is read too, so the navbar and the lock badge know who you are.
// While the server is unreachable the layout says so instead of any page.
export async function load() {
  const [, serverReachable] = await Promise.all([init(), connect()]);
  return { serverReachable };
}

async function connect(): Promise<boolean> {
  try {
    await getInstance();
  } catch (error) {
    if (error instanceof ServerUnreachableError) return false;
    throw error;
  }
  await refreshAccount();
  return true;
}
