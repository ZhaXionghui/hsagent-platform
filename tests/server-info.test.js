import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { SERVER_INFO_COMMAND, parseServerInfo } from '../lib/server-info.js';

const begin = '__ZXH_SERVER_INFO_V1_BEGIN__';
const end = '__ZXH_SERVER_INFO_V1_END__';
const framed = entries => [begin, ...entries, end].join('\n');

test('server information parses a complete response after an SSH banner', () => {
  const result = parseServerInfo(`Authorized users only\r\n${framed([
    'hostname\tcompute-1', 'os\tUbuntu 22.04 LTS', 'kernel\t5.15.0-generic',
    'architecture\tx86_64', 'username\tresearcher', 'cpuCount\t64',
    'memoryTotalBytes\t137438953472', 'memoryAvailableBytes\t68719476736',
    'diskTotalBytes\t1099511627776', 'diskAvailableBytes\t549755813888', 'uptimeSeconds\t125.25',
  ])}\n`);
  assert.deepEqual(result, {
    hostname: 'compute-1', os: 'Ubuntu 22.04 LTS', kernel: '5.15.0-generic', architecture: 'x86_64', username: 'researcher',
    cpuCount: 64, memoryTotalBytes: 137438953472, memoryAvailableBytes: 68719476736,
    diskTotalBytes: 1099511627776, diskAvailableBytes: 549755813888, uptimeSeconds: 125.25,
  });
});

test('missing optional commands or Linux files leave unavailable values null', () => {
  const result = parseServerInfo(framed(['kernel\t6.8.0', 'os\t', 'cpuCount\t', 'memoryAvailableBytes\t']));
  assert.equal(result.kernel, '6.8.0');
  for (const [key, value] of Object.entries(result)) if (key !== 'kernel') assert.equal(value, null);
});

test('remote text is bounded and sanitized without evaluating shell-shaped values', () => {
  const result = parseServerInfo(framed([
    'hostname\t\x1b[31mhost\x1b[0m\x00', 'os\t$(touch /tmp/do-not-execute)',
    `kernel\t${'x'.repeat(400)}`, 'architecture\t\x1b]0;unsafe title\x07aarch64',
    'unexpectedKey\tignored',
  ]));
  assert.equal(result.hostname, 'host');
  assert.equal(result.os, '$(touch /tmp/do-not-execute)');
  assert.equal(result.kernel.length, 256);
  assert.equal(result.architecture, 'aarch64');
  assert.equal(Object.hasOwn(result, 'unexpectedKey'), false);
});

test('non-finite, signed, fractional byte and invalid numeric fields are unavailable', () => {
  const result = parseServerInfo(framed([
    'hostname\thost', 'cpuCount\t0', 'memoryTotalBytes\tInfinity', 'memoryAvailableBytes\t-1',
    'diskTotalBytes\t123.5', 'diskAvailableBytes\t9007199254740992', 'uptimeSeconds\t100 seconds',
  ]));
  for (const key of ['cpuCount', 'memoryTotalBytes', 'memoryAvailableBytes', 'diskTotalBytes', 'diskAvailableBytes', 'uptimeSeconds']) {
    assert.equal(result[key], null);
  }
});

test('unframed, truncated, duplicate, empty and excessive responses are rejected', () => {
  for (const text of [
    'Permission denied', `${begin}\nhostname\thost`, `${end}\nhostname\thost`,
    framed(['hostname\ta', 'hostname\tb']), framed(['os\tLinux']),
    `${begin}\n${begin}\nhostname\ta\n${end}`, `${'x'.repeat(65537)}`,
    null, {},
  ]) assert.throws(() => parseServerInfo(text), { code: 'invalid_server_info' });
});

test('fixed information command reads real local Linux metadata', {
  skip: process.platform !== 'linux' && process.env.ZXH_VERIFY_WSL !== '1' ? 'Set ZXH_VERIFY_WSL=1 to validate the local WSL command on Windows.' : false,
}, () => {
  const output = process.platform === 'linux'
    ? execFileSync('sh', ['-c', SERVER_INFO_COMMAND], { encoding: 'utf8', timeout: 15000 })
    : execFileSync('wsl.exe', ['-d', process.env.ZXH_WSL_DISTRO || 'Ubuntu-22.04', '--exec', 'sh', '-c', SERVER_INFO_COMMAND], { encoding: 'utf8', timeout: 15000 });
  const info = parseServerInfo(output);
  assert.ok(info.hostname);
  assert.ok(info.kernel);
  assert.ok(info.cpuCount > 0);
  assert.ok(info.memoryTotalBytes > 0);
  assert.ok(info.diskTotalBytes > 0);
  assert.ok(info.uptimeSeconds >= 0);
});
