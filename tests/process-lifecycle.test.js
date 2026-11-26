import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { discardOutput, terminateProcess, waitForProcessExit } from '../lib/process-lifecycle.js';

test('direct process exit does not complete an owned-range exit wait', async () => {
  let release;
  let finished = false;
  const handle = {
    done: Promise.resolve({ exitCode: 0 }),
    waitForExit: () => new Promise(resolve => { release = resolve; }),
  };
  const pending = waitForProcessExit(handle).then(() => { finished = true; });
  await handle.done;
  assert.equal(finished, false);
  release(true);
  await pending;
  assert.equal(finished, true);
});

test('void terminate is followed by an independent cleanup wait', async () => {
  let release;
  let terminated = 0;
  let finished = false;
  const handle = {
    terminate() { terminated++; },
    waitForExit(signal) {
      assert.equal(signal.aborted, false);
      return new Promise(resolve => { release = resolve; });
    },
  };
  const pending = terminateProcess(handle).then(() => { finished = true; });
  assert.equal(terminated, 1);
  assert.equal(finished, false);
  release(true);
  await pending;
});

test('false or failed range confirmation stays a sanitized cleanup failure', async () => {
  for (const waitForExit of [async () => false, async () => { throw new Error('synthetic private diagnostic'); }]) {
    await assert.rejects(terminateProcess({ terminate() {}, waitForExit }), error => {
      assert.equal(error.code, 'cleanup_failed');
      assert.ok(!error.message.includes('synthetic private diagnostic'));
      return true;
    });
  }
});

test('cleanup deadline bounds a provider wait that does not settle on cancellation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = terminateProcess({ terminate() {}, waitForExit: () => new Promise(() => {}) }, 10);
  const rejected = assert.rejects(pending, { code: 'cleanup_failed' });
  t.mock.timers.tick(11);
  await rejected;
});

test('private stderr is actively consumed without returning or collecting its contents', async () => {
  const pipe = new PassThrough();
  const drain = discardOutput(pipe);
  for (let index = 0; index < 128; index++) pipe.write(Buffer.alloc(8192, 120));
  pipe.end();
  assert.equal(await drain, undefined);
  assert.equal(pipe.readableLength, 0);
});
