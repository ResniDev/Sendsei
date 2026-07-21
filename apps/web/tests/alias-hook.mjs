/**
 * Teach Node the tsconfig path aliases so tests can import app code directly.
 *
 * Registered via `--import ./tests/alias-hook.mjs` in the `test` script.
 */
import { register } from "node:module";

// `registerHooks` was added after the Node 22.13 runtime pinned in CI.
// The module loader registration API provides the same resolver behavior and
// is available throughout the supported Node 22 range.
register("./alias-loader.mjs", import.meta.url);
