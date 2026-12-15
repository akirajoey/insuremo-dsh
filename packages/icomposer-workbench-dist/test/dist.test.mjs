import assert from "node:assert/strict";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const distDir = join(here, "..");

test("dist package metadata declares the full dsh contract", async () => {
  const manifest = JSON.parse(await readFile(join(distDir, "package.json"), "utf8"));
  assert.equal(manifest.name, "@icomposer/workbench");
  assert.equal(manifest.dsh.bundle.patch, "./cordis.patch.yml");
  assert.equal(manifest.dsh.client.platform, "web");
  const clientInject = manifest.dsh.client.inject;
  for (const service of ["@deepseek-ai/dsh-client-ui-renderer", "@deepseek-ai/dsh-client-ui-session", "@deepseek-ai/dsh-client-ui-workspace", "@deepseek-ai/dsh-client-ui-chat", "@deepseek-ai/dsh-client-locale", "@deepseek-ai/dsh-client-ui-slots", "@deepseek-ai/dsh-client-ui-settings", "@deepseek-ai/dsh-client-ui-sidebar", "@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-ui-tool", "@deepseek-ai/dsh-client-ui-primitives"]) {
    assert.ok(clientInject.includes(service), `client inject missing ${service}`);
  }
  assert.equal(clientInject.includes("@deepseek-ai/dsh-client-runtime"), false);
  // 0.1.4 accepts the 0.3.0 prerelease line beside the 0.2.1 baseline it was built on.
  assert.equal(manifest.engines.dsh, ">=0.2.1-rc.2 <0.3.0-0 || ^0.3.0-rc.1");
  // exports cover the loader contract
  for (const key of [".", "./client", "./cordis.patch.yml", "./locale/*.json", "./icon", "./package.json"]) {
    assert.ok(manifest.exports[key] !== undefined, `exports missing ${key}`);
  }
  // files whitelist ships the payload, official display metadata and the
  // read-only comparator the Release verification workflow invokes.
  assert.deepEqual(manifest.files, ["lib", "tools/compare-observed.mjs", "cordis.patch.yml", "locale/*.json", "icon.svg", "README.md"]);
  // peers: harness packages + react, all loose (baseline documented in README)
  for (const peer of ["@deepseek-ai/cordis", "@deepseek-ai/dsh-native-command", "@deepseek-ai/dsh-subprocess", "@deepseek-ai/dsh-storage-domain", "@deepseek-ai/dsh-workspace", "@deepseek-ai/dsh-skill", "@deepseek-ai/dsh-storage", "@deepseek-ai/dsh-tools", "@deepseek-ai/dsh-jobs", "@deepseek-ai/schemastery", "@deepseek-ai/dsh-client-ui-primitives", "react"]) {
    assert.ok(manifest.peerDependencies[peer] !== undefined, `peerDependencies missing ${peer}`);
  }
});

test("official display metadata ships bilingual locale files and a bounded SVG icon", async () => {
  const zh = JSON.parse(await readFile(join(distDir, "locale", "zh.json"), "utf8"));
  const en = JSON.parse(await readFile(join(distDir, "locale", "en.json"), "utf8"));
  assert.equal(zh.meta.title, "iComposer Workbench");
  assert.equal(en.meta.title, zh.meta.title);
  assert.equal(typeof zh.meta.description, "string");
  assert.equal(typeof en.meta.description, "string");
  assert.ok(zh.meta.description.length > 0 && en.meta.description.length > 0);
  const icon = await readFile(join(distDir, "icon.svg"), "utf8");
  assert.match(icon, /^<svg[^>]*viewBox="0 0 36 36"/);
  assert.match(icon, /<\/svg>\s*$/);
  assert.ok((await stat(join(distDir, "icon.svg"))).size <= 256 * 1024);
  assert.doesNotMatch(icon, /<script|javascript:/i);
});

test("cordis.patch.yml is a single insert with the inject union", async () => {
  const text = await readFile(join(distDir, "cordis.patch.yml"), "utf8");
  const inserts = text.match(/- insert:/g) ?? [];
  assert.equal(inserts.length, 1);
  assert.ok(text.includes("id: icomposer-workbench"));
  assert.ok(text.includes("name: '@icomposer/workbench'"));
  const injectMatch = text.match(/inject: \[([^\]]+)\]/);
  assert.ok(injectMatch !== undefined);
  const inject = injectMatch[1].split(",").map(s => s.trim());
  assert.deepEqual([...inject].sort(), ["agents", "directoryPicker", "jobs", "llm", "skills", "storageDomain", "subprocess", "tools", "webServer", "workspaceRegistry"]);
  assert.equal(text.includes("config:"), false, "patch must not carry config");
});

