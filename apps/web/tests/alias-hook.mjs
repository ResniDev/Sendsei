/**
 * Teach Node the tsconfig path aliases so tests can import app code directly.
 *
 * `@/…` and `@sendsei/…` are compile-time aliases resolved by Next's bundler
 * (tsconfig `paths`), and there are no matching entries in node_modules. Node
 * therefore cannot import a route handler or the contracts package on its own.
 * This hook maps the same three aliases, and fills in the extension for the
 * extensionless relative imports inside the contracts package.
 *
 * Registered via `--import ./tests/alias-hook.mjs` in the `test` script.
 */
import { registerHooks } from "node:module";

const WEB_ROOT = new URL("../", import.meta.url);
const REPO_ROOT = new URL("../../../", import.meta.url);

const alias = (specifier) => {
  if (specifier === "@sendsei/contracts") {
    return new URL("packages/contracts/src/index.ts", REPO_ROOT).href;
  }
  if (specifier.startsWith("@sendsei/fixtures/")) {
    const rest = specifier.slice("@sendsei/".length);
    return new URL(`packages/${rest}`, REPO_ROOT).href;
  }
  if (specifier.startsWith("@/")) {
    const url = new URL(specifier.slice(2), WEB_ROOT).href;
    // `@/lib/analysis/http` — app imports omit the extension.
    return /\.[a-z]+$/i.test(url) ? url : `${url}.ts`;
  }
  return null;
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const mapped = alias(specifier);
    if (mapped) return { url: mapped, format: undefined, shortCircuit: true };

    try {
      return nextResolve(specifier, context);
    } catch (error) {
      // `export * from "./analysis"` — TypeScript source omits the extension.
      if (error?.code === "ERR_MODULE_NOT_FOUND" && /^\.{1,2}\//.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw error;
    }
  },
});
