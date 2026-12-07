# Workbench distribution

This branch provides the prebuilt `@icomposer/workbench` plugin. The matching source is on `main`.

| Field | Value |
| --- | --- |
| Version | 0.1.3 |
| Source commit | `21e04ddb4fbe266d7b1076b8ad4a03fd959eb0ef` |
| Source branch | `main` |
| Original 0.1.3 tag | `workbench-v0.1.3` |
| Compatibility baseline | dsh 0.2.1-rc.2 and IMO 0.2.37 |

## Changes in this build

- The Release pane compares a fetched Git revision with the active iComposer Profile. Sync previews changes to existing APIs and Service Functions before applying the reviewed plan, and reports local files that already match Git.
- The Profile Picker follows the current workspace. New sessions can take an optional title with the first message.
- Available Skills accepts the registry progress lines emitted by `skills-tool` 1.2.2 and continues to validate the catalog. The existing Windows workspace-path fix is included.

Sync execution covers existing APIs and Service Functions. Metadata review identifies missing creation fields. This build requires verified target identities before it can write to the selected environment.

Automated tests used the pinned Harness source. The packaged plugin was exercised on macOS with dsh 0.2.2-rc.5.

## Installation

```sh
dsh plugin --profile desktop add "github:akirajoey/insuremo-dsh#plugin-dist-dsh-0.2.1-rc.2-imo-0.2.37"
```

The original `workbench-v0.1.3` tag remains the historical 0.1.3 snapshot. Use an exact commit from this distribution branch to reproduce a specific build.
