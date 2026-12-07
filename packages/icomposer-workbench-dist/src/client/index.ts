/**
 * Client aggregate entry for the distributable `@icomposer/workbench`
 * plugin: one closure-factory bundle registering the three Workbench UI
 * contributions (settings section, sidebar status badge, jobs conversation
 * node). Each sub-apply keeps its own locale/slot effect scoping — running
 * three applies over one ClientContext is exactly what three separate
 * bundles would do, minus two extra loader entries.
 */
import type { Context } from "@deepseek-ai/cordis";
import { apply as settingsApply, inject as settingsInject } from "../../../ui-insuremo-settings/src/client/index.ts";
import { apply as statusApply, inject as statusInject } from "../../../ui-insuremo-status/src/client/index.ts";
import { apply as jobsApply, inject as jobsInject } from "../../../ui-workbench-jobs/src/client/index.ts";
import { mountReleaseDraftClient } from "./release-draft.ts";
import { mountSyncStatusClient } from "./sync-status.ts";
import { postAction } from "../../../ui-insuremo-status/src/client/actions.ts";

/**
 * Union of the three sub-plugins' client injects, derived from each
 * sub-plugin's own declaration so a new service requirement never drifts:
 * the loader provides every listed service up front and cordis guards any
 * undeclared ctx property access at runtime.
 */
export const inject = [...new Set([...settingsInject, ...statusInject, ...jobsInject])];

/** Register dictionaries + slot contributions for all three UI blocks. */
export function apply(ctx: Context): void {
  settingsApply(ctx);
  statusApply(ctx);
  jobsApply(ctx);
  const controller = mountSyncStatusClient(ctx, async (workspaceId, planId) => {
    const read = await postAction<{ status: import("./release-draft.ts").SyncStatus | null }>(
      "release-draft", { operation: "sync-status", workspaceId, planId });
    return read.ok ? { status: read.result.status as never } : undefined;
  });
  // Exactly one tracker per client: the same instance is consumed by the Release
  // pane and by the conversation surfaces. Mounting twice would register the slot
  // entries twice and abort the rest of this apply.
  mountReleaseDraftClient(ctx, controller);
}
