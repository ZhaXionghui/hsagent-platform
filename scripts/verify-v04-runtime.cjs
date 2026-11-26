/* Source-only installed-runtime diagnostic. Real local tsh help/version,
 * Cordis/Preset composition and ConPTY/WSL protocol; no Teleport network,
 * production profile, user certificate, session, LLM request or NPU job.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

const pluginDir = path.resolve(__dirname, '..');
const installation = process.argv[2] || 'D:\\program\\DeepSeek Harness';
const distro = process.argv[3] || 'Ubuntu-22.04';
const runtimeRoot = path.join(installation, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai');
const reportFile = path.join(pluginDir, '.test-output', 'v04-runtime.json');
const report = { kind: 'v04-local-runtime-and-synthetic-teleport', testedAt: new Date().toISOString(), checks: {}, phase: 'starting' };
report.limitations = [
  'Actual local tsh version --client and ssh --help only; no tsh status/login/network invocation or explicit user certificate read.',
  'Teleport SSH network is replaced by a real local ConPTY/WSL shell running the manager\'s exact fixed remote protocol. Successful remote Teleport/HPC authentication remains unverified.',
  'Expiry uses an accelerated 1200 ms minute. Shell process disappearance is checked in local WSL after terminal exit.',
  'Installed Cordis Loader, AgentPresetRegistry, prompt/tools and official local tool plugins are real. Both source bundle entries resolve locally without installation; the Host HTTP route registry is an isolated in-memory substitute.',
  'Only prompt assembly and tool schemas are tested. No Agent session, prompt, model request, tool execution or NPU/competition action is created.',
  'A second composition load injects a 100 ms delay immediately before the real Host apply function to test its tool-registration readiness barrier.',
];
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const installed = name => import(pathToFileURL(path.join(runtimeRoot, name, 'lib', 'index.js')).href);
const source = name => import(pathToFileURL(path.join(pluginDir, name)).href);

async function until(predicate, label, milliseconds = 20000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await pause(50);
  }
  throw Object.assign(new Error('Diagnostic condition did not complete.'), { code: label });
}

async function main() {
  assert.equal(process.platform, 'win32');
  assert.ok(process.versions.electron);
  report.runtime = { node: process.versions.node, electron: process.versions.electron };
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  const temporary = await fs.mkdtemp(path.join(pluginDir, '.test-output', 'v04-runtime-'));
  process.env.DSH_HOME = temporary;
  process.env.DSH_PROFILE_DIR = path.join(temporary, 'profile');
  process.env.DSH_PROFILE = 'zxh-v04-isolated-rehearsal';
  const fibers = [];
  const terminals = [];
  let manager;
  let presetLease;
  let childScope;
  let loader;
  try {
    const { Context } = await installed('cordis');
    const ctx = new Context();
    const activate = async (name, config) => {
      const module = await installed(name);
      const fiber = ctx.plugin(module.default || module, config);
      fibers.push(fiber);
      await fiber.await();
      return fiber;
    };
    await activate('dsh-subprocess-local');
    const subprocess = ctx.get('subprocess');
    assert.ok(subprocess);
    report.checks.officialSubprocessProviderLoaded = true;
    const run = async argv => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      let handle;
      try {
        handle = subprocess.spawn({ argv, cwd: temporary, env: {}, graceMs: 1000, signal: controller.signal,
          stdio: { stdin: 'ignore', stdout: { maxBytes: 65536 }, stderr: { maxBytes: 65536 } } });
        return { ...await handle.done, stdout: handle.collected.stdout.readFrom(0).text,
          stderr: handle.collected.stderr.readFrom(0).text };
      } finally {
        clearTimeout(timer);
        if (controller.signal.aborted && handle) await handle.terminate();
      }
    };

    report.phase = 'local-tsh-help-only';
    const tsh = await subprocess.resolveExecutable('tsh.exe') || path.win32.join(process.env.ProgramFiles || 'C:\\Program Files', 'Teleport Connect', 'resources', 'bin', 'tsh.exe');
    const version = await run([tsh, 'version', '--client']);
    assert.equal(version.exitCode, 0);
    assert.match(version.stdout + version.stderr, /Teleport v[\d.]+/);
    report.tshClientVersion = (version.stdout + version.stderr).trim().split(/[\r\n]/)[0];
    const help = await run([tsh, 'ssh', '--help']);
    assert.equal(help.exitCode, 0);
    const helpText = help.stdout + help.stderr;
    assert.match(helpText, /--(?:\[no-\]|no-)tty/);
    assert.match(helpText, /--(?:\[no-\]|no-)relogin/);
    assert.match(helpText, /--request-mode=[\s\S]{0,160}\boff\b/);
    report.checks.realTshClientVersionAndRequiredFlags = true;
    report.checks.noTshStatusLoginOrNetworkCommand = true;

    report.phase = 'real-pty-fixed-remote-protocol';
    const wsl = await subprocess.resolveExecutable('wsl.exe');
    let allocations = 0;
    const observed = {
      resolveExecutable: async name => { assert.equal(name, 'tsh.exe'); return tsh; },
      spawn: () => { throw Object.assign(new Error('Unexpected direct process.'), { code: 'unexpected_tsh_spawn' }); },
      async spawnTerminal(spec) {
        assert.deepEqual(spec.argv.slice(0, 6), [tsh, 'ssh', '--no-tty', '--no-relogin', '--request-mode=off', '--']);
        assert.match(spec.argv[6], /^fixture-user@synthetic-(?:ready|cancel|expiry)\.invalid$/);
        assert.equal(spec.argv.length, 8);
        assert.match(spec.argv[7], /^LC_ALL=C sh -c /);
        assert.ok(!spec.argv.some(value => /ControlMaster|-O check|-M|-S/.test(value)));
        allocations++;
        const fixture = { settled: false, pid: null, writes: [] };
        const prefix = 'stty -echo; printf "__ZXH_FIXTURE_PID__:%s\\n" "$$"; ';
        const gate = spec.argv[6].includes('synthetic-cancel') ? 'printf "Verification code: "; IFS= read -r response; ' : '';
        const actual = await subprocess.spawnTerminal({ ...spec,
          argv: [wsl, '-d', distro, '--exec', 'sh', '-c', prefix + gate + 'exec env ' + spec.argv[7]], cwd: temporary });
        fixture.handle = actual;
        terminals.push(fixture);
        actual.done.then(() => { fixture.settled = true; }, () => { fixture.settled = true; });
        let tail = '';
        const decoder = new TextDecoder();
        return {
          pid: actual.pid, done: actual.done,
          output: (async function* () {
            for await (const bytes of actual.output) {
              tail = (tail + (typeof bytes === 'string' ? bytes : decoder.decode(bytes, { stream: true }))).slice(-4096);
              const match = /__ZXH_FIXTURE_PID__:(\d+)/.exec(tail);
              if (match) fixture.pid = Number(match[1]);
              yield bytes;
            }
          })(),
          write(text) {
            assert.match(text, /^(?:ping|info|quit) [a-f0-9]{32}\r$/);
            fixture.writes.push(text.split(' ')[0]);
            return actual.write(text);
          },
          resize: (...args) => actual.resize(...args),
          terminate: () => actual.terminate(),
        };
      },
    };
    const { TshConnectionManager } = await source('lib/tsh-connection.js');
    manager = new TshConnectionManager({ subprocess: observed, pollIntervalMs: 10000,
      processTimeoutMs: 10000, infoTimeoutMs: 20000, authTimeoutMs: 20000, durationMinuteMs: 1200 });
    const profile = (id, host, duration = 0) => ({ id, name: 'Synthetic Teleport protocol', connectionType: 'tsh',
      host, username: 'fixture-user', connectTimeoutSeconds: 10, connectionDurationMinutes: duration });
    await manager.connect(profile('ready', 'synthetic-ready.invalid'));
    await until(() => manager.snapshot('ready').state === 'connected', 'fixed-protocol-ready');
    assert.equal((await manager.status('ready')).state, 'connected');
    const info = await manager.info('ready');
    assert.ok(info.info && info.infoCheckedAt && !info.infoError);
    await manager.connect(profile('ready', 'synthetic-ready.invalid'));
    assert.equal(allocations, 1);
    assert.ok(terminals[0].writes.includes('ping') && terminals[0].writes.includes('info'));
    assert.equal(manager.snapshot('ready').passwordAutoFillState, 'unavailable');
    report.checks.realPtyReadyPingInfoAndConnectionReuse = true;
    report.checks.fixedProtocolOnlyAndNoPasswordStore = true;
    await manager.disconnect('ready');
    assert.equal(manager.snapshot('ready').state, 'disconnected');
    assert.equal(manager.terminal('ready').output, '');
    assert.equal(terminals[0].settled, true);
    report.checks.disconnectAwaitsTerminalExitAndClearsOutput = true;

    await manager.connect(profile('cancel', 'synthetic-cancel.invalid'));
    await until(() => manager.snapshot('cancel').authPromptKind === 'otp', 'cancel-fixture-prompt');
    const cancelled = await manager.cancel('cancel');
    assert.equal(cancelled.state, 'disconnected');
    assert.equal(terminals[1].settled, true);
    report.checks.cancelDuringSyntheticAuthentication = true;
    await manager.connect(profile('expiry', 'synthetic-expiry.invalid', 1));
    await until(() => manager.snapshot('expiry').state === 'connected', 'expiry-fixture-ready');
    assert.ok(manager.snapshot('expiry').expiresAt);
    await until(() => manager.snapshot('expiry').state === 'disconnected', 'shortened-duration-expiry');
    assert.equal(terminals[2].settled, true);
    report.checks.durationExpiryClosesTerminal = true;
    await manager.dispose();
    manager = null;
    for (const terminal of terminals) {
      assert.ok(terminal.pid > 1);
      await until(async () => (await run([wsl, '-d', distro, '--exec', 'sh', '-c', '[ ! -d "/proc/$1" ]', 'zxh-fixture', String(terminal.pid)])).exitCode === 0,
        'local-fixture-shell-cleanup');
    }
    report.checks.localWslFixtureProcessesGone = true;

    report.phase = 'official-preset-composition';
    const { Loader, Group } = await installed('cordis-plugin-loader');
    const loaderFiber = ctx.plugin(Loader, { baseUrl: pathToFileURL(path.join(runtimeRoot, 'dsh-web-app', 'lib', 'index.js')).href });
    fibers.push(loaderFiber);
    await loaderFiber.await();
    loader = ctx.get('loader');
    loader.builtins.group = Group;
    await activate('dsh-system-prompt', { includeRuntimeContext: false });
    await activate('dsh-tools', { mode: 'native' });
    await activate('dsh-session-projection');
    await activate('dsh-session');
    await activate('dsh-llm'); // Empty adapter registry; no provider or request.
    await activate('dsh-token-meter');
    await activate('dsh-commands');
    await activate('dsh-fs-local', { cwd: temporary });
    await activate('dsh-working-directory', { defaultDirectory: temporary });
    await activate('dsh-shell-env', { dshHome: temporary });
    await activate('dsh-pwsh-local', { cwd: temporary });
    await activate('dsh-agent-preset-registry', { default: 'zxh-ascendc' });
    const workbenchToolNames = ['zxh_workbench_servers', 'zxh_workbench_connection'];
    const routes = new Map();
    ctx.provide('connection', { fetch: { register(route) {
      routes.set(route.path, route);
      return () => routes.delete(route.path);
    } } });
    const requireInstalled = createRequire(path.join(runtimeRoot, 'dsh-agent-preset-registry', 'lib', 'index.js'));
    const { load } = requireInstalled('js-yaml');
    const { entryListSchema } = await installed('cordis-plugin-include');
    const patch = load(await fs.readFile(path.join(pluginDir, 'cordis.patch.yml'), 'utf8'), { schema: entryListSchema });
    const presetRow = patch.flatMap(operation => operation.insert || []).find(row => row.id === 'preset-zxh-ascendc');
    assert.equal(presetRow?.config?.id, 'zxh-ascendc');
    // Source diagnostic uses the package's local entry rather than installing it.
    // All official names still resolve through the actual installed Loader.
    const rows = structuredClone(patch.flatMap(operation => operation.insert || []));
    const row = rows.find(plugin => plugin.id === 'preset-zxh-ascendc');
    const hostRow = rows.find(plugin => plugin.id === 'zxh-workbench');
    assert.equal(hostRow.name, 'dsh-plugin-zxh-workbench');
    hostRow.name = pathToFileURL(path.join(pluginDir, 'index.js')).href;
    const guidance = row.config.plugins.find(plugin => plugin.id === 'ascendc-guidance');
    assert.equal(guidance.name, 'dsh-plugin-zxh-workbench/agent');
    guidance.name = pathToFileURL(path.join(pluginDir, 'agent.js')).href;
    // Loader owns and mutates consumed rows during teardown; retain an
    // untouched configuration before the first load for the timing fixture.
    const delayedRows = structuredClone(rows);
    await loader.root.update(rows);
    await loader.await();
    assert.ok(routes.has('/api/zxh-workbench/action'));
    for (const name of workbenchToolNames) assert.ok(ctx.tools.get(name));
    report.checks.realHostAndPresetLoadedInActualPatchOrder = true;
    const presets = ctx.get('agentPresets');
    const listed = await presets.list();
    const active = listed.find(preset => preset.id === 'zxh-ascendc');
    if (active?.broken) report.compositionDiagnostic = active.broken;
    assert.ok(active && !active.broken, 'Preset must activate all enabled rows.');
    report.checks.realOfficialPresetRegistryAndCompositionLoader = true;
    report.checks.actualPatchYamlAndScopedSourceGuidanceMounted = true;
    const inventory = await presets.compositionInventory();
    assert.ok(inventory.find(preset => preset.id === 'zxh-ascendc').rows.filter(plugin => plugin.enabled === true).every(plugin => plugin.fiberState === 2));
    const inspected = presets.inspectCompositions();
    assert.deepEqual(inspected[0].leakedServices, []);
    report.checks.enabledPresetRowsActiveAndNoServiceLeak = true;
    presetLease = await presets.acquireScope('zxh-ascendc');
    const { createScope } = await installed('dsh-scope');
    const childKey = {};
    childScope = createScope(ctx, childKey);
    await presets.mount(childScope.ctx, 'zxh-ascendc');
    const scoped = await ctx.systemPrompt.assemble({ scope: childKey });
    const global = await ctx.systemPrompt.assemble();
    const knowledge = await fs.readFile(path.join(pluginDir, 'knowledge', 'ascendc.md'), 'utf8');
    assert.equal(scoped.sections.find(section => section.name === 'zxh:ascendc:instructions')?.text, knowledge);
    assert.ok(!global.sections.some(section => section.name === 'zxh:ascendc:instructions'));
    const visible = new Set(scoped.tools.map(tool => tool.name));
    report.scopedToolNames = [...visible].sort();
    for (const name of ['read', 'write', 'edit', 'glob', 'grep', 'pwsh']) assert.ok(visible.has(name), `Child Agent scope must retain ${name}.`);
    for (const name of workbenchToolNames) {
      assert.ok(!visible.has(name));
      assert.ok(global.tools.some(tool => tool.name === name));
    }
    assert.equal(ctx.sessions.store.size, 0);
    report.checks.publicKnowledgeScopedAndHostToolsExcluded = true;
    report.checks.officialLocalToolSchemasAvailable = true;
    report.checks.realChildAgentScopePreservesLocalTools = true;
    report.checks.noSessionOrPromptOrLlmRequest = true;
    await presetLease[Symbol.asyncDispose]();
    presetLease = null;
    await childScope.dispose();
    childScope = null;
    await loader.root.update([]);
    await loader.await();
    assert.deepEqual(await presets.list(), []);
    assert.equal(ctx.systemPrompt.layers.scoped.size, 0);
    assert.equal(ctx.tools.layers.scoped.size, 0);
    report.checks.presetUnregisterRemovesScopedContributions = true;

    report.phase = 'delayed-host-registration-barrier';
    for (const name of workbenchToolNames) assert.equal(ctx.tools.get(name), undefined);
    assert.equal(ctx.get('zxhWorkbenchHost'), undefined);
    const realHost = await source('index.js');
    loader.builtins['zxh-runtime-delayed-host'] = {
      ...realHost,
      async apply(hostContext) {
        report.timingFixture = { hostApplyDelayMs: 100,
          injection: 'Isolated Loader builtin wraps the actual Host apply; source and production profile are unchanged.' };
        await pause(100);
        await until(() => presets.definitions.get('zxh-ascendc')?.generation, 'delayed-preset-standing-tree');
        const tree = presets.definitions.get('zxh-ascendc').generation.mount.tree;
        const entries = [...tree.entries()];
        report.timingFixture.waitingRows = entries.map(entry => ({ id: entry.options.id, state: entry.fiber?.state }));
        const waitingGuidance = entries.find(entry => entry.options.name === guidance.name);
        assert.ok(waitingGuidance?.fiber);
        assert.ok(Object.keys(waitingGuidance.fiber.inject).includes('zxhWorkbenchHost'));
        assert.notEqual(waitingGuidance.fiber.state, 2);
        assert.equal(waitingGuidance.fiber.ctx.get('zxhWorkbenchHost'), undefined);
        for (const name of workbenchToolNames) assert.equal(hostContext.tools.get(name), undefined);
        report.timingFixture.guidanceWaitingForHostServiceObserved = true;
        await realHost.apply(hostContext);
      },
    };
    delayedRows.find(plugin => plugin.id === 'zxh-workbench').name = 'cordis:zxh-runtime-delayed-host';
    await loader.root.update(delayedRows);
    await loader.await();
    await until(async () => {
      const delayedPreset = (await presets.list()).find(preset => preset.id === 'zxh-ascendc');
      if (delayedPreset?.broken) report.delayedCompositionDiagnostic = delayedPreset.broken;
      return delayedPreset && !delayedPreset.broken;
    }, 'delayed-preset-eventual-activation');
    assert.equal(report.timingFixture?.guidanceWaitingForHostServiceObserved, true);
    const delayedChildKey = {};
    childScope = createScope(ctx, delayedChildKey);
    await presets.mount(childScope.ctx, 'zxh-ascendc');
    const delayedAssembly = await ctx.systemPrompt.assemble({ scope: delayedChildKey });
    const delayedNames = new Set(delayedAssembly.tools.map(tool => tool.name));
    for (const name of ['read', 'write', 'edit', 'glob', 'grep', 'pwsh']) assert.ok(delayedNames.has(name));
    for (const name of workbenchToolNames) {
      assert.ok(!delayedNames.has(name));
      assert.ok(ctx.tools.get(name));
    }
    assert.equal(delayedAssembly.sections.find(section => section.name === 'zxh:ascendc:instructions')?.text, knowledge);
    assert.equal(ctx.sessions.store.size, 0);
    report.checks.delayedHostWaitsThenRegistersChildScopeTools = true;
    await childScope.dispose();
    childScope = null;
    await loader.root.update([]);
    await loader.await();
    assert.deepEqual(await presets.list(), []);
    assert.equal(ctx.systemPrompt.layers.scoped.size, 0);
    assert.equal(ctx.tools.layers.scoped.size, 0);
    report.phase = 'complete';
    report.ok = true;
  } finally {
    if (presetLease) await presetLease[Symbol.asyncDispose]();
    if (childScope) await childScope.dispose();
    if (manager) await manager.dispose();
    for (const terminal of terminals) if (!terminal.settled) await terminal.handle.terminate();
    if (loader) { loader.root.stop(); await loader.await(); }
    for (const fiber of fibers.reverse()) await fiber.dispose();
    assert.ok(temporary.startsWith(path.join(pluginDir, '.test-output') + path.sep));
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

main().catch(error => {
  report.ok = false;
  report.failure = { code: typeof error.code === 'string' ? error.code : error.name || 'runtime_verification_failed', message: error.message };
  process.exitCode = 1;
}).finally(async () => {
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  await fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(process.exitCode || 0);
});
