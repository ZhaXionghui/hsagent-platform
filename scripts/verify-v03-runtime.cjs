/* Source-only diagnostic: real Windows DPAPI and real ConPTY/WSL transport.
 * The MFA server and ControlMaster readiness below are synthetic fixtures.
 * No production profile, SSH server, key or saved password is read or changed.
 */
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const pluginDir = path.resolve(__dirname, '..');
const installation = process.argv[2] || 'D:\\program\\DeepSeek Harness';
const distro = process.argv[3] || 'Ubuntu-22.04';
const runtimeRoot = path.join(installation, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai');
const reportFile = path.join(pluginDir, '.test-output', 'v03-runtime.json');
const report = { kind: 'v03-dpapi-and-synthetic-mfa', testedAt: new Date().toISOString(), distro, checks: {}, phase: 'starting' };
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const hash = value => createHash('sha256').update(value).digest('hex');

async function until(predicate, label, milliseconds = 20000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(50);
  }
  throw Object.assign(new Error('Diagnostic condition did not complete.'), { code: label });
}

function syntheticProcess(exitCode) {
  return {
    done: Promise.resolve({ exitCode }),
    collected: { stdout: { readFrom: () => ({ text: '' }) } },
    terminate: async () => {},
  };
}

const MFA_PROGRAM = String.raw`
set -eu
trap 'stty echo >/dev/null 2>&1 || true' EXIT
stty -echo
printf 'Password: '
IFS= read -r response
actual=$(printf '%s' "$response" | sha256sum | cut -d ' ' -f 1)
[ "$actual" = "$1" ] || { printf '\nSYNTHETIC_PASSWORD_REJECTED\n'; exit 1; }
unset response actual
printf '\nVerification code: '
IFS= read -r response
actual=$(printf '%s' "$response" | sha256sum | cut -d ' ' -f 1)
[ "$actual" = "$2" ] || { printf '\nSYNTHETIC_OTP_REJECTED\n'; exit 1; }
unset response actual
printf '\nZXH_SYNTHETIC_MFA_OK\n'
IFS= read -r finish || true
`;

