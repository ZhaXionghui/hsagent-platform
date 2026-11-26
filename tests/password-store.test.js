import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { SavedPasswordStore, WindowsPasswordProtector, passwordBinding } from '../lib/password-store.js';

const server = { id: 'saved-one', host: 'host.example', username: 'alice', port: 22, wslDistro: 'Ubuntu-22.04' };

function testProtector() {
  // Test-only authenticated encryption isolates persistence semantics from DPAPI.
  const key = randomBytes(32);
  return {
    async protect(value, binding) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(binding));
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
    },
    async unprotect(value, binding) {
      const data = Buffer.from(value, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(12, 28));
      decipher.setAAD(Buffer.from(binding));
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'zxh-password-test-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const protector = testProtector();
  return { dataDir, protector, store: new SavedPasswordStore({ dataDir, protector }) };
}

test('saved passwords persist encrypted, reopen, and are bound to the server identity', async t => {
  const { store, dataDir, protector } = await fixture(t);
  const secret = ' synthetic 密码 with spaces ';
  assert.deepEqual(await store.save(server, secret), { id: server.id, saved: true });
  const raw = await readFile(store.file, 'utf8');
  assert.ok(!raw.includes(secret));
  assert.deepEqual(await store.savedIds([server]), [server.id]);
  const reopened = new SavedPasswordStore({ dataDir, protector });
  assert.equal(await reopened.read(server), secret);
  for (const profile of [
    { ...server, host: 'another.example' }, { ...server, username: 'bob' },
    { ...server, port: 2200 }, { ...server, wslDistro: 'OtherDistro' },
  ]) assert.equal(await reopened.read(profile), null);
  assert.equal(await reopened.remove(server.id).then(result => result.saved), false);
  assert.equal(await reopened.read(server), null);
});

test('concurrent saves do not lose ciphertext entries and corrupt storage is not overwritten', async t => {
  const { store, dataDir, protector } = await fixture(t);
  await Promise.all(Array.from({ length: 6 }, (_, index) => store.save({ ...server, id: `server-${index}` }, `synthetic-${index}`)));
  assert.equal(Object.keys(JSON.parse(await readFile(store.file, 'utf8')).entries).length, 6);
  await writeFile(store.file, '{invalid-json');
  const corrupted = new SavedPasswordStore({ dataDir, protector });
  await assert.rejects(corrupted.save(server, 'synthetic'), { code: 'password_storage_unavailable' });
  assert.equal(await readFile(store.file, 'utf8'), '{invalid-json');
});

test('forgetting a password invalidates a decryption that is still pending', async t => {
  const { store, protector } = await fixture(t);
  await store.save(server, 'synthetic-secret');
  let release;
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  protector.unprotect = () => { started(); return new Promise(resolve => { release = resolve; }); };
  const pending = store.read(server);
  await entered;
  await store.remove(server.id);
  release('synthetic-secret');
  assert.equal(await pending, null);
});

test('retargeted SSH aliases and inherited accounts never reuse the saved password', async t => {
  const { dataDir, protector } = await fixture(t);
  let target = { host: 'original.example', username: 'alice', port: 2200 };
  const alias = { ...server, host: 'cluster-alias', username: '', port: 0 };
  const store = new SavedPasswordStore({ dataDir, protector, resolveTarget: async profile => ({ ...profile, ...target }) });
  await store.save(alias, 'synthetic-secret');
  assert.equal(await store.read(alias), 'synthetic-secret');
  for (const changed of [
    { host: 'another.example', username: 'alice', port: 2200 },
    { host: 'original.example', username: 'bob', port: 2200 },
    { host: 'original.example', username: 'alice', port: 2222 },
  ]) { target = changed; assert.equal(await store.read(alias), null); }
});

