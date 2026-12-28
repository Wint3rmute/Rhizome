import { defineConfig, loadEnv, type Plugin } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { sentrySvelteKit } from "@sentry/sveltekit/vite";
import { enhancedImages } from "@sveltejs/enhanced-img";
import tailwindcss from "@tailwindcss/vite";
import { sveltekitConfig } from "./sveltekit.config.ts";

// Sentry's Vite plugin does two things: it uploads the build's source maps so
// stack traces in Sentry point at real source, and it stamps the release
// (SENTRY_RELEASE, or the git sha) into the bundle as `window.SENTRY_RELEASE`.
//
// Both need an auth token, which never lives in the repo. Without one the
// plugin skips the upload — but it would still switch on `build.sourcemap:
// "hidden"`, emitting `build/**/*.map` that nothing then deletes, because it
// resolves the delete glob from the SvelteKit adapter's output dir and
// adapter-static is not one it knows (it assumes `.svelte-kit/output`). Those
// maps would ship inside `web/build`, which `rhizome-server`'s build.rs embeds
// into the release binary. So the whole source-map half stays off unless a
// token is actually configured: a tokenless build emits no `.map` files at
// all, exactly as it did before Sentry. (The SDK itself is still bundled —
// that is the point of the setup — and stays dormant at runtime without a
// DSN; see src/hooks.client.ts.)
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const authToken = env.SENTRY_AUTH_TOKEN;

  const sentry =
    authToken === undefined
      ? { autoUploadSourceMaps: false }
      : {
          authToken,
          org: env.SENTRY_ORG,
          project: env.SENTRY_PROJECT,
          // adapter-static writes to `build/`, and the plugin's automatic cleanup
          // glob points at `.svelte-kit/output/`, so the uploaded maps have to be
          // deleted explicitly — otherwise the static output (and the binary that
          // embeds it) ships the sources Sentry just received.
          sourcemaps: { filesToDeleteAfterUpload: ["./build/**/*.map"] },
          // Set explicitly rather than left to detection from package.json:
          // adapter-static is not an adapter the plugin recognises.
          adapter: "other",
        };

  // No default for something that gets shipped: a server's build taken for a
  // browser-only one would quietly keep projects in the browser. A plugin, as
  // `svelte-kit sync` reads this config too without building anything.
  const requireBackend: Plugin = {
    name: "rhizome:require-backend",
    apply: "build",
    buildStart() {
      const backend = env.VITE_RHIZOME_BACKEND;
      if (backend !== "server" && backend !== "none")
        this.error(
          'Set VITE_RHIZOME_BACKEND to "server" (served by a rhizome server) or "none" (browser-only), see src/backend.ts',
        );
    },
  };

  // The page and the script worker load the same WebAssembly module, but Vite
  // bundles workers on their own, and SvelteKit names the files of the two
  // bundles differently: the module would be in the build, and be downloaded,
  // twice. With one naming scheme both emit the very same file. After
  // `sveltekit()`, which would overwrite the setting anywhere else.
  const shareWorkerAssets: Plugin = {
    name: "rhizome:share-worker-assets",
    apply: "build",
    config(config) {
      const output = config.build?.rolldownOptions?.output;
      if (output === undefined || Array.isArray(output))
        this.error("SvelteKit no longer names the build's assets");
      const { assetFileNames } = output;
      return { worker: { rolldownOptions: { output: { assetFileNames } } } };
    },
  };

  return {
    plugins: [
      requireBackend,
      // Before `sveltekit()`, as the Sentry docs require.
      sentrySvelteKit(sentry),
      tailwindcss(),
      // Before `sveltekit()`: rewrites `<enhanced:img>` and `?enhanced` imports.
      enhancedImages(),
      sveltekit(sveltekitConfig),
      shareWorkerAssets,
    ],
    server: {
      host: env.RHIZOME_DEV_API ? "127.0.0.1" : undefined,
      proxy: env.RHIZOME_DEV_API
        ? {
            // `ws`: the live updates socket (`/api/live`) goes through too.
            // The Host stays the dev server's, which the socket's Origin
            // check compares the page's Origin with.
            "^/(api|healthz|mcp)(/|[?]|$)": {
              target: env.RHIZOME_DEV_API,
              ws: true,
            },
            "/llms.txt": env.RHIZOME_DEV_API,
            "/.well-known/ard.json": env.RHIZOME_DEV_API,
          }
        : undefined,
      fs: {
        allow: [".", "../crates/rhizome-wasm/pkg"],
      },
    },
  };
});
