// Resolve the app's module names to the recording stubs, so avatar.js loads in Node.
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const MAP = {
  "gpui-kit": join(here, "gpui-kit.mjs"),
  "gpui-base": join(here, "gpui-base.mjs"),
  herdr: join(here, "herdr.mjs"),
};

export function resolve(specifier, context, next) {
  const path = MAP[specifier];
  return path ? { url: pathToFileURL(path).href, shortCircuit: true } : next(specifier, context);
}
