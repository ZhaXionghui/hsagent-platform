import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { resolvePasswordTarget } from '../lib/ssh-target.js';

function runtime(output, specs = [], waitForExit = async () => true) {
  return {
    async resolveExecutable() { return 'wsl.exe'; },
    spawn(spec) {
      specs.push(spec);
      const stdout = new PassThrough(); stdout.end(output);
      const stderr = new PassThrough(); stderr.end();
      return { stdout, stderr, done: Promise.resolve({ exitCode: 0 }), terminate() {}, waitForExit };
    },
  };
}

test('effective alias host, inherited user and port are resolved without network or secret input', async () => {
  const specs = [];
  const raw = { id: 'alias', host: 'my-cluster', username: '', port: 0, wslDistro: 'Ubuntu-22.04' };
  const target = await resolvePasswordTarget(runtime('hostname cluster.example\nuser alice\nport 2200\nproxycommand none\n', specs), raw);
  assert.equal(target.host, 'cluster.example'); assert.equal(target.username, 'alice'); assert.equal(target.port, 2200);
  assert.ok(specs[0].argv.includes('-G'));
  assert.equal(specs[0].stdio.stdin, 'ignore');
  assert.equal(specs[0].stdio.stderr, 'pipe');
  assert.deepEqual(specs[0].argv.slice(-2), ['--', 'my-cluster']);
});

test('SSH target resolution waits for owned-range exit after stdout and direct exit complete', async () => {
  let release;
  let finished = false;
  const subprocess = runtime('hostname cluster.example\nuser alice\nport 22\n', [], () => new Promise(resolve => { release = resolve; }));
  const pending = resolvePasswordTarget(subprocess, { host: 'alias' }).then(value => { finished = true; return value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  release(true);
  assert.equal((await pending).host, 'cluster.example');
});

test('SSH target cleanup uses a fresh exit wait and does not mask failure with a TypeError', async () => {
  for (const cleanupConfirmed of [true, false]) {
    const signals = [];
    let terminated = 0;
    const subprocess = runtime('hostname cluster.example\nuser alice\nport 22\n', [], async signal => {
      signals.push(signal);
      return signals.length === 1 ? false : cleanupConfirmed;
    });
    const spawn = subprocess.spawn;
    subprocess.spawn = spec => ({ ...spawn(spec), terminate() { terminated++; } });
    await assert.rejects(resolvePasswordTarget(subprocess, { host: 'alias' }), { code: cleanupConfirmed ? 'password_target_unavailable' : 'cleanup_failed' });
    assert.equal(terminated, 1);
    assert.equal(signals.length, 2);
    assert.notEqual(signals[0], signals[1]);
    assert.equal(signals[1].aborted, false);
  }
});

test('proxy or unresolved targets never qualify for stored-password autofill', async () => {
  const raw = { id: 'alias', host: 'my-cluster', username: 'alice', port: 22 };
  for (const value of [
    'hostname cluster.example\nuser alice\nport 22\nproxyjump jump.example\n',
    'hostname cluster.example\nuser alice\nport 22\nproxycommand some-command\n',
    'hostname cluster.example\nport 22\n',
  ]) await assert.rejects(resolvePasswordTarget(runtime(value), raw), { code: 'password_target_unavailable' });
});
