import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const load = (path) => {
  const raw = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  return { file: path, raw, wf: parse(raw) };
};

const evidence = load('.github/workflows/evidence.yml');
const all = [evidence, load('.github/workflows/test.yml')];

// A job that calls a reusable workflow has no steps.
const steps = (wf) => Object.values(wf.jobs).flatMap((j) => j.steps ?? []);

describe('product-side evidence workflow', () => {
  it('holds no secrets and asks only to read contents', () => {
    assert.doesNotMatch(evidence.raw, /secrets\./);
    assert.deepEqual(steps(evidence.wf).filter((s) => s.uses?.startsWith('actions/create-github-app-token@')), []);
    assert.deepEqual(evidence.wf.permissions, { contents: 'read' });
    const call = evidence.wf.on.workflow_call;
    assert.deepEqual(Object.keys(call.inputs).sort(), ['baseline', 'sbom-paths']);
    assert.equal(call.secrets, undefined);
  });

  it('has only the plan, SBOM and marker jobs, named qms-* so the collector can tell them from gates', () => {
    assert.deepEqual(Object.keys(evidence.wf.jobs).sort(), ['qms-marker', 'qms-plan', 'qms-sbom']);
    for (const [id, job] of Object.entries(evidence.wf.jobs)) assert.match(job.name ?? '', new RegExp(`^${id}\\b`));
  });

  it('every conditional job starts with a status function, so a failed gate still leaves evidence', () => {
    for (const [id, job] of Object.entries(evidence.wf.jobs)) {
      if (job.if !== undefined) assert.match(job.if.trim(), /^(!cancelled\(\)|always\(\))/, id);
    }
  });

  it('runs only for a push to main, a release, or a baseline dispatch on main', () => {
    const plan = evidence.wf.jobs['qms-plan'].if.replace(/\s+/g, ' ').trim();
    assert.equal(
      plan,
      "!cancelled() && (github.event_name == 'release' || (github.ref == 'refs/heads/main' && (github.event_name == 'push' || (github.event_name == 'workflow_dispatch' && inputs.baseline))))",
    );
  });

  it('uploads the marker qms-evidence holding only schema and baseline', () => {
    const marker = evidence.wf.jobs['qms-marker'];
    const upload = marker.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    assert.deepEqual(
      { name: upload?.with?.name, path: upload?.with?.path, ifNone: upload?.with?.['if-no-files-found'] },
      { name: 'qms-evidence', path: 'qms-evidence.json', ifNone: 'error' },
    );
    assert.ok(marker.steps.map((s) => s.run ?? '').join('\n').includes(`'{schema: 1, baseline: $baseline}'`));
    assert.ok(marker.if.includes('always()'));
  });

  it('builds CycloneDX SBOMs without touching release assets and uploads them as qms-sbom-<name>', () => {
    const sbom = evidence.wf.jobs['qms-sbom'];
    const action = sbom.steps.find((s) => s.uses?.startsWith('anchore/sbom-action@'));
    assert.equal(action?.with?.format, 'cyclonedx-json');
    assert.equal(action?.with?.['upload-artifact'], false);
    assert.equal(action?.with?.['upload-release-assets'], false);
    const upload = sbom.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    assert.equal(String(upload?.with?.name), 'qms-sbom-${{ matrix.project.name }}');
  });

  it('creates the SBOM output folder before the SBOM action writes into it', () => {
    const list = evidence.wf.jobs['qms-sbom'].steps;
    const at = list.findIndex((s) => s.uses?.startsWith('anchore/sbom-action@'));
    assert.equal(String(list[at]?.with?.['output-file']).split('/')[0], 'sbom');
    const mkdir = list.findIndex((s) => /\bmkdir -p sbom\b/.test(s.run ?? ''));
    assert.ok(mkdir >= 0 && mkdir < at);
  });
});

describe('every workflow', () => {
  it('pins every action by full commit SHA, with the version in a comment', () => {
    for (const { file, raw } of all) {
      for (const [, ref, rest] of raw.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)) {
        assert.match(`${file}: ${ref}`, /@[0-9a-f]{40}$/);
        assert.match(`${file}: ${rest}`, /#\s*v\d+\.\d+\.\d+/);
      }
    }
  });

  it('leaves no credentials on disk after any checkout', () => {
    for (const { file, wf } of all) {
      for (const s of steps(wf).filter((x) => x.uses?.startsWith('actions/checkout@'))) {
        assert.equal(`${file}: ${String(s.with?.['persist-credentials'])}`, `${file}: false`);
      }
    }
  });

  it('asks only to read contents, at the top of every workflow', () => {
    for (const { file, wf } of all) assert.deepEqual([file, wf.permissions], [file, { contents: 'read' }]);
  });
});
