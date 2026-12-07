import type { Target } from "./plan.ts";

/**
 * The sanitized subset of an Active Profile view that the Release target needs.
 * `env` is what the CLI's `auth profile list` reports today; `envId` is only
 * present on builds that emit `env_id`. Both are trusted, sanitized metadata.
 */
export type ProfileMetadata = Readonly<{
  profileName?: string; env?: string; envId?: string; tenantCode?: string; gateway?: string; tenantDomain?: string; valid?: boolean; scope?: string;
}>;

export type TargetIssueCode =
  | "profile-required" | "profile-unavailable" | "profile-none" | "profile-missing"
  | "profile-scope-missing" | "profile-invalid" | "profile-env-missing" | "profile-tenant-missing" | "profile-gateway-missing";

export type TargetIssue = Readonly<{ code: TargetIssueCode; message: string }>;

const fail = (code: TargetIssueCode, message: string): { ok: false; issue: TargetIssue } => ({ ok: false, issue: { code, message } });

/** IMO environment identifiers are lowercase, underscore-delimited slugs. */
export const ENVIRONMENT_ID_PATTERN = /^[a-z0-9][a-z0-9_.-]{2,127}$/iu;

/**
 * Resolve the runtime environment from verified profile metadata. `env_id` wins
 * when the CLI emits it; otherwise the sanitized `env` field is used, because IMO
 * 0.2.39's `auth profile list` reports only `env` (already the full id). Any
 * syntactically valid identifier the Profile reports is accepted: the Release
 * comparison does not maintain an environment allowlist, and the inventory read
 * validates the resulting tuple against the CLI before using it.
 */
/**
 * The tenant origin the API lives on. Trusted profile metadata may carry only a
 * host (the sanitizer returns `parsed.host`), so an origin is constructed and
 * validated here: https, no userinfo, no path, query or fragment. Anything else
 * yields `undefined` and the deletion refuses instead of guessing a base URL.
 */
export function tenantOriginOf(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  let parsed: URL;
  try { parsed = new URL(text.includes("://") ? text : `https://${text}`); } catch { return undefined; }
  if (parsed.protocol !== "https:") return undefined;
  if (parsed.username !== "" || parsed.password !== "") return undefined;
  if (parsed.search !== "" || parsed.hash !== "") return undefined;
  if (parsed.pathname !== "" && parsed.pathname !== "/") return undefined;
  if (!parsed.hostname.includes(".") && parsed.hostname !== "localhost") return undefined;
  return `https://${parsed.host}`;
}

export function environmentIdOf(profile: ProfileMetadata): string | undefined {
  for (const candidate of [profile.envId, profile.env]) {
    if (typeof candidate !== "string") continue;
    const value = candidate.trim();
    if (!ENVIRONMENT_ID_PATTERN.test(value)) continue;
    return value;
  }
  return undefined;
}

/** Build the immutable Release target, or the exact reason it cannot be built. */
export function targetFromProfile(profile: ProfileMetadata | undefined, revision: number): { ok: true; target: Target } | { ok: false; issue: TargetIssue } {
  if (profile === undefined) return fail("profile-missing", "The selected Profile is no longer available. Choose it again in the Profile Picker.");
  if (profile.valid === false) return fail("profile-invalid", "The selected Profile is not valid. Sign in again, then reselect it.");
  const name = profile.profileName?.trim();
  if (!name) return fail("profile-missing", "The selected Profile is no longer available. Choose it again in the Profile Picker.");
  const environment = environmentIdOf(profile);
  if (environment === undefined) {
    return fail("profile-env-missing", "The selected Profile has no environment identifier. Reselect it in the Profile Picker, or repair the CLI profile metadata.");
  }
  const tenant = profile.tenantCode?.trim();
  if (!tenant) return fail("profile-tenant-missing", "The selected Profile has no tenant code. Reselect it in the Profile Picker, or repair the CLI profile metadata.");
  const gateway = profile.gateway?.trim();
  if (!gateway) return fail("profile-gateway-missing", "The selected Profile has no gateway URL. Reselect it in the Profile Picker, or repair the CLI profile metadata.");
  if (profile.scope !== "workspace" && profile.scope !== "global") return fail("profile-scope-missing", "The selected Profile has no verified credential scope. Reselect it in the Profile Picker.");
  const tenantDomain = tenantOriginOf(profile.tenantDomain);
  return { ok: true, target: { profile: name, revision, environment, gateway, tenant, credentialScope: profile.scope,
    ...(tenantDomain ? { tenantDomain } : {}) } };
}

/** The Active Profile view reported that no usable selection exists. */
export function activeProfileIssue(status: "none" | "missing" | "unavailable"): TargetIssue {
  switch (status) {
    case "none": return { code: "profile-none", message: "Select a Profile in the Profile Picker for this workspace." };
    case "missing": return { code: "profile-missing", message: "The selected Profile is no longer available. Choose it again in the Profile Picker." };
    case "unavailable": return { code: "profile-unavailable", message: "The Active Profile list is unavailable. Retry; if it persists, reopen Settings → InsureMO." };
  }
}
