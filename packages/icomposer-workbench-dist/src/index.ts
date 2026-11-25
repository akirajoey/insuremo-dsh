/**
 * Host aggregate entry for the distributable `@icomposer/workbench` plugin.
 *
 * The entry is a Service (not a bare function-apply): loader-mounted function
 * plugins run their `apply` in a transient fiber whose effects are disposed
 * once the call resolves — route registrations and child-plugin mounts made
 * there vanish ~30ms later (observed as overview 404 with a clean boot). A
 * Service keeps a persistent fiber: everything mounted in `[Service.init]`
 * lives for the plugin's lifetime.
 *
 * Mount order (P0 fix): insuremo-service FIRST — it provides `imoAuth`
 * (plus imoCli/imoSkills/imoOverview and the write-bridge routes) and only
 * depends on Harness services already in the inject union. The packages that
 * inject `imoAuth` (lifecycle/verify/code-intelligence/write) mount after it,
 * so their sequential awaits resolve instead of deadlocking.
 * operationLog/workspaceBinding/catalog follow (write needs operationLog,
 * code-intelligence needs the catalog), then the remaining readers. The
 * interactive test plugin is intentionally excluded.
 */
import { Service } from "@deepseek-ai/cordis";
import type { Context } from "@deepseek-ai/cordis";
import * as operationLog from "../../workbench-operation-log/src/index.ts";
import * as workspaceBinding from "../../workspace-binding/src/index.ts";
import * as catalog from "../../icomposer-catalog/src/index.ts";
import * as reference from "../../icomposer-reference/src/index.ts";
import * as lifecycle from "../../icomposer-lifecycle/src/index.ts";
import { IcomposerVerifyService } from "../../icomposer-verify/src/service.ts";
import { IcomposerVerifyToolService } from "../../icomposer-verify/src/tool-service.ts";
import { IciContextService } from "../../icomposer-verify/src/ici-context-service.ts";
import { IciEngineService } from "../../icomposer-code-intelligence/src/service.ts";
import { ExplainConfigService } from "../../icomposer-code-intelligence/src/explain-config.ts";
import { ExplainScheduler } from "../../icomposer-code-intelligence/src/explain-scheduler.ts";
import { ExplainRoutesService } from "../../icomposer-code-intelligence/src/explain-routes.ts";
import * as write from "../../icomposer-write/src/index.ts";
import { insuremoServiceMount } from "../../insuremo-service/src/index.ts";
import { unknownConfigKeys, workbenchConfigSchema } from "./config.ts";
import { ReleaseDraftHost } from "./release/host.ts";
import { BRAND_ASSET_ROUTE, serveBrandAsset } from "../../ui-insuremo-status/src/brand-assets-server.ts";

/** Loader-facing plugin name (the distributable package identity). */
export const name = "@icomposer/workbench";

/**
 * Root services the aggregate needs from the loader patch. Single source for
 * both `WorkbenchDistService.static inject` and the dist patch entry; the test
 * suite asserts the YAML list equals this constant. `systemPrompt` stays a
 * child-level dependency (`IcomposerVerifyToolService`), not a root hard one.
 */
export const WORKBENCH_ROOT_INJECT = [
  "subprocess",
  "storageDomain",
  "workspaceRegistry",
  "skills",
  "webServer",
  "tools",
  "jobs",
  "llm",
  "agents",
  "directoryPicker",
] as const;

/** Per-package config overrides keyed by package id (all optional). */
export interface WorkbenchDistConfig {
  readonly lifecycle?: unknown;
  readonly verify?: unknown;
  readonly write?: unknown;
  readonly insuremoService?: unknown;
}

/**
 * Aggregate mount service: the service shell first (imoAuth + faces + routes),
 * then registries, then the imoAuth-injecting readers/writers.
 */
export class WorkbenchDistService extends Service {
  static inject = WORKBENCH_ROOT_INJECT;

  /**
   * Loader-facing nested config. Validation happens before `[Service.init]`,
   * so a rejected value leaves no service or route partially mounted.
   */
  static Config = workbenchConfigSchema;

  constructor(ctx: Context, config: WorkbenchDistConfig = {}) {
    super(ctx, "@icomposer/workbench");
    this.#config = config;
    // D4 compatibility: unknown keys stay merged by the non-strict resolver.
    // Warn with key names only (never values), bounded and redacted.
    const unknown = unknownConfigKeys(config);
    if (unknown.length > 0) {
      const logger = (ctx as unknown as { logger?: { warn(format: string, ...args: unknown[]): void } }).logger;
      logger?.warn("workbench config keeps unknown keys (ignored by the Workbench): %s", unknown.join(", "));
    }
  }

  readonly #config: WorkbenchDistConfig;

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx;
    const assetRoot = new URL("./assets/", import.meta.url);
    ctx.effect(
      () => ctx.webServer.register({
        kind: "prefix",
        path: BRAND_ASSET_ROUTE,
        handler: (req, res) => serveBrandAsset(req, res, assetRoot),
      }),
      "@icomposer/workbench: emitted brand assets",
    );
    await ctx.plugin(insuremoServiceMount as never, this.#config.insuremoService);
    await ctx.plugin(operationLog as never);
    await ctx.plugin(workspaceBinding as never);
    await ctx.plugin(ReleaseDraftHost as never);
    await ctx.plugin(catalog as never);
    await ctx.plugin(reference as never);
    await ctx.plugin(lifecycle as never, this.#config.lifecycle);
    await ctx.plugin(IcomposerVerifyService as never, this.#config.verify);
    await ctx.plugin(IciContextService as never);
    await ctx.plugin(IciEngineService as never);
    // TASK-105 FIX: the explain services inject `iciExplainConfig`; the configuration
    // service must mount BEFORE ExplainScheduler (and therefore before the routes),
    // or both stay dormant and every /api/.../ici/explain/* route 404s.
    await ctx.plugin(ExplainConfigService as never);
    await ctx.plugin(ExplainScheduler as never);
    await ctx.plugin(ExplainRoutesService as never);
    await ctx.plugin(IcomposerVerifyToolService as never);
    await ctx.plugin(write as never, this.#config.write);
  }
}

export default WorkbenchDistService;
