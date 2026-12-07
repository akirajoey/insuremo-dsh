import test from 'node:test';
import assert from 'node:assert/strict';
import { metadataPathFor, missingCreationFields, scanCreationMetadata } from '../src/release/sync-metadata.ts';

const api = 'src/dev/Tenant/G1/api/A/A.groovy';
const fn = 'src/dev/Tenant/G1/function/F/F.groovy';
const metaFor = (path) => `src/dev/Tenant/G1/${path.split('/')[4]}/.metadata/${path.split('/')[4]}/${path.split('/')[5]}.metadata.json`;
// Shape observed in tracked Git: an "api" object with these fields (no ResponseType).
const apiDoc = (over = {}) => JSON.stringify({ api: { AppName: 'x', GroupId: 12, Id: 34, LatestUpdateTime: 't', Md5Value: 'm',
  ModuleId: 56, Name: 'A', Path: '/a', RecordUsage: 5, RequestMethod: 2, RequestType: 1, Status: 1, Version: 3,
  _IComposerSourceEnvironment: 'source-env', ...over } });
const reader = (files) => path => files[path];

test('committed api metadata proves its fields and reports the field it lacks', () => {
  const scan = scanCreationMetadata([api], reader({ [metaFor(api)]: apiDoc() }));
  const item = scan.coverage[0];
  assert.equal(item.metadataPath, metaFor(api));
  assert.deepEqual(item.fields, { status: true, requestMethod: true, requestType: true, responseType: false, funcScope: false });
  assert.deepEqual(item.missing, ['responseType']);
  assert.deepEqual(item.sourceIdentity, { moduleId: true, groupId: true, recordUsage: true, environment: 'source-env' });
  assert.deepEqual(missingCreationFields(scan), ['responseType']);
});

test('a source without committed metadata needs every required field', () => {
  const scan = scanCreationMetadata([api, fn], reader({}));
  assert.equal(scan.coverage.length, 2);
  assert.deepEqual(scan.coverage[0].missing, ['status', 'requestMethod', 'requestType', 'responseType']);
  assert.deepEqual(scan.coverage[1].missing, ['status', 'funcScope']);
  assert.deepEqual(missingCreationFields(scan), ['funcScope', 'requestMethod', 'requestType', 'responseType', 'status']);
});

test('malformed, mismatched, wrong-scope and colliding metadata is rejected', () => {
  for (const [files, reason] of [
    [{ [metaFor(api)]: '{' }, /not valid JSON/],
    [{ [metaFor(api)]: JSON.stringify({ function: {} }) }, /has no api object/],
    [{ [metaFor(api)]: apiDoc({ Name: 'Other' }) }, /name does not match/],
  ]) {
    const scan = scanCreationMetadata([api], reader(files));
    assert.equal(scan.coverage.length, 0);
    assert.match(scan.issues[0].reason, reason);
  }
  // Two assets with the same name in one scan cannot both own the same file name.
  const collision = scanCreationMetadata([api, 'src/dev/Tenant/G2/api/A/A.groovy'], reader({}));
  assert.equal(collision.issues.length, 1);
  assert.match(collision.issues[0].reason, /More than one source asset/);
});

test('missing values keep the field unavailable and no source id is exposed as a target id', () => {
  const scan = scanCreationMetadata([api], reader({ [metaFor(api)]: apiDoc({ Status: '', RequestMethod: null }) }));
  const item = scan.coverage[0];
  assert.equal(item.fields.status, false);
  assert.equal(item.fields.requestMethod, false);
  assert.deepEqual(item.missing, ['status', 'requestMethod', 'responseType']);
  assert.equal('moduleId' in item ? typeof item.moduleId : 'absent', 'absent');
  assert.equal(JSON.stringify(item).includes('34'), false, 'remote id must not be carried');
});

test('metadata paths are derived only for api and function assets', () => {
  assert.deepEqual(metadataPathFor(api), { metadata: metaFor(api), kind: 'api' });
  assert.equal(metadataPathFor('src/dev/Tenant/G1/model/M/M.json'), undefined);
  const scan = scanCreationMetadata(['src/dev/Tenant/G1/model/M/M.json'], reader({}));
  assert.equal(scan.coverage.length, 0);
  assert.match(scan.issues[0].reason, /does not identify/);
});

test('an unreadable asset widens the missing-field requirement while a valid one narrows it', () => {
  const fn = 'src/dev/Tenant/G1/function/F/F.groovy';
  const withIssue = scanCreationMetadata([api, fn], reader({ [metaFor(api)]: apiDoc() }));
  assert.deepEqual(withIssue.coverage.map(item => item.metadataPath), [metaFor(api), null]);
  assert.deepEqual(missingCreationFields(withIssue), ['funcScope', 'responseType', 'status']);
  const onlyApi = scanCreationMetadata([api], reader({ [metaFor(api)]: apiDoc() }));
  assert.deepEqual(missingCreationFields(onlyApi), ['responseType']);
});

test('metadata paths never become coverage entries themselves', () => {
  const scan = scanCreationMetadata([metaFor(api), api], reader({ [metaFor(api)]: apiDoc() }));
  assert.equal(scan.coverage.length, 1);
  assert.equal(scan.coverage[0].path, api);
  assert.match(scan.issues[0].reason, /does not identify/);
});
