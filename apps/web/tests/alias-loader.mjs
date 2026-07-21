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
    // App imports such as `@/lib/analysis/http` omit the extension.
    return /\.[a-z]+$/i.test(url) ? url : `${url}.ts`;
  }
  return null;
};

export async function resolve(specifier, context, nextResolve) {
  const mapped = alias(specifier);
  if (mapped) return { url: mapped, shortCircuit: true };

  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    // TypeScript source can omit extensions in relative imports.
    if (error?.code === "ERR_MODULE_NOT_FOUND" && /^\.{1,2}\//.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    throw error;
  }
}
