// Gives up on requests a server accepts and never answers. Saves of a project
// go out one after another, so one that hangs would hold up every later edit.
//
// Running out of time is reported like a dropped connection, with a
// `TypeError`: either way it is not known whether the request got through,
// and callers (vfs/serverStore.ts) already recover from that.
import type { FetchLike } from "./netActivity";

/** How long a project request may take, its answer included. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** `inner`, with every request given up after `ms`. */
export function withTimeout(
  inner: FetchLike,
  ms = REQUEST_TIMEOUT_MS,
): FetchLike {
  return async (input, init) => {
    const timeout = AbortSignal.timeout(ms);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeout])
      : timeout;
    try {
      return await inner(input, { ...init, signal });
    } catch (cause) {
      if (timeout.aborted && init?.signal?.aborted !== true)
        throw new TypeError("The server did not answer in time", { cause });
      throw cause;
    }
  };
}