async function main() {
  assert.equal(process.platform, 'win32');
  assert.ok(process.versions.electron);
  report.runtime = { node: process.versions.node, electron: process.versions.electron };
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  const temporary = await fs.mkdtemp(path.join(pluginDir, '.test-output', 'v03-runtime-'));
  process.env.DSH_HOME = temporary;
  process.env.DSH_PROFILE_DIR = path.join(temporary, 'profile');
  process.env.DSH_PROFILE = 'zxh-v03-isolated-rehearsal';

  let providerFiber;
  let manager;
  let service;
  let fixtureTerminal;
  try {
    report.phase = 'load-official-provider';
    const { Context } = await import(pathToFileURL(path.join(runtimeRoot, 'cordis', 'lib', 'index.js')).href);
    const { default: LocalSubprocessRuntime } = await import(pathToFileURL(path.join(runtimeRoot, 'dsh-subprocess-local', 'lib', 'index.js')).href);
    const ctx = new Context();
    providerFiber = ctx.plugin(LocalSubprocessRuntime);
    await providerFiber.await();
    const native = ctx.get('subprocess');
    assert.ok(native);
    report.checks.officialSubprocessProviderLoaded = true;

    const secret = `ZXH synthetic 演练 ${randomBytes(18).toString('hex')}`;
    const otp = '123456'; // Synthetic fixture input; never a real OTP.
    const writes = [];
    let dpapiCalls = 0;
    let targetResolutionCalls = 0;
    let fixtureReady = false;
    let outputTail = '';
    const inspectArguments = spec => {
      assert.ok(!JSON.stringify(spec.argv).includes(secret), 'Secret must not appear in argv.');
      assert.ok(!spec.argv.includes(otp), 'Synthetic OTP must not appear in argv.');
    };
    const observed = {
      resolveExecutable: (...args) => native.resolveExecutable(...args),
      spawn(spec) {
        inspectArguments(spec);
        if (path.basename(spec.argv[0]).toLowerCase() === 'powershell.exe') {
          dpapiCalls++;
          assert.equal(spec.stdio.stdin, 'pipe');
          assert.equal(spec.stdio.stdout, 'pipe');
          assert.equal(spec.stdio.stderr, 'ignore');
          assert.ok(!spec.argv.includes('-ExecutionPolicy'));
        }
        if (spec.argv[4] === 'ssh' && spec.argv[5] === '-G') {
          targetResolutionCalls++;
          assert.equal(spec.argv.at(-1), 'synthetic-fixture.invalid');
          assert.equal(spec.stdio.stdin, 'ignore');
          assert.equal(spec.stdio.stdout, 'pipe');
        }
        return native.spawn(spec);
      },
    };
    const { SavedPasswordStore, WindowsPasswordProtector } = await import(pathToFileURL(path.join(pluginDir, 'lib', 'password-store.js')).href);
    const { resolvePasswordTarget } = await import(pathToFileURL(path.join(pluginDir, 'lib', 'ssh-target.js')).href);
    const { WorkbenchService } = await import(pathToFileURL(path.join(pluginDir, 'lib', 'service.js')).href);
    const { WslConnectionManager } = await import(pathToFileURL(path.join(pluginDir, 'lib', 'wsl-connection.js')).href);
    const protector = new WindowsPasswordProtector({ subprocess: observed });
    const resolveTarget = profile => resolvePasswordTarget(observed, profile);
    let store = new SavedPasswordStore({ dataDir: temporary, protector, resolveTarget });
    const fixtureSubprocess = {
      resolveExecutable: (...args) => observed.resolveExecutable(...args),
      spawn(spec) {
        inspectArguments(spec);
        const script = spec.argv[6] || '';
        if (script.includes('-O check')) return syntheticProcess(fixtureReady ? 0 : 1);
        if (script.includes('ProxyCommand=false')) return syntheticProcess(1);
        return observed.spawn(spec);
      },
      async spawnTerminal(spec) {
        inspectArguments(spec);
        assert.equal(spec.argv[4], 'ssh');
        assert.equal(spec.argv.at(-1), 'synthetic-fixture.invalid');
        const argv = [spec.argv[0], '-d', distro, '--exec', 'sh', '-c', MFA_PROGRAM,
          'zxh-synthetic-mfa', hash(secret), hash(otp)];
        const fixtureSpec = { ...spec, argv };
        inspectArguments(fixtureSpec);
        const handle = await native.spawnTerminal(fixtureSpec);
        fixtureTerminal = handle;
        const decoder = new TextDecoder();
        return {
          pid: handle.pid,
          done: handle.done,
          output: (async function* () {
            for await (const chunk of handle.output) {
              const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
              outputTail = (outputTail + text).slice(-4096);
              if (outputTail.includes('ZXH_SYNTHETIC_MFA_OK')) fixtureReady = true;
              yield chunk;
            }
          })(),
          async write(text) {
            writes.push({ hash: hash(text), bytes: Buffer.byteLength(text) });
            return handle.write(text);
          },
          resize: (...args) => handle.resize(...args),
          terminate: () => handle.terminate(),
        };
      },
    };
    manager = new WslConnectionManager({ subprocess: fixtureSubprocess, pollIntervalMs: 100, authTimeoutMs: 20000, getSavedPassword: profile => store.read(profile) });
    service = new WorkbenchService({ dataDir: temporary, connections: manager, passwords: store });
    const profile = await service.run({ action: 'save', server: {
      name: 'Synthetic MFA rehearsal', host: 'synthetic-fixture.invalid', username: 'fixture-user',
      port: 22, wslDistro: distro, connectTimeoutSeconds: 3, connectionDurationMinutes: 0,
    } });

    report.phase = 'actual-dpapi-persistence';
    await assert.rejects(service.run({ action: 'password-save', id: profile.id, password: secret }, { source: 'tool' }), { code: 'user_only' });
    report.checks.toolCannotSavePassword = true;
    const saved = await service.run({ action: 'password-save', id: profile.id, password: secret });
    assert.deepEqual(saved, { id: profile.id, saved: true });
    const ciphertextFile = await fs.readFile(store.file, 'utf8');
    const publicFile = await fs.readFile(service.file, 'utf8');
    assert.ok(!ciphertextFile.includes(secret) && !publicFile.includes(secret));
    assert.ok(JSON.parse(ciphertextFile).entries[profile.id].ciphertext);
    assert.ok(/^[a-f0-9]{64}$/.test(JSON.parse(ciphertextFile).entries[profile.id].profileBinding));
    report.checks.actualDpapiCiphertextPersisted = true;
    store = new SavedPasswordStore({ dataDir: temporary, protector, resolveTarget });
    service.passwords = store;
    assert.ok(await store.read(profile) === secret, 'Actual DPAPI round-trip failed.');
    assert.deepEqual(await store.savedIds([profile]), [profile.id]);
    report.checks.actualDpapiReopenAndDecrypt = true;
    assert.ok(dpapiCalls >= 2);
    report.checks.secretUsesStdinAndUncollectedStdout = true;

    report.phase = 'actual-pty-synthetic-mfa';
    await service.run({ action: 'connect', id: profile.id });
    await until(() => manager.snapshot(profile.id).authPromptKind === 'otp', 'synthetic-otp-prompt');
    const waiting = manager.snapshot(profile.id);
    assert.equal(waiting.passwordAutoFillState, 'filled');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].hash, hash(secret + '\r'));
    assert.ok(targetResolutionCalls >= 3);
    report.checks.realWslSshGResolvesPasswordTarget = true;
    assert.ok(!fixtureReady);
    assert.ok(!manager.terminal(profile.id).output.includes(secret));
    report.checks.realWslPtyPasswordAutoFilledOnce = true;
    report.checks.otpWaitsForUserResponse = true;
    report.checks.passwordAbsentFromTerminalAndSnapshot = !JSON.stringify(waiting).includes(secret);
    assert.equal(report.checks.passwordAbsentFromTerminalAndSnapshot, true);
    await service.run({ action: 'respond', id: profile.id, attemptId: waiting.attemptId, input: otp });
    await until(() => fixtureReady, 'synthetic-mfa-completion');
    await until(async () => (await manager.status(profile.id)).state === 'connected', 'synthetic-controlmaster-ready');
    assert.equal(writes.length, 2);
    assert.equal(writes[1].hash, hash(otp + '\r'));
    report.checks.manualSyntheticOtpCompletesRehearsal = true;
    assert.equal(await fs.readFile(store.file, 'utf8'), ciphertextFile);
    report.checks.otpDidNotChangePasswordStorage = true;
    const snapshot = await service.run({ action: 'status', id: profile.id }, { source: 'tool' });
    assert.ok(!JSON.stringify(snapshot).includes(secret));
    assert.ok(!(await service.run({ action: 'list' }, { source: 'tool' })).savedPasswords);
    report.checks.toolResultsContainNoSavedPassword = true;
    await service.run({ action: 'disconnect', id: profile.id });
    assert.equal(manager.snapshot(profile.id).state, 'disconnected');
    await service.run({ action: 'password-remove', id: profile.id });
    assert.equal(await store.read(profile), null);
    assert.deepEqual(await store.savedIds([profile]), []);
    report.checks.terminalClosedAndSavedPasswordForgotten = true;
    await service.dispose();
    service = null;
    manager = null;
    fixtureTerminal = null;
    report.limitations = [
      'Windows DPAPI persistence, local WSL ssh -G target resolution and ConPTY to WSL input/output are real.',
      'The password/OTP server is a synthetic shell fixture; ControlMaster readiness and info reads are simulated. No real SSH/HPC authentication was attempted.',
      'Only a newly generated synthetic password and synthetic OTP were used. Production profiles, saved passwords, SSH trust and remote files were not accessed.',
    ];
    report.phase = 'complete';
    report.ok = true;
  } finally {
    if (service) await service.dispose();
    else if (manager) await manager.dispose();
    if (fixtureTerminal) await fixtureTerminal.terminate();
    if (providerFiber) await providerFiber.dispose();
    assert.ok(temporary.startsWith(path.join(pluginDir, '.test-output') + path.sep));
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

main().catch(error => {
  report.ok = false;
  report.failure = { code: typeof error.code === 'string' ? error.code : error.name || 'runtime_verification_failed' };
  process.exitCode = 1;
}).finally(async () => {
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  await fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(process.exitCode || 0);
});
