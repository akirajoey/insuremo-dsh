# Workbench distribution

This branch provides the prebuilt `@icomposer/workbench` plugin. The matching source is on `compat/dsh-0.3.0-rc.1`.

| Field | Value |
| --- | --- |
| Version | 0.1.4 |
| Source commit | `36b84933a45f5b5604a0c4eeb5518014039b615d` |
| Source branch | `compat/dsh-0.3.0-rc.1` |
| Release tag | `workbench-v0.1.4` |
| Compatibility baseline | dsh 0.3.0-rc.1 and IMO 0.2.37 |

## Changes in this build

- Workbench runs on dsh 0.3.0-rc.1. The package manifest accepts both `>=0.2.1-rc.2 <0.3.0-0` and `^0.3.0-rc.1`, so the plugin stays loadable on the previous baseline.
- The client is built with the pinned Harness client toolchain, and the inject declarations are checked against the shipped client instead of a local assumption.
- The feature surface is the 0.1.3 one: this release moves the compatibility baseline, it does not add or remove workflows.

Automated gates ran against the pinned Harness source (`bb6cdc38`, tag `dsh-v0.3.0-rc.1`) on macOS: `pack:dist`, `pack:git-dist`, `check:git-dist` (zero drift), `test:git-dist` (11/11) and `check` passed. Desktop field runs and Windows were not part of this build.

## Installation

```sh
dsh plugin --profile desktop add "github:akirajoey/insuremo-dsh#plugin-dist-dsh-0.3.0-rc.1-imo-0.2.37"
```

The original `workbench-v0.1.3` tag remains the historical 0.1.3 snapshot. Use an exact commit from this distribution branch to reproduce a specific build.
