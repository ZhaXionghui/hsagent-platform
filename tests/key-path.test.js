import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeIdentityPath } from '../lib/key-path.js';
import { validateProfile } from '../lib/service.js';

test('Windows key paths remain Windows sources, including spaces and user profile expansion', () => {
  const options = { windowsHome: 'C:\\Users\\Alice' };
  assert.deepEqual(normalizeIdentityPath('C:\\Users\\Alice\\.ssh\\aliyun-new.pem', options), {
    kind: 'windows', path: 'C:\\Users\\Alice\\.ssh\\aliyun-new.pem',
  });
  assert.deepEqual(normalizeIdentityPath('"D:/My Keys/id.pem"', options), { kind: 'windows', path: 'D:\\My Keys\\id.pem' });
  assert.deepEqual(normalizeIdentityPath('%USERPROFILE%/.ssh/id.pem', options), { kind: 'windows', path: 'C:\\Users\\Alice\\.ssh\\id.pem' });
});

test('legacy WSL paths keep their meaning and malformed relative paths are rejected', () => {
  assert.deepEqual(normalizeIdentityPath('~/.ssh/id_ed25519'), { kind: 'wsl', path: '~/.ssh/id_ed25519' });
  assert.deepEqual(normalizeIdentityPath('/home/alice/id.pem'), { kind: 'wsl', path: '/home/alice/id.pem' });
  assert.equal(normalizeIdentityPath(''), null);
  for (const path of ['C:id.pem', 'id.pem', '/home/alice/id\\.pem', 'C:\\id\n.pem']) assert.throws(() => normalizeIdentityPath(path));
});

test('old profiles acquire time defaults, and new limits and Windows paths survive normalization', () => {
  const legacy = { id: 'legacy', name: '旧服务器', host: 'host.example' };
  assert.equal(validateProfile(legacy).connectTimeoutSeconds, 15);
  assert.equal(validateProfile(legacy).connectionDurationMinutes, 0);
  const normalized = validateProfile({ ...legacy, identityFile: 'D:/SSH/aliyun.pem', connectTimeoutSeconds: 45, connectionDurationMinutes: 90 });
  assert.equal(normalized.identityFile, 'D:\\SSH\\aliyun.pem');
  assert.equal(normalized.connectTimeoutSeconds, 45);
  assert.equal(normalized.connectionDurationMinutes, 90);
  for (const settings of [{ connectTimeoutSeconds: 0 }, { connectTimeoutSeconds: 301 }, { connectionDurationMinutes: -1 }, { connectionDurationMinutes: 10081 }]) {
    assert.throws(() => validateProfile({ ...legacy, ...settings }), { code: 'invalid_request' });
  }
});
