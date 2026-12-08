# qms-workflows

The reusable workflow that ABI-Web-Apps product repositories call to hand a CI run to the
organisation's quality management system.

It is public because GitHub lets a public repository (such as `copper3d`) call only a public
repository's reusable workflow. It holds no secret and writes nothing outside the calling run:
it uploads a CycloneDX SBOM per project path and a marker artifact. The collector in the
private `ABI-Web-Apps/qms-evidence` repository later reads the run and records it. A run is
recorded only for repositories listed in `products.yml` in `ABI-Web-Apps/qms`.

## Use

Call it as the last job of the CI workflow, after the test gates:

```yaml
on:
  push:
    branches: [main]
  release:
    types: [published]
  workflow_dispatch:
    inputs:
      baseline:
        type: boolean
        default: false

jobs:
  # ... gates, each uploading its JUnit as the artifact junit-<job id> holding <job id>.xml ...
  evidence:
    needs: [test]
    if: always() && github.event_name != 'pull_request'
    permissions:
      contents: read
    uses: ABI-Web-Apps/qms-workflows/.github/workflows/evidence.yml@v1
    with:
      sbom-paths: '.'          # comma- or newline-separated project paths
      baseline: ${{ inputs.baseline == true }}
```

It acts only on a push to `main`, a release, or a manual run on `main` with `baseline` set.
`always()` records a run whose gates failed too. A gate job's display name must equal its id.
The full joining guide is "Joining a repository" in the `ABI-Web-Apps/qms` README.

## Versions

Callers pin the major tag `v1`. A change that callers do not need to adapt to moves `v1`; a
breaking change is a new major tag. Every action used here is pinned by commit SHA.

## Tests

`npm ci && npm test` checks the workflow's shape: no secrets, read-only, the `qms-*` job names
the collector relies on, the marker's content, and the SBOM settings.
