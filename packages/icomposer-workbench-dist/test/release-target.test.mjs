import assert from "node:assert/strict";
import test from "node:test";
import { activeProfileIssue, environmentIdOf, targetFromProfile } from "../src/release/target.ts";
import { ReleasePreviewService } from "../src/release/service.ts";

// The exact shape IMO 0.2.39 returns for `auth profile list --format json` on this host:
// a full environment id in `env`, no `env_id`, plus tenant, gateway and valid.
const cliRow = { profileName: "ptdev:gbsbaselineptdev", env: "imo_kic_insuremo_ptdev",
  scope: "global", tenantCode: "gbsbaselineptdev", gateway: "https://ptdev-gw.example", valid: true };

test("a CLI profile with env but no env_id resolves the exact Release target", () => {
  assert.equal(environmentIdOf(cliRow), "imo_kic_insuremo_ptdev");
  const resolved = targetFromProfile(cliRow, 3);
  assert.equal(resolved.ok, true);
  assert.deepEqual(resolved.target, { profile: "ptdev:gbsbaselineptdev", revision: 3,
    environment: "imo_kic_insuremo_ptdev", tenant: "gbsbaselineptdev", gateway: "https://ptdev-gw.example", credentialScope: "global" });
});

test("env_id wins when the CLI emits both, and an explicit portal environment is accepted as reported", () => {
  assert.equal(environmentIdOf({ ...cliRow, envId: "aws_sg_insuremo_ptdev" }), "aws_sg_insuremo_ptdev");
  assert.equal(environmentIdOf({ ...cliRow, env: "portal" }), "portal", "no artificial environment limit");
  const portal = targetFromProfile({ ...cliRow, env: "portal" }, 1);
  assert.equal(portal.ok, true);
  assert.equal(portal.target.environment, "portal", "the trusted metadata is passed through as reported");
});

test("each broken metadata field fails closed with its own actionable reason", () => {
  const invalid = targetFromProfile({ ...cliRow, valid: false }, 1);
  assert.equal(invalid.issue.code, "profile-invalid");
  const tenant = targetFromProfile({ ...cliRow, tenantCode: undefined }, 1);
  assert.equal(tenant.issue.code, "profile-tenant-missing");
  const gateway = targetFromProfile({ ...cliRow, gateway: undefined }, 1);
  assert.equal(gateway.issue.code, "profile-gateway-missing");
  const env = targetFromProfile({ ...cliRow, env: undefined }, 1);
  assert.equal(env.issue.code, "profile-env-missing");
  const unnamed = targetFromProfile({ ...cliRow, profileName: undefined }, 1);
  assert.equal(unnamed.issue.code, "profile-missing");
  for (const issue of [invalid, tenant, gateway, env, unnamed]) assert.match(issue.issue.message, /\S/);
});

test("Active Profile states map to distinct messages", () => {
  assert.equal(activeProfileIssue("none").code, "profile-none");
  assert.match(activeProfileIssue("none").message, /Select a Profile/);
  assert.equal(activeProfileIssue("missing").code, "profile-missing");
  assert.match(activeProfileIssue("missing").message, /no longer available/);
  assert.equal(activeProfileIssue("unavailable").code, "profile-unavailable");
});

test("Release context reports the specific target issue and prepare fails with it", async () => {
  const issue = { code: "profile-tenant-missing", message: "The selected Profile has no tenant code. Reselect it in the Profile Picker, or repair the CLI profile metadata." };
  let stored;
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "D:/ws", detectedIcomposer: true }),
    target: async () => null,
    targetIssue: async () => issue,
    drafts: { get: async () => stored, put: async (_key, draft) => { stored = draft; } },
    source: async () => { throw new Error("must not read source"); },
    baseline: async () => { throw new Error("must not read baseline"); },
    auto: { source: async () => { throw new Error("must not read source"); }, baseline: async () => { throw new Error("must not read baseline"); } },
  });
  await service.saveDraft("w", 0, { repository: "https://git.example/project.git", branch: "p2", subdirectory: "", scope: { recordUsage: "", module: "", group: "" } });
  const context = await service.context("w");
  assert.equal(context.target, null);
  assert.deepEqual(context.targetIssue, issue);
  await assert.rejects(service.prepare("w", 1), new RegExp(issue.message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