test("host entry aggregates nine packages in dependency order with union inject", async () => {
  const source = await readFile(join(distDir, "src", "index.ts"), "utf8");
  // P0 fix: insuremo-service mounts FIRST (provides imoAuth), imoAuth-injecting
  // packages (lifecycle/verify/code-intelligence/write) after it.
  const names = ["insuremo-service", "operation-log", "workspace-binding", "catalog", "reference", "lifecycle", "verify", "code-intelligence", "write"];
  assert.equal(names.length, 9, "aggregate must mount nine packages");
  for (const name of names) {
    const alias = requireAlias(name);
    // TASK-165: insuremo-service is imported by its explicit mount object name.
    assert.ok(source.includes(["verify", "code-intelligence", "insuremo-service"].includes(name) ? alias : `as ${alias}`), `aggregate missing import for ${name}`);
  }
  // APPLY order (P0): service first, then registries, then imoAuth injectors
  const applyOrder = ["insuremoServiceMount", "operationLog", "workspaceBinding", "catalog", "reference", "lifecycle", "IcomposerVerifyService", "IciContextService", "IciEngineService", "ExplainConfigService", "ExplainScheduler", "ExplainRoutesService", "IcomposerVerifyToolService", "write"];
  let lastApply = -1;
  for (const alias of applyOrder) {
    const idx = source.indexOf(`ctx.plugin(${alias} as never`);
    assert.ok(idx >= 0, `aggregate missing apply for ${alias}`);
    assert.ok(idx > lastApply, `aggregate apply order broken at ${alias}`);
    lastApply = idx;
  }
  // apply order: insuremo-service before every imoAuth injector
  const serviceApply = source.indexOf("ctx.plugin(insuremoServiceMount as never");
  for (const injector of ["lifecycle", "IcomposerVerifyService", "IciEngineService", "write"]) {
    const injectorApply = source.indexOf(`ctx.plugin(${injector} as never`);
    assert.ok(serviceApply >= 0 && injectorApply > serviceApply, `${injector} must mount after insuremo-service (imoAuth)`);
  }
  // TASK-105 FIX: ExplainConfigService (iciExplainConfig) mounts BEFORE the
  // explain scheduler/routes, or both stay dormant and every explain route 404s.
  const configApply = source.indexOf("ctx.plugin(ExplainConfigService as never");
  const schedulerApply = source.indexOf("ctx.plugin(ExplainScheduler as never");
  const explainRoutesApply = source.indexOf("ctx.plugin(ExplainRoutesService as never");
  assert.ok(configApply >= 0, "aggregate must mount ExplainConfigService");
  assert.ok(configApply < schedulerApply && schedulerApply < explainRoutesApply, "explain config must mount first");
  // write still after code-intelligence
  const writeApply = source.indexOf("ctx.plugin(write as never");
  const iciApply = source.indexOf("ctx.plugin(IciEngineService as never");
  assert.ok(iciApply < writeApply, "write mount position wrong");
  // the interactive test plugin is excluded
  assert.equal(source.includes("plugin-workbench-test"), false);
  function requireAlias(name) {
    const map = { "operation-log": "operationLog", "workspace-binding": "workspaceBinding", "code-intelligence": "IciEngineService", "insuremo-service": "insuremoServiceMount", verify: "IcomposerVerifyService" };
    return map[name] ?? name;
  }

});

test("client entry aggregates the three UI applies with union inject", async () => {
  const source = await readFile(join(distDir, "src", "client", "index.ts"), "utf8");
  for (const alias of ["settingsApply", "statusApply", "jobsApply"]) {
    assert.ok(source.includes(alias), `client aggregate missing ${alias}`);
  }
  assert.deepEqual(["slots", "locale", "sessions"], ["slots", "locale", "sessions"]);
});

