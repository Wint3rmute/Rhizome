// A browser setting a story needs, kept in this story's frame only. Story
// files run side by side in frames of one origin, which share localStorage:
// a setting written there by one story changes the page under another.
import { spyOn } from "storybook/test";

/** Makes `key` read `value` here, and keeps writes to it here; the returned
 * function puts the real storage back. */
export function storedOnlyHere(key: string, value: string): () => void {
  const { getItem, setItem } = Object.getOwnPropertyDescriptors(
    Storage.prototype,
  );
  let current = value;
  const get = spyOn(Storage.prototype, "getItem").mockImplementation(function (
    this: Storage,
    name: string,
  ) {
    return name === key
      ? current
      : (Reflect.apply(getItem.value as () => unknown, this, [name]) as
          string | null);
  });
  const set = spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    name: string,
    next: string,
  ) {
    if (name === key) current = next;
    else Reflect.apply(setItem.value as () => unknown, this, [name, next]);
  });
  return () => {
    get.mockRestore();
    set.mockRestore();
  };
}
