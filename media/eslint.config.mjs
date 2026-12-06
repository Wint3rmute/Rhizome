import { config } from "@remotion/eslint-config-flat";

export default [
  ...config,
  {
    // Playwright fixtures name their callback `use`, which the React hooks
    // rule mistakes for React's `use` hook.
    files: ["tutorials/**"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
];
