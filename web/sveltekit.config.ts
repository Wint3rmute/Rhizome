// SvelteKit's project configuration, shared by `vite.config.ts` (dev/build)
// and `vitest.config.ts` (unit tests + Storybook stories).
//
// It is a module of its own because Vitest loads `vitest.config.ts` in
// preference to `vite.config.ts`, so a config inlined into either one reaches
// only half the builds: the other would compile components without
// `vitePreprocess()` (breaking every `lang="ts"` component) and without
// `experimental.async`.
import adapter from "@sveltejs/adapter-static";
import type { Config } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

export const sveltekitConfig: Config = {
  preprocess: vitePreprocess(),
  compilerOptions: { experimental: { async: true } },
  // RHIZOME_BUILD_DIR moves the output away from `build/`, the directory
  // rhizome-server embeds: the e2e build (`npm run build:e2e`) is a
  // browser-only build that must never end up in the server binary.
  adapter: adapter({
    pages: process.env.RHIZOME_BUILD_DIR ?? "build",
    assets: process.env.RHIZOME_BUILD_DIR ?? "build",
    fallback: "404.html",
  }),
  paths: {
    // BASE_PATH is set when the app is served under a sub-path (see
    // rhizome-server); a dev server is always mounted at the root.
    base: process.argv.includes("dev") ? "" : process.env.BASE_PATH,
  },
};
