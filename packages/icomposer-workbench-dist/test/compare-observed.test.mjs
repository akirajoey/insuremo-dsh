import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { compareObserved } from '../tools/compare-observed.mjs';

const scopePath = 'src/dev/Tenant/Managed';

async function fixture(t, source, environment) {
  const root = await mkdtemp(join(tmpdir(), 'mbr-observed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'source');
  const inventory = join(root, 'download');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  async function write(rootPath, entries) {
    await mkdir(rootPath, { recursive: true });
    for (const [file, contents] of Object.entries(entries)) {
      const path = join(rootPath, scopePath, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents);
    }
  }
  await write(join(repo, 'project'), source);
  await write(inventory, environment);
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${join(root, 'no-hooks')}`, ...args], { cwd: repo, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '--template=');
  git('add', '--all');
  git('-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', 'commit', '--allow-empty', '-m', 'fixture');
  return { git, input: { repo, ref: 'HEAD', subdirectory: 'project', inventory, level: 'Tenant', module: 'Core', group: 'Managed' } };
}

test('Observed comparison pins Git, compares matching file sets, and labels partial assets unconfirmed', async t => {
  const { git, input } = await fixture(t, {
    'function/Changed/main.groovy': 'pinned change',
    'function/LocalOnly/main.groovy': 'local only',
    'api/Partial/a.groovy': 'a', 'api/Partial/b.groovy': 'b',
    'model/Equal/local.json': '{"swagger":"2.0","a":1}',
  }, {
    'function/Changed/main.groovy': 'environment',
    'function/RemoteOnly/main.groovy': 'remote only',
    'api/Partial/a.groovy': 'a',
    'model/Equal/remote.json': '{"a":1,"swagger":"2.0"}',
  });
  const dirty = join(input.repo, input.subdirectory, scopePath, 'function/Changed/main.groovy');
  await writeFile(dirty, 'uncommitted');
  const before = git('status', '--porcelain');
  const result = compareObserved({ ...input, details: true });
  assert.equal(result.commit, git('rev-parse', 'HEAD'));
  assert.equal(result.completeness, 'unconfirmed');
  const statuses = Object.fromEntries(result.rows.map(row => [row.asset, row.status]));
  assert.deepEqual(statuses, { 'api/Partial': 'unconfirmed', 'function/Changed': 'observed-changed',
    'function/LocalOnly': 'unconfirmed', 'function/RemoteOnly': 'unconfirmed', 'model/Equal': 'observed-equal' });
  assert.deepEqual(result.rows.find(row => row.asset === 'function/Changed').files, [
    { path: 'main.groovy', git: 'pinned change', environment: 'environment' },
  ]);
  assert.equal(await readFile(dirty, 'utf8'), 'uncommitted');
  assert.equal(git('status', '--porcelain'), before);
});

test('An empty observed inventory conveys no completeness and invalid scope fails closed', async t => {
  const { input } = await fixture(t, {}, {});
  assert.deepEqual(compareObserved(input).rows, []);
  assert.equal(compareObserved(input).completeness, 'unconfirmed');
  assert.throws(() => compareObserved({ ...input, group: '../other' }), /Supply a local repo/);
  assert.throws(() => compareObserved({ ...input, ref: '--all' }), /Supply a local repo/);
});
