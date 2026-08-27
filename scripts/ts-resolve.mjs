/**
 * Let plain node run the app's TypeScript for a smoke test.
 *
 * The source imports `./db`, which Next resolves and node does not. This hook
 * retries an extensionless relative specifier as `.ts`, and maps the `@/`
 * alias onto `src/`. Test-harness scaffolding only; nothing ships with it.
 */
import { createRequire, register } from "node:module";
import { pathToFileURL } from "node:url";

/* The data layer reaches for `require` to load its native driver, which is
   fine under Next and undefined in a plain ES module. An unresolved bare
   identifier falls back to the global, so defining it here is enough. */
globalThis.require ??= createRequire(import.meta.url);

const SRC = pathToFileURL(new URL("../src/", import.meta.url).pathname).href;

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) {
    return next(new URL(specifier.slice(2), SRC).href, context);
  }
  try {
    return await next(specifier, context);
  } catch (err) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      return next(`${specifier}.ts`, context);
    }
    throw err;
  }
}

register(import.meta.url, import.meta.url);