test('DPAPI helper receives credentials only through stdin and uses an uncollected output pipe', async () => {
  const specs = [];
  const inputs = [];
  let finishRange;
  let rangeWaits = 0;
  const subprocess = {
    async resolveExecutable(name) { assert.equal(name, 'powershell.exe'); return 'C:\\Windows\\powershell.exe'; },
    spawn(spec) {
      specs.push(spec);
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      let finish;
      const done = new Promise(resolve => { finish = resolve; });
      const stdin = new Writable({
        write(chunk, _encoding, callback) { inputs.push(chunk.toString()); callback(); },
        final(callback) {
          const input = JSON.parse(inputs.at(-1));
          stdout.end(JSON.stringify({ value: input.action === 'protect' ? 'AQIDBA==' : 'synthetic-pass' }));
          stderr.end('synthetic private diagnostic');
          finish({ exitCode: 0 }); callback();
        },
      });
      return {
        stdin, stdout, stderr, done, terminate() {},
        waitForExit() {
          rangeWaits++;
          return rangeWaits === 1 ? new Promise(resolve => { finishRange = resolve; }) : Promise.resolve(true);
        },
      };
    },
  };
  const protector = new WindowsPasswordProtector({ subprocess, platform: 'win32' });
  const binding = passwordBinding(server);
  let finished = false;
  const pending = protector.protect('synthetic-pass', binding).then(result => { finished = true; return result; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  finishRange(true);
  assert.equal(await pending, 'AQIDBA==');
  assert.equal(await protector.unprotect('AQIDBA==', binding), 'synthetic-pass');
  for (const spec of specs) {
    assert.equal(spec.stdio.stdin, 'pipe'); assert.equal(spec.stdio.stdout, 'pipe');
    assert.equal(spec.stdio.stderr, 'pipe');
    assert.ok(!JSON.stringify(spec.argv).includes('synthetic-pass'));
    assert.ok(!spec.argv.includes('-ExecutionPolicy'));
  }
  assert.equal(JSON.parse(inputs[0]).value, 'synthetic-pass');
});

test('DPAPI failures clean up void-returning process handles and reject unconfirmed cleanup', async () => {
  for (const cleanupConfirmed of [true, false]) {
    let terminated = 0;
    const waitSignals = [];
    const protector = new WindowsPasswordProtector({ platform: 'win32', subprocess: {
      async resolveExecutable() { return 'powershell.exe'; },
      spawn() {
        const stdout = new PassThrough(); stdout.end('{invalid-json');
        const stderr = new PassThrough(); stderr.end('synthetic private diagnostic');
        return {
          stdin: new Writable({ write(_chunk, _encoding, callback) { callback(); } }),
          stdout, stderr, done: Promise.resolve({ exitCode: 1 }),
          terminate() { terminated++; },
          async waitForExit(signal) { waitSignals.push(signal); return waitSignals.length === 1 ? false : cleanupConfirmed; },
        };
      },
    } });
    await assert.rejects(protector.protect('synthetic-pass', 'binding'), error => {
      assert.equal(error.code, cleanupConfirmed ? 'password_protection_unavailable' : 'cleanup_failed');
      assert.ok(!error.message.includes('synthetic private diagnostic'));
      return true;
    });
    assert.equal(terminated, 1);
    assert.equal(waitSignals.length, 2);
    assert.notEqual(waitSignals[0], waitSignals[1]);
    assert.equal(waitSignals[1].aborted, false);
  }
});

test('unsupported encryption cannot silently fall back to plaintext persistence', async t => {
  const { dataDir } = await fixture(t);
  const store = new SavedPasswordStore({ dataDir, protector: new WindowsPasswordProtector({ subprocess: {}, platform: 'linux' }) });
  await assert.rejects(store.save(server, 'synthetic-secret'), { code: 'password_protection_unavailable' });
  await assert.rejects(readFile(store.file), { code: 'ENOENT' });
  assert.throws(() => store.save(server, ''), { code: 'invalid_password' });
  assert.throws(() => store.save(server, 'bad\nresponse'), { code: 'invalid_password' });
});
