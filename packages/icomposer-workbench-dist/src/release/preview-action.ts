import { z } from "zod";
import type { ReleasePreviewService } from "./service.ts";

export const target = z.object({ profile: z.string().max(128), revision: z.number().int().nonnegative(), environment: z.string().max(512), gateway: z.string().max(512), tenant: z.string().max(512), credentialScope: z.enum(["workspace", "global"]),
  /** Optional trusted tenant origin; absent for legacy profiles. */
  tenantDomain: z.string().max(512).optional() }).strict();
const workspaceId = z.string();
const planId = z.uuid();
export const previewRequest = [
  z.object({ operation: z.literal("prepare"), workspaceId, revision: z.number().int().nonnegative(), target }).strict(),
  z.object({ operation: z.literal("page"), workspaceId, planId, offset: z.number().int().nonnegative(),
    category: z.enum(["added", "deleted", "unconfirmed"]).optional(), limit: z.number().int().min(1).max(200).optional() }).strict(),
] as const;
type Request = z.infer<(typeof previewRequest)[number]>;
const messages = new Map([
  ["Select a Profile in the Profile Picker.", "profile-none"],
  ["Select a Profile in the Profile Picker for this workspace.", "profile-none"],
  ["The selected Profile is no longer available. Choose it again in the Profile Picker.", "profile-missing"],
  ["The selected Profile is not valid. Sign in again, then reselect it.", "profile-invalid"],
  ["The selected Profile has no environment identifier. Reselect it in the Profile Picker, or repair the CLI profile metadata.", "profile-metadata-incomplete"],
  ["The selected Profile has no tenant code. Reselect it in the Profile Picker, or repair the CLI profile metadata.", "profile-metadata-incomplete"],
  ["The selected Profile has no gateway URL. Reselect it in the Profile Picker, or repair the CLI profile metadata.", "profile-metadata-incomplete"],
  ["The Active Profile list is unavailable. Retry; if it persists, reopen Settings → InsureMO.", "profile-unavailable"],
  ["The Active Profile could not be read. Retry; if it persists, reopen Settings → InsureMO.", "profile-unavailable"],
  ["Select a valid Active Profile target in the Profile Picker.", "profile-required"],
  ["Choose a supported record usage and explicit module and group codes.", "scope-required"],
  ["IMO rejected the Active Profile. Restore access and retry the preview.", "profile-rejected"],
  ["The requested IMO module and group must resolve to exactly one visible scope.", "scope-unresolved"],
  ["IMO did not return a verifiable scoped inventory.", "environment-incomplete"],
  ["Release workspace is unavailable", "workspace-unavailable"],
  ["Release draft changed", "stale-preview"],
  ["Release preview is stale", "stale-preview"],
  ["Select a valid Active Profile in the Profile Picker", "profile-required"],
  ["Specify repository, branch, and release scope", "scope-required"],
  ["Select at least one Release scope, or clear them to compare automatically", "scope-required"],
  ["Repair the legacy Release scope: select complete scopes or clear them", "legacy-scope-needs-repair"],
  ["No selected Release scope could be attributed in this environment", "scope-unattributed"],
  ["ambiguous-module: the selected scope is not in the current environment catalog", "scope-ambiguous"],
  ["ambiguous-group: the selected scope is not in the current environment catalog", "scope-ambiguous"],
  ["Select at most 24 Release scopes", "scope-limit"],
  ["Cannot list Git tree paths", "git-fetch-failed"],
  ["Git tree path listing was truncated", "git-fetch-failed"],
  ["Git tree contains an unsupported path", "git-fetch-failed"],
  ["No api, function, or model paths were found under src/dev in the fetched branch", "auto-scope-empty"],
  ["Environment scopes did not cover the source scopes", "environment-incomplete"],
  ["Git authentication is required. Reconnect the repository and retry.", "git-auth-required"],
  ["Environment inventory is incomplete or its scope is unproven", "environment-incomplete"],
  ["Environment preview is unavailable until the scoped IMO inventory contract is verified", "environment-unavailable"],
  ["Cannot fetch Git branch", "git-fetch-failed"],
  ["Invalid Git branch", "git-branch-invalid"],
  ["Invalid Git source subdirectory", "git-source-invalid"],
  ["Git source subdirectory is missing or invalid", "git-source-invalid"],
]);

export async function previewAction(service: ReleasePreviewService, request: Request, signal: AbortSignal) {
  try {
    signal.throwIfAborted();
    const { workspaceId } = request;
    switch (request.operation) {
      case "prepare": return { ok: true as const, result: await service.prepare(workspaceId, request.revision, signal, request.target) };
      case "page": return { ok: true as const, result: await service.page(workspaceId, request.planId, {
        offset: request.offset, ...(request.category ? { category: request.category } : {}), ...(request.limit ? { limit: request.limit } : {}),
      }) };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Scope-layout failures carry the offending detail, so classify by prefix.
    const code = messages.get(message) ?? (message.startsWith("Source scope is unproven") ? "source-scope-unproven"
      : message.startsWith("Release preview is stale") ? "stale-preview"
      : message.startsWith("Release draft changed") ? "stale-preview"
      : message.startsWith("Choose a supported record usage") ? "scope-required"
      : message.startsWith("No selected Release scope could be loaded") ? "scope-load-failed"
      : /was not reported by the IMO process|is not available to the IMO inventory process/u.test(message) ? "profile-not-visible"
      : /resolved a different Profile|resolves to .* not the selected|has no readable environment/u.test(message) ? "profile-target-mismatch"
      : undefined);
    return { ok: false as const, error: code ? { code, message } : { code: "preview-unavailable", message: "Release preview could not be read. Check the saved configuration and retry." } };
  }
}
