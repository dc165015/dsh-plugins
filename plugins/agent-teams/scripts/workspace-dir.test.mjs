import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceDirOf } from '../lib/workspace-dir.js';

test('legacy host: string workspace.path wins', () => {
    const registry = { environments: { mainDirectory: () => 'C:/other' } };
    assert.equal(workspaceDirOf(registry, { path: 'C:/legacy/dir', defaultEnvironmentId: 'env-1' }), 'C:/legacy/dir');
});

test('DSH 0.4.0: no path, resolved through environments.mainDirectory', () => {
    const registry = { environments: { mainDirectory: (id) => `C:/dirs/${id}` } };
    assert.equal(workspaceDirOf(registry, { id: 'w1', title: 't', defaultEnvironmentId: 'env-1' }), 'C:/dirs/env-1');
});

test('mainDirectory throws -> undefined (caller skips workspace)', () => {
    const registry = { environments: { mainDirectory: () => { throw new Error('unknown environment'); } } };
    assert.equal(workspaceDirOf(registry, { defaultEnvironmentId: 'missing' }), undefined);
});

test('missing environments service or environment id -> undefined', () => {
    assert.equal(workspaceDirOf({}, { defaultEnvironmentId: 'env-1' }), undefined);
    assert.equal(workspaceDirOf({ environments: { mainDirectory: () => 'C:/x' } }, {}), undefined);
    assert.equal(workspaceDirOf({ environments: { mainDirectory: () => '' } }, { defaultEnvironmentId: 'env-1' }), undefined);
});

test('unicode / windows path is passed through untouched', () => {
    const registry = { environments: { mainDirectory: () => 'D:\\股票\\股评' } };
    assert.equal(workspaceDirOf(registry, { defaultEnvironmentId: 'env-2' }), 'D:\\股票\\股评');
});