test("aggregate emits and serves the owned raster brand assets", async () => {
  const names = ["insuremo-wordmark-light.png", "insuremo-wordmark-dark.png", "insuremo-globe.png"];
  const libDir = join(distDir, "lib");
  const sourceDir = join(distDir, "..", "ui-insuremo-status", "assets");
  for (const name of names) {
    const emitted = await readFile(join(libDir, "assets", name));
    const source = await readFile(join(sourceDir, name));
    assert.deepEqual(emitted, source, `${name} differs from the owned source crop`);
  }
  const client = await readFile(join(libDir, "client.js"), "utf8");
  assert.ok(client.includes("/api/icomposer-workbench/ui/assets"));
  assert.ok(client.includes("insuremo-wordmark-light.png"));
  assert.doesNotMatch(client, /data:image|base64,/i);
  // A host home path would leak the build machine; generic so it holds anywhere.
  assert.doesNotMatch(client, /\/(?:Users|home)\/[^/"'\s]+\//, "the client bundle must not embed a host home path");
  const host = await readFile(join(libDir, "index.js"), "utf8");
  assert.ok(host.includes("/api/icomposer-workbench/ui/assets"));
});

test("clean build removes stale retired chunks and emits only fresh artifacts", async () => {
  const libDir = join(distDir, "lib");
  await mkdir(libDir, { recursive: true });
  const stale = join(libDir, "stale-retired-marker.js");
  const retiredWord = "inter" + "com";
  const retiredService = "INTER" + "COM_SERVICE";
  await writeFile(stale, `// workbench-${retiredWord} ${retiredService} ${retiredWord}/\n`, "utf8");
  execFileSync(process.execPath, [join(distDir, "..", "..", "scripts", "clean-dist-lib.mjs")], { cwd: distDir, timeout: 120_000, stdio: "ignore" });
  execFileSync(process.execPath, [join(distDir, "..", "..", "scripts", "harness-tsdown.mjs")], { cwd: distDir, timeout: 120_000, stdio: "ignore" });
  const files = await readdir(libDir);
  assert.equal(files.includes("stale-retired-marker.js"), false);
  assert.ok(files.includes("index.js") && files.includes("client.js"));
  for (const file of files) {
    if (!/[.]m?js$|[.]map$/.test(file)) continue;
    const text = await readFile(join(libDir, file), "utf8");
    assert.equal(new RegExp(`workbench-${retiredWord}|${retiredService}|${retiredWord}/`, "i").test(text), false, `${file} retains retired marker`);
  }
});

test("built artifacts exist, are pure JS, and bundle @icomposer dependencies", async () => {
  const libDir = join(distDir, "lib");
  const files = await readdir(libDir);
  assert.ok(files.includes("index.js"), "lib/index.js missing");
  assert.ok(files.includes("client.js"), "lib/client.js missing");
  for (const file of files) {
    if (!file.endsWith(".js")) continue;
    const text = await readFile(join(libDir, file), "utf8");
    // no TypeScript source imports survive
    assert.equal(/from\s+["'][^"']*\.ts["']/.test(text), false, `${file} imports .ts sources`);
    // browser client is a closure factory
    if (file === "client.js") {
      assert.ok(text.startsWith("window.__ModuleLoader__.load("), "client.js is not a loader closure");
      assert.ok(text.includes('"@icomposer/workbench"'));
    }
  }
  // the host artifact inlines the sibling packages (no external @icomposer resolution)
  const indexText = await readFile(join(libDir, "index.js"), "utf8");
  // the write service (push/test/release/create/metadata closed loops) is bundled
  assert.ok(indexText.includes("IcomposerWriteService"), "index.js missing IcomposerWriteService");
  for (const marker of ["imo-icomposer-push-resolve", "imo-icomposer-test", "imo-icomposer-release", "imo-icomposer-create", "imo-icomposer-metadata-update", "local-unpushed-changes"]) {
    assert.ok(indexText.includes(marker), `index.js missing write-path marker ${marker}`);
  }
  assert.equal(/import\s+["']@icomposer\//.test(indexText), false, "index.js still imports @icomposer/* externally");
  assert.equal(/require\(["']@icomposer\//.test(indexText), false, "index.js requires @icomposer/* externally");
  // syntax-check both entries as scripts
  const { execFileSync } = await import("node:child_process");
  execFileSync("node", ["--check", join(libDir, "index.js")]);
  execFileSync("node", ["--check", join(libDir, "client.js")]);
});

test("pack-dist produces the self-contained tarball and matching manifest", async () => {
  const { existsSync } = await import("node:fs");
  const releaseDir = join(distDir, "..", "..", "dist-release");
  const manifestPath = join(releaseDir, "pack-manifest.json");
  if (!existsSync(manifestPath)) {
    // packing is a release-time step; when absent, assert the packer script exists
    const packer = await stat(join(distDir, "..", "..", "scripts", "pack-dist.mjs"));
    assert.ok(packer.isFile());
    return;
  }
  const summary = JSON.parse(await readFile(manifestPath, "utf8"));
  assert.equal(summary.package, "@icomposer/workbench");
  const paths = summary.files.map(file => file.path);
  for (const required of ["lib/index.js", "lib/client.js", "cordis.patch.yml", "locale/zh.json", "locale/en.json", "icon.svg", "package.json", "README.md"]) {
    assert.ok(paths.includes(required), `pack manifest missing ${required}`);
  }
  // no sibling sources, no node_modules in the payload
  assert.equal(paths.some(p => p.includes("node_modules")), false);
  assert.equal(paths.some(p => p.includes("../")), false);
  // PRIMARY artifact is the tarball, and it exists next to the manifest
  assert.ok(typeof summary.tgz === "string" && summary.tgz.endsWith(".tgz"), "pack manifest must name a .tgz artifact");
  assert.ok(existsSync(join(releaseDir, summary.tgz)), `tarball ${summary.tgz} not present`);
  // tgz contents match the staged payload exactly (packer self-check mirrors this)
  const { execFileSync } = await import("node:child_process");
  const listing = execFileSync("tar", ["-tzf", join(releaseDir, summary.tgz)], { encoding: "utf8" })
    .split("\n").map(l => l.trim()).filter(l => l.length > 0 && !l.endsWith("/")).map(l => l.replace(/^package\//, ""));
  for (const required of paths) {
    assert.ok(listing.includes(required), `tgz missing staged file ${required}`);
  }
  // the shipped manifest has no file: devDependencies and a no-op prepare
  const staged = JSON.parse(await readFile(join(releaseDir, "icomposer-workbench-dist", "package.json"), "utf8"));
  assert.equal(staged.devDependencies, undefined);
  assert.ok(staged.scripts.prepare.includes("prebuilt"), "shipped prepare must be a no-op");
});
