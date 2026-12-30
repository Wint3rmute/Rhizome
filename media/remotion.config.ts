/**
 * Note: When using the Node.JS APIs, the config file
 * doesn't apply. Instead, pass options directly to the APIs.
 *
 * All configuration options: https://remotion.dev/docs/config
 */

import { Config } from "@remotion/cli/config";

// The Remotion project lives in remotion/ on the shared media/package.json,
// so the entry point and the public/ dir are set explicitly (both resolve
// against the Remotion root, which is media/).
Config.setEntryPoint("remotion/src/index.ts");
Config.setPublicDir("remotion/public");
Config.setRspack(true);
Config.setVideoImageFormat("jpeg");
Config.setOverwriteOutput(true);
Config.setDefaultPremountInSeconds(2);
// The launch video scrolls through an example's real source.
Config.overrideBundlerConfig((config) => ({
  ...config,
  module: {
    ...config.module,
    rules: [
      ...(config.module?.rules ?? []),
      { test: /\.hcl$/, type: "asset/source" },
    ],
  },
}));
