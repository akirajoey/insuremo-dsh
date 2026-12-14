import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// The Harness client preset and its CLI must share the same Rolldown instance.
const requireHarness = createRequire(new URL("../../deepseek-harness/package.json", import.meta.url));
const manifestPath = requireHarness.resolve("tsdown/package.json");
const bin = resolve(dirname(manifestPath), requireHarness(manifestPath).bin.tsdown);
process.argv[1] = bin;
await import(pathToFileURL(bin).href);
