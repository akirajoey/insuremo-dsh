import { z } from "zod";
import type { ReleasePreviewService } from "./service.ts";

const target = z.object({ profile: z.string().max(128), revision: z.number().int().nonnegative(), environment: z.string().max(512), gateway: z.string().max(512), tenant: z.string().max(512) }).strict();
const workspaceId = z.string();
const planId = z.uuid();
export const previewRequest = [
  z.object({ operation: z.literal("prepare"), workspaceId, revision: z.number().int().nonnegative(), target }).strict(),
  z.object({ operation: z.literal("page"), workspaceId, planId, offset: z.number().int().nonnegative() }).strict(),
  z.object({ operation: z.literal("detail"), workspaceId, planId, asset: z.string().max(2048) }).strict(),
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
  ["Native preview requires the verified PTDEV Profile and tenant.", "profile-required"],
  ["Choose a supported record usage and explicit module and group codes.", "scope-required"],
  ["IMO rejected the Active Profile. Restore access and retry the preview.", "profile-rejected"],
  ["The requested IMO module and group must resolve to exactly one visible scope.", "scope-unresolved"],
  ["IMO did not return a verifiable scoped inventory.", "environment-incomplete"],
  ["Release workspace is unavailable", "workspace-unavailable"],
  ["Release draft changed", "stale-preview"],
  ["Release preview is stale", "stale-preview"],
  ["Select a valid Active Profile in the Profile Picker", "profile-required"],
  ["Specify repository, branch, and release scope", "scope-required"],
  ["Source scope is unproven. Supply a complete release inventory at .metadata/release-inventory.json in the pinned branch.", "source-scope-unproven"],
  ["Source scope is unproven. Check the src/dev asset layout in the pinned branch.", "source-scope-unproven"],
  ["No api, function, or model assets were found under src/dev in the pinned branch", "auto-scope-empty"],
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
      case "page": return { ok: true as const, result: await service.page(workspaceId, request.planId, { offset: request.offset }) };
      case "detail": return { ok: true as const, result: await service.detail(workspaceId, request.planId, request.asset) };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code = messages.get(message);
    if (code === "environment-unavailable" || code === "source-scope-unproven") {
      return { ok: false as const, error: { code, message: `${message}. For a partial comparison, see “Compare observed assets from a scoped download” in the package README.` } };
    }
    return { ok: false as const, error: code ? { code, message } : { code: "preview-unavailable", message: "Release preview could not be read. Check the saved configuration and retry." } };
  }
}
