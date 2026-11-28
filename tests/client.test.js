import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');

function clientHarness({ sidebarEnabled = false, savedTabs = [], sidebarServices = true, preferencesReadError } = {}) {
  let loaded;
  const calls = [];
  const preferenceCalls = [];
  const slots = new Map();
  const tabs = [];
  const disposers = [];
  const hooks = { effects: [], states: [], selected: 'overview' };
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.flat() } }),
    useState(initial) {
      const index = hooks.states.length;
      const record = { value: hooks.forcedStates?.has(index) ? hooks.forcedStates.get(index) : initial === 'overview' ? hooks.selected : typeof initial === 'function' ? initial() : initial };
      hooks.states.push(record);
      return [record.value, value => { record.value = typeof value === 'function' ? value(record.value) : value; }];
    },
    useEffect: effect => { hooks.effects.push(effect); },
    useRef: value => ({ current: value }),
    useCallback: callback => callback,
    useId: () => 'workbench-test',
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  };
  const activeLocale = { active: 'zh', revision: 0 };
  const dictionaries = {};
  let createSessionError;
  let preferencesError;
  let preferenceReadError = preferencesReadError;
  let preferenceGate;
  let openTabs = savedTabs;
  const openTabListeners = new Set();
  const children = [];
  const updateOpenTabs = values => { openTabs = values; for (const listener of openTabListeners) listener(); };
  function attachScope(scope, effects, fibers) {
    scope.effect = register => { const dispose = register(); if (typeof dispose === 'function') effects.push(dispose); };
    scope.inject = (services, apply) => {
      const childEffects = [];
      const childFibers = [];
      const child = Object.create(scope);
      attachScope(child, childEffects, childFibers);
      let stopped = false;
      let disposal;
      const fiber = {
        state: services.every(service => scope[service]) ? 2 : 0,
        children: childFibers,
        async await() { if (stopped) throw new Error('Fiber disposed'); },
        dispose() {
          if (disposal) return disposal;
          stopped = true; fiber.state = 3;
          const tasks = childFibers.map(value => value.dispose());
          for (const dispose of childEffects.reverse()) tasks.push(dispose());
          disposal = Promise.all(tasks);
          return disposal;
        },
      };
      fibers.push(fiber);
      if (fiber.state === 2) apply(child);
      return fiber;
    };
  }
  const ctx = {
    provide(name, value) { ctx[name] = value; return () => { delete ctx[name]; }; },
    locale: {
      register(namespace, dictionary) { dictionaries[namespace] = dictionary; return () => { delete dictionaries[namespace]; }; },
      bind: namespace => key => dictionaries[namespace][activeLocale.active][key] || key,
      getSnapshot: () => activeLocale,
      subscribe: () => () => {},
    },
    sidebarRight: sidebarServices ? {
      openTab: kind => calls.push({ openTab: kind }),
      openTabs: { getSnapshot: () => openTabs, subscribe(listener) { openTabListeners.add(listener); return () => openTabListeners.delete(listener); } },
    } : undefined,
    sessions: { async create(options) { calls.push({ createSession: { ...options } }); if (createSessionError) throw createSessionError; return 'operator-session'; } },
    uiWorkspace: { async openSession(id) { calls.push({ openSession: id }); } },
    sidebarRightTabs: sidebarServices ? { register(definition) {
      assert.ok(!tabs.some(value => value.id === definition.id), 'Duplicate sidebar type');
      tabs.push(definition); return () => { const index = tabs.indexOf(definition); if (index >= 0) tabs.splice(index, 1); };
    } } : undefined,
    slots: {
      inject: (_name, register) => register(),
      register(definition, component) {
        const registration = { definition, component };
        slots.set(definition.name, registration);
        return () => { if (slots.get(definition.name) === registration) slots.delete(definition.name); };
      },
    },
  };
  attachScope(ctx, disposers, children);
  let fetchResult = { ok: true, data: { servers: [], connections: [] } };
  let fetchGate;
  let inspectFetch;
  const context = {
    window: { __ModuleLoader__: { load(value) { loaded = value; } } },
    AbortController, setTimeout, clearTimeout,
    async fetch(url, options) {
      inspectFetch?.(url, options);
      const body = JSON.parse(options.body);
      if (body.action.startsWith('preferences-')) {
        preferenceCalls.push({ url, options, body });
        const savedValue = sidebarEnabled;
        const error = body.action === 'preferences-save' ? preferencesError : preferenceReadError;
        if (preferenceGate) await preferenceGate;
        if (error) return { ok: false, async json() { return { ok: false, error: typeof error === 'string' ? { message: error } : error }; } };
        if (body.action === 'preferences-save') sidebarEnabled = body.sidebarEnabled;
        return { ok: true, async json() { return { ok: true, data: { sidebarEnabled: body.action === 'preferences-save' ? sidebarEnabled : savedValue } }; } };
      }
      calls.push({ url, options, body });
      if (fetchGate) await fetchGate;
      return { ok: true, async json() { return fetchResult; } };
    },
  };
  vm.runInNewContext(source, context, { filename: 'client.js' });
  const plugin = loaded.factory(name => { assert.equal(name, 'react'); return React; });
  plugin.apply(ctx);
  return {
    ctx, hooks, slots, tabs, calls, loaded, preferenceCalls, children,
    setFetchResult: value => { fetchResult = value; },
    setLocale: value => { activeLocale.active = value; },
    setCreateSessionError: value => { createSessionError = value; },
    setPreferencesError: value => { preferencesError = value; },
    setPreferenceReadError: value => { preferenceReadError = value; },
    setPreferenceGate: value => { preferenceGate = value; },
    setFetchGate: value => { fetchGate = value; },
    setOpenTabs: updateOpenTabs,
    openTabs: () => openTabs,
    async settle() { for (let index = 0; index < 5; index++) await new Promise(resolve => setImmediate(resolve)); },
    inspectFetch: callback => { inspectFetch = callback; },
    dispose({ parentFirst = false } = {}) {
      const tasks = [];
      const disposeEffects = () => { for (const dispose of disposers.reverse()) tasks.push(dispose()); };
      if (parentFirst) disposeEffects();
      tasks.push(...children.map(value => value.dispose()));
      if (!parentFirst) disposeEffects();
      return Promise.all(tasks);
    },
    body({ surface = 'session', sessionId = 'session-one', visible = true, tab } = {}) {
      hooks.effects = []; hooks.states = [];
      const node = slots.get(surface === 'session' ? 'conversation.view' : 'sidebar.right.pane.tab').component({
        sessionId,
        useTabInfo: () => ({ tab: tab || { id: 'tab-one', visible, signal: new AbortController().signal, actions: { bindCommands: () => () => {}, close() {} } } }),
      });
      return node && typeof node.type === 'function' ? node.type(node.props) : node;
    },
  };
}

function elements(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []), ...(node.props?.children || []).flatMap(child => elements(child, predicate))];
}

test('client registers an owned session view with the optional sidebar disabled by default', async () => {
  const client = clientHarness();
  assert.equal(client.loaded.id, 'dsh-plugin-zxh-workbench');
  assert.deepEqual(Array.from(client.loaded.factory(() => ({ createElement() {} })).inject), ['slots', 'locale', 'sessions', 'uiWorkspace']);
  assert.equal(client.slots.get('conversation.view').definition.id, 'dsh-plugin-zxh-workbench');
  assert.equal(client.slots.get('conversation.view').definition.label(), 'ZXH 工作台');
  await client.settle();
  assert.equal(client.tabs.length, 0);
  assert.equal(client.slots.has('sidebar.right.pane.tab'), false);
  assert.equal(client.slots.has('conversation.session.header.utilities'), false);
  await client.dispose();
  assert.equal(client.tabs.length, 0);
  assert.equal(client.slots.size, 0);
  assert.equal(client.ctx.zxhWorkbench, undefined);
});

function sidebarToggle(client) {
  return elements(client.body(), node => Object.hasOwn(node.props || {}, 'data-zxh-sidebar-toggle'))[0];
}

async function setSidebar(client, enabled) {
  await sidebarToggle(client).props.onChange({ target: { checked: enabled } });
  await client.settle();
}

test('saved sidebar preference restores optional registrations without automatically opening a tab', async () => {
  const client = clientHarness({ sidebarEnabled: true });
  await client.settle();
  assert.equal(sidebarToggle(client).props.checked, true);
  assert.equal(client.tabs[0].kind, 'zxh-workbench');
  assert.equal(client.tabs[0].guide[0].id, 'workbench');
  assert.equal(client.slots.get('sidebar.right.pane.tab').definition.key, 'dsh-plugin-zxh-workbench');
  assert.ok(client.slots.has('conversation.session.header.utilities'));
  assert.ok(client.slots.has('conversation.view'));
  assert.equal(client.calls.length, 0);
  const wrapper = client.slots.get('conversation.session.header.utilities').component();
  const entry = wrapper.type(wrapper.props);
  elements(entry, node => node.type === 'button')[0].props.onClick();
  assert.deepEqual(client.calls, [{ openTab: 'zxh-workbench' }]);
  await client.dispose();
  assert.equal(client.tabs.length, 0);
  assert.equal(client.slots.size, 0);
});

test('saving preferences changes registrations only after success and survives a fresh client', async () => {
  const client = clientHarness();
  await client.settle();
  client.setPreferencesError('Unable to save interface preference.');
  await setSidebar(client, true);
  assert.equal(sidebarToggle(client).props.checked, false);
  assert.equal(client.tabs.length, 0);
  assert.ok(elements(client.body(), node => node.props?.role === 'alert').some(node => node.props.children.includes('Unable to save interface preference.')));
  client.setPreferencesError(undefined);
  await setSidebar(client, true);
  assert.equal(client.tabs.length, 1);
  assert.equal(sidebarToggle(client).props.checked, true);
  assert.deepEqual(client.preferenceCalls.map(call => call.body), [
    { action: 'preferences-get' }, { sidebarEnabled: true, action: 'preferences-save' }, { sidebarEnabled: true, action: 'preferences-save' },
  ]);
  await client.dispose();
  const restarted = clientHarness({ sidebarEnabled: true });
  await restarted.settle();
  assert.equal(restarted.tabs.length, 1);
  await restarted.dispose();
});

test('preferences read failure leaves the main view usable and can be retried', async () => {
  const client = clientHarness({ sidebarEnabled: true, preferencesReadError: 'Interface settings are unavailable.' });
  const loading = () => elements(client.body(), node => node.props?.role === 'status' && node.props.children.includes('正在读取界面设置…'));
  assert.equal(loading().length, 1);
  await client.settle();
  assert.equal(loading().length, 0);
  assert.equal(sidebarToggle(client).props.disabled, true);
  assert.equal(client.tabs.length, 0);
  assert.ok(client.slots.has('conversation.view'));
  assert.ok(elements(client.body(), node => node.props?.role === 'alert').some(node => node.props.children.includes('Interface settings are unavailable.')));
  client.setPreferenceReadError(undefined);
  let release;
  client.setPreferenceGate(new Promise(resolve => { release = resolve; }));
  const retry = elements(client.body(), node => node.type?.name === 'Button' && node.props.children.includes('重试读取设置'))[0];
  const pending = retry.props.onClick();
  assert.equal(loading().length, 1);
  assert.equal(elements(client.body(), node => node.props?.role === 'alert').length, 0);
  release(); await pending; await client.settle();
  assert.equal(loading().length, 0);
  assert.equal(sidebarToggle(client).props.disabled, false);
  assert.equal(client.tabs.length, 1);
  await client.dispose();
});

test('unsupported settings explain reloading the backend and recover after a successful retry', async () => {
  for (const locale of ['zh', 'en']) {
    const client = clientHarness({ preferencesReadError: { code: 'invalid_request', message: '不支持的操作或参数。' } });
    client.setLocale(locale);
    await client.settle();
    const alerts = () => elements(client.body(), node => node.props?.role === 'alert').flatMap(node => node.props.children).join(' ');
    const restartHint = locale === 'zh' ? /完整退出并重新打开 DeepSeek Harness/ : /Fully quit and reopen DeepSeek Harness/;
    assert.match(alerts(), restartHint);
    assert.doesNotMatch(alerts(), /不支持的操作或参数/);
    assert.equal(client.tabs.length, 0);
    assert.equal(sidebarToggle(client).props.disabled, true);
    client.setPreferenceReadError(undefined);
    const retryLabel = locale === 'zh' ? '重试读取设置' : 'Retry settings';
    const retry = elements(client.body(), node => node.type?.name === 'Button' && node.props.children.includes(retryLabel))[0];
    await retry.props.onClick(); await client.settle();
    assert.equal(alerts(), '');
    assert.equal(sidebarToggle(client).props.disabled, false);
    await setSidebar(client, true);
    client.setPreferencesError({ code: 'invalid_request', message: '不支持的操作或参数。' });
    await setSidebar(client, false);
    assert.match(alerts(), restartHint);
    assert.equal(sidebarToggle(client).props.checked, true);
    assert.equal(client.tabs.length, 1);
    client.setPreferencesError({ code: 'preferences_storage_unavailable', message: 'Unable to save interface preference.' });
    await setSidebar(client, false);
    assert.equal(alerts(), 'Unable to save interface preference.');
    await client.dispose();
  }
});

test('a delayed preferences retry cannot overwrite a newer saved sidebar choice', async () => {
  const client = clientHarness({ preferencesReadError: 'Temporary preference failure.' });
  await client.settle();
  client.setPreferenceReadError(undefined);
  let release;
  client.setPreferenceGate(new Promise(resolve => { release = resolve; }));
  const retry = elements(client.body(), node => node.type?.name === 'Button' && node.props.children.includes('重试读取设置'))[0];
  const slowRead = retry.props.onClick();
  client.setPreferenceGate(undefined);
  await retry.props.onClick(); await client.settle();
  await setSidebar(client, true);
  release(); await slowRead; await client.settle();
  assert.equal(sidebarToggle(client).props.checked, true);
  assert.equal(client.tabs[0].guide[0].id, 'workbench');
  await client.dispose();
});

test('main session view works without optional sidebar services', async () => {
  const client = clientHarness({ sidebarEnabled: true, sidebarServices: false });
  await client.settle();
  assert.ok(client.slots.has('conversation.view'));
  assert.equal(client.tabs.length, 0);
  const body = client.body({ sessionId: 'real-session' });
  assert.equal(body.props['data-zxh-session'], 'real-session');
  assert.equal(body.props['data-zxh-surface'], 'session');
  await client.dispose();
});

test('disabling closes captured occurrences and preserves the primary view and unrelated tabs', async () => {
  const savedTabs = [
    { sessionId: 'session-one', tabId: 'owned', kind: 'zxh-workbench' },
    { sessionId: 'session-one', tabId: 'file', kind: 'text' },
  ];
  const client = clientHarness({ sidebarEnabled: true, savedTabs });
  await client.settle();
  const controller = new AbortController();
  let closed = 0;
  const tab = { id: 'owned', visible: true, signal: controller.signal, actions: {
    bindCommands: () => () => {},
    close() { closed++; controller.abort(); client.setOpenTabs(savedTabs.slice(1)); },
  } };
  client.body({ surface: 'sidebar', tab }); client.hooks.effects[0]();
  await setSidebar(client, false);
  assert.equal(closed, 1);
  assert.deepEqual(client.openTabs(), savedTabs.slice(1));
  assert.equal(client.tabs.length, 0);
  assert.equal(client.slots.has('conversation.session.header.utilities'), false);
  assert.ok(client.slots.has('conversation.view'));
  await client.dispose();
});

test('plugin disposal closes owned occurrences under either parent-first or child-first teardown', async () => {
  for (const parentFirst of [true, false]) {
    const owned = { sessionId: 'session-one', tabId: 'owned', kind: 'zxh-workbench' };
    const unrelated = { sessionId: 'session-one', tabId: 'unrelated', kind: 'text' };
    const client = clientHarness({ sidebarEnabled: true, savedTabs: [owned, unrelated] });
    await client.settle();
    const controller = new AbortController();
    let closed = 0;
    client.body({ surface: 'sidebar', tab: {
      id: owned.tabId, visible: true, signal: controller.signal,
      actions: {
        bindCommands: () => () => {},
        close() { closed++; controller.abort(); client.setOpenTabs([unrelated]); },
      },
    } });
    client.hooks.effects[0]();
    await client.dispose({ parentFirst });
    assert.equal(closed, 1, parentFirst ? 'Parent-first cleanup retains its close action.' : 'Child-first cleanup retains its close action.');
    assert.deepEqual(client.openTabs(), [unrelated]);
    assert.equal(client.tabs.length, 0);
    assert.equal(client.slots.size, 0);
  }
});

test('cold saved tabs receive only a cleanup body and unregister after their own close action', async () => {
  const client = clientHarness({ savedTabs: [{ sessionId: 'cold-session', tabId: 'cold', kind: 'zxh-workbench' }] });
  await client.settle();
  assert.equal(client.tabs.length, 1);
  assert.equal(client.tabs[0].guide, undefined);
  assert.equal(client.slots.has('conversation.session.header.utilities'), false);
  client.hooks.effects = [];
  const result = client.slots.get('sidebar.right.pane.tab').component({ useTabInfo: () => ({ tab: {
    id: 'cold', signal: new AbortController().signal, actions: { close() { client.setOpenTabs([]); } },
  } }) });
  assert.equal(result, null);
  client.hooks.effects[0](); await client.settle();
  assert.equal(client.tabs.length, 0);
  assert.ok(client.slots.has('conversation.view'));
  await client.dispose();
});

test('a cleanup effect captured before re-enabling never closes a newly enabled sidebar', async () => {
  const client = clientHarness({ savedTabs: [{ sessionId: 'session-one', tabId: 'cold', kind: 'zxh-workbench' }] });
  await client.settle();
  let closed = 0;
  client.hooks.effects = [];
  client.slots.get('sidebar.right.pane.tab').component({ useTabInfo: () => ({ tab: {
    id: 'cold', signal: new AbortController().signal, actions: { close() { closed++; } },
  } }) });
  const staleCleanup = client.hooks.effects[0];
  await setSidebar(client, true);
  staleCleanup();
  assert.equal(closed, 0);
  assert.equal(client.tabs[0].guide[0].id, 'workbench');
  assert.equal(client.slots.get('sidebar.right.pane.tab').component.name, 'SidebarBody');
  await client.dispose();
});

test('rapid re-enabling waits for the previous registration fiber to finish disposal', async () => {
  const client = clientHarness({ sidebarEnabled: true });
  await client.settle();
  const registration = client.children[0].children[0];
  const dispose = registration.dispose.bind(registration);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  registration.dispose = async () => { await gate; return dispose(); };
  await setSidebar(client, false);
  assert.equal(client.tabs.length, 1, 'The old registration is still disposing.');
  await setSidebar(client, true);
  assert.equal(client.tabs.length, 1, 'A new type must not race the previous disposer.');
  release(); await client.settle();
  assert.equal(client.tabs.length, 1);
  assert.equal(client.tabs[0].guide[0].id, 'workbench');
  assert.equal(sidebarToggle(client).props.checked, true);
  await client.dispose();
});

test('undo with the same tab ID uses only the new occurrence signal and close action', async () => {
  const client = clientHarness({ sidebarEnabled: true, savedTabs: [{ sessionId: 'session-one', tabId: 'owned', kind: 'zxh-workbench' }] });
  await client.settle();
  const old = new AbortController(), current = new AbortController();
  let oldClosed = 0, currentClosed = 0;
  const actions = close => ({ close, bindCommands: () => () => {} });
  client.body({ surface: 'sidebar', tab: { id: 'owned', visible: true, signal: old.signal, actions: actions(() => { oldClosed++; }) } });
  client.hooks.effects[0]();
  client.body({ surface: 'sidebar', tab: { id: 'owned', visible: true, signal: current.signal, actions: actions(() => {
    currentClosed++; current.abort(); client.setOpenTabs([]);
  }) } });
  client.hooks.effects[0](); old.abort();
  await setSidebar(client, false);
  assert.equal(oldClosed, 0); assert.equal(currentClosed, 1);
  assert.equal(client.tabs.length, 0);
  await client.dispose();
});

test('released occurrence close is retried when its historical tab mounts', async () => {
  const client = clientHarness({ sidebarEnabled: true, savedTabs: [{ sessionId: 'old', tabId: 'released', kind: 'zxh-workbench' }] });
  await client.settle();
  let attempts = 0;
  client.body({ surface: 'sidebar', sessionId: 'old', tab: {
    id: 'released', visible: false, signal: new AbortController().signal,
    actions: { close() { attempts++; }, bindCommands: () => () => {} },
  } });
  client.hooks.effects[0]();
  await setSidebar(client, false);
  assert.equal(attempts, 1);
  assert.equal(client.tabs[0].guide, undefined);
  client.hooks.effects = [];
  client.slots.get('sidebar.right.pane.tab').component({ useTabInfo: () => ({ tab: {
    id: 'released', signal: new AbortController().signal,
    actions: { close() { attempts++; client.setOpenTabs([]); } },
  } }) });
  client.hooks.effects[0](); await client.settle();
  assert.equal(attempts, 2); assert.equal(client.tabs.length, 0);
  await client.dispose();
});

test('session and sidebar containers keep independent navigation and visibility with real session IDs', async () => {
  const client = clientHarness({ sidebarEnabled: true });
  await client.settle();
  const main = client.body({ sessionId: 'main-session' });
  const mainSelection = client.hooks.states[0];
  elements(main, node => node.props?.role === 'tab' && node.props.children.includes('服务器'))[0].props.onClick();
  const side = client.body({ surface: 'sidebar', sessionId: 'side-session', visible: false });
  assert.notEqual(client.hooks.states[0], mainSelection);
  assert.equal(mainSelection.value, 'servers'); assert.equal(client.hooks.states[0].value, 'overview');
  assert.equal(side.props['data-zxh-session'], 'side-session');
  assert.equal(side.props['data-zxh-surface'], 'sidebar');
  assert.equal(elements(side, node => Object.hasOwn(node.props || {}, 'data-zxh-sidebar-toggle')).length, 0);
  assert.equal(client.hooks.effects[2](), undefined, 'Hidden sidebar does not start server polling.');
  await client.dispose();
});

test('unmounting the session workbench aborts its polling request', async () => {
  const client = clientHarness();
  await client.settle();
  let finish;
  client.setFetchGate(new Promise(resolve => { finish = resolve; }));
  client.body();
  const cleanup = client.hooks.effects[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].options.signal.aborted, false);
  cleanup();
  assert.equal(client.calls[0].options.signal.aborted, true);
  finish(); await client.settle();
  await client.dispose();
});

test('module registry sorts extensions, rejects collisions and unregisters contributions', () => {
  const client = clientHarness();
  const registry = client.ctx.zxhWorkbench;
  let changed = 0;
  const unsubscribe = registry.subscribe(() => { changed++; });
  const remove = registry.registerModule({ id: 'reports', title: 'Reports', order: 20, component() {} });
  registry.registerModule({ id: 'files-next', title: 'Files', order: 10, component() {} });
  assert.deepEqual(Array.from(registry.getSnapshot(), item => item.id), ['files-next', 'reports']);
  assert.throws(() => registry.registerModule({ id: 'reports', title: 'Duplicate', component() {} }), /already registered/);
  assert.throws(() => registry.registerModule({ id: 'servers', title: 'Reserved', component() {} }), /Reserved/);
  assert.throws(() => registry.registerModule({ id: 'ascendc', title: 'Reserved', component() {} }), /Reserved/);
  remove(); remove();
  assert.equal(changed, 3);
  unsubscribe(); client.dispose();
});

test('home presents two independent feature cards with direct destinations in both languages', () => {
  const client = clientHarness();
  for (const [locale, serverTitle, agentTitle] of [
    ['zh', '服务器连接与管理', 'Ascend C 算子开发 Agent'],
    ['en', 'Server connection and management', 'Ascend C Operator Development Agent'],
  ]) {
    client.setLocale(locale);
    const overview = elements(client.body(), element => element.type?.name === 'Overview')[0];
    const page = overview.type(overview.props);
    const cards = elements(page, element => element.props?.['data-zxh-feature']);
    assert.deepEqual(cards.map(element => element.props['data-zxh-feature']), ['servers', 'ascendc']);
    const titles = elements(page, element => element.type === 'h3').flatMap(element => element.props.children);
    assert.deepEqual(titles, [serverTitle, agentTitle]);
    for (const [index, destination] of ['servers', 'ascendc'].entries()) {
      elements(cards[index], element => element.type?.name === 'Button')[0].props.onClick();
      assert.equal(client.hooks.states[0].value, destination);
    }
  }
  assert.equal(client.calls.length, 0);
  client.dispose();
});

test('Ascend C has its own navigation page without requiring or polling servers', async () => {
  const client = clientHarness();
  await client.settle();
  client.hooks.selected = 'ascendc';
  client.hooks.forcedStates = new Map([[3, 'Server access unavailable']]);
  const body = client.body();
  const selected = elements(body, element => element.props?.role === 'tab' && element.props['aria-selected']);
  assert.deepEqual(selected[0].props.children.filter(value => typeof value === 'string'), ['算子开发 Agent']);
  assert.equal(elements(body, element => element.type?.name === 'Servers').length, 0);
  assert.equal(elements(body, element => ['alert', 'status'].includes(element.props?.role)).length, 0);
  const poll = client.hooks.effects[1];
  assert.equal(poll(), undefined, 'Server polling is inactive on the operator page.');
  const agent = elements(body, element => element.type?.name === 'AscendC')[0];
  assert.ok(agent);
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const page = agent.type(agent.props);
  const directory = elements(page, element => element.type === 'input');
  assert.equal(directory.length, 1);
  assert.equal(directory[0].props.value, '');
  const text = elements(page, element => element.type === 'p').flatMap(element => element.props.children).join(' ');
  assert.match(text, /无需先连接服务器/);
  assert.match(text, /服务器凭据与本机路径不会自动加入会话/);
  assert.equal(client.calls.length, 0);
  client.dispose();
});

test('Ascend C creates a fresh preset session without a task, server data or implicit local path', async () => {
  const client = clientHarness();
  client.hooks.selected = 'ascendc';
  const agent = elements(client.body(), element => element.type?.name === 'AscendC')[0];
  client.hooks.states = [];
  const page = agent.type(agent.props);
  await elements(page, element => element.type?.name === 'Button')[0].props.onClick();
  assert.deepEqual(client.calls, [{ createSession: { agentPreset: 'zxh-ascendc' } }, { openSession: 'operator-session' }]);
  assert.equal(client.hooks.states[2].value, true);
  assert.ok(!client.calls.some(call => call.body || call.prompt || call.submit));
  client.dispose();
});

test('Ascend C accepts only an explicitly supplied local directory and reports session failures', async () => {
  const client = clientHarness();
  client.hooks.selected = 'ascendc';
  const agent = elements(client.body(), element => element.type?.name === 'AscendC')[0];
  client.hooks.states = [];
  const initial = agent.type(agent.props);
  elements(initial, element => element.type === 'input')[0].props.onChange({ target: { value: '  D:\\work\\my-operator  ' } });
  const directory = client.hooks.states[3].value;
  client.hooks.states = []; client.hooks.forcedStates = new Map([[3, directory]]);
  const page = agent.type(agent.props);
  client.setCreateSessionError(new Error('Selected directory is unavailable.'));
  await elements(page, element => element.type?.name === 'Button')[0].props.onClick();
  assert.deepEqual(client.calls, [{ createSession: { agentPreset: 'zxh-ascendc', cwd: 'D:\\work\\my-operator' } }]);
  assert.equal(client.hooks.states[0].value, false);
  assert.equal(client.hooks.states[1].value, 'Selected directory is unavailable.');
  assert.equal(client.hooks.states[2].value, false);
  client.dispose();
});

test('extension API uses the authenticated relative route and preserves failure codes and messages', async () => {
  const client = clientHarness();
  function Extension() {}
  client.ctx.zxhWorkbench.registerModule({ id: 'reports', title: 'Reports', component: Extension });
  client.hooks.selected = 'reports';
  const node = elements(client.body(), element => element.type === Extension)[0];
  assert.equal(node.props.sessionId, 'session-one');
  await node.props.api('list');
  assert.equal(client.calls[0].url, 'api/zxh-workbench/action');
  assert.equal(client.calls[0].options.credentials, 'same-origin');
  assert.equal(client.calls[0].options.cache, 'no-store');
  assert.deepEqual(client.calls[0].body, { action: 'list' });
  client.setFetchResult({ ok: false, error: { code: 'invalid_server', message: '服务器不存在。' } });
  await assert.rejects(node.props.api('status', { id: 'missing' }), { code: 'invalid_server', message: '服务器不存在。' });
  client.setFetchResult({ ok: false, error: { code: 'invalid_request', message: 'Invalid extension request.' } });
  await assert.rejects(node.props.api('unsupported'), { code: 'invalid_request', message: 'Invalid extension request.' });
  client.dispose();
});

test('failed attempts retain a read-only diagnostics panel and read final output once', async () => {
  const client = clientHarness();
  client.hooks.selected = 'servers';
  const serverNode = elements(client.body(), element => element.type?.name === 'Servers')[0];
  const connection = { id: 'cluster', attemptId: 'attempt-one', state: 'error', message: 'SSH 登录失败。' };
  const serverTree = serverNode.type({ data: {
    servers: [{ id: 'cluster', name: 'Cluster', host: 'cluster', port: 22, wslDistro: 'Ubuntu-22.04' }],
    connections: [connection], refresh() {},
  }, visible: true });
  const auth = elements(serverTree, element => element.type?.name === 'Authentication')[0];
  assert.ok(auth, 'An initial failed attempt must remain inspectable.');
  client.hooks.effects = []; client.hooks.states = [];
  const tree = auth.type(auth.props);
  assert.equal(elements(tree, element => element.type === 'form').length, 0);
  client.setFetchResult({ ok: true, data: { ...connection, output: '\u001b[31mHost key verification failed.\u001b[0m', cursor: 42 } });
  const cleanup = client.hooks.effects[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(client.calls.filter(call => call.body?.action === 'terminal').length, 1);
  assert.equal(client.hooks.states[0].value, 'Host key verification failed.');
  cleanup(); client.dispose();
});

test('connecting panels do not expose an authentication response form', () => {
  const client = clientHarness();
  client.hooks.selected = 'servers';
  const servers = elements(client.body(), element => element.type?.name === 'Servers')[0];
  const tree = servers.type({ data: { servers: [], connections: [{ id: 'cluster', attemptId: 'attempt', state: 'connecting' }], refresh() {} }, visible: true });
  const auth = elements(tree, element => element.type?.name === 'Authentication')[0];
  const panel = auth.type(auth.props);
  assert.equal(elements(panel, element => element.type === 'form').length, 0);
  client.dispose();
});

test('login cancellation stays available during pending connection startup', () => {
  const client = clientHarness();
  client.hooks.selected = 'servers';
  const servers = elements(client.body(), element => element.type?.name === 'Servers')[0];
  client.hooks.states = [];
  client.hooks.forcedStates = new Map([[2, 'cluster']]);
  const tree = servers.type({ data: {
    servers: [{ id: 'cluster', name: 'Cluster', host: 'cluster', wslDistro: 'Ubuntu-22.04' }],
    connections: [{ id: 'cluster', attemptId: 'attempt', state: 'connecting' }], refresh() {},
  }, visible: true });
  const cancel = elements(tree, element => element.type?.name === 'Button' && element.props.children.includes('取消登录'))[0];
  assert.ok(cancel);
  assert.notEqual(cancel.props.disabled, true);
  client.dispose();
});

test('authentication can send an empty Enter response and immediately clears its field', async () => {
  const client = clientHarness();
  client.hooks.selected = 'servers';
  const servers = elements(client.body(), element => element.type?.name === 'Servers')[0];
  const tree = servers.type({ data: { servers: [], connections: [{ id: 'cluster', attemptId: 'attempt', state: 'authentication_required' }], refresh() {} }, visible: true });
  const auth = elements(tree, element => element.type?.name === 'Authentication')[0];
  const panel = auth.type(auth.props);
  const input = elements(panel, element => element.type === 'input')[0];
  input.props.ref.current = { value: '' };
  const form = elements(panel, element => element.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(client.calls[0].body, { id: 'cluster', input: '', attemptId: 'attempt', action: 'respond' });
  assert.equal(input.props.ref.current.value, '');
  client.dispose();
});

function serversTree(client, {
  server = { id: 'cluster', name: 'Cluster', host: 'cluster', wslDistro: 'Ubuntu-22.04' },
  connection = { id: 'cluster', state: 'disconnected' }, editing, passwordEditing, passwordRemoving, savedPasswords, passwordStorageError, visible = true,
} = {}) {
  client.hooks.selected = 'servers';
  const servers = elements(client.body(), element => element.type?.name === 'Servers')[0];
  client.hooks.states = [];
  const forced = new Map();
  if (editing !== undefined) forced.set(0, editing);
  if (passwordEditing !== undefined) forced.set(6, passwordEditing);
  if (passwordRemoving !== undefined) forced.set(7, passwordRemoving);
  client.hooks.forcedStates = forced;
  return servers.type({ data: { servers: [server], connections: [connection], savedPasswords, passwordStorageError, refresh() {} }, visible });
}

test('profile form explains Windows key paths and distinguishes setup timeout from lifetime', async () => {
  const client = clientHarness();
  const tree = serversTree(client, { editing: null });
  const formNode = elements(tree, element => element.type?.name === 'ProfileForm')[0];
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const panel = formNode.type(formNode.props);
  const inputs = elements(panel, element => element.type === 'input');
  const timeout = inputs.find(element => element.props.name === 'connectTimeoutSeconds');
  const lifetime = inputs.find(element => element.props.name === 'connectionDurationMinutes');
  assert.deepEqual([timeout.props.value, timeout.props.type, timeout.props.min, timeout.props.max], [15, 'number', 1, 300]);
  assert.deepEqual([lifetime.props.value, lifetime.props.type, lifetime.props.min, lifetime.props.max], [0, 'number', 0, 10080]);
  const key = inputs.find(element => element.props.name === 'identityFile');
  assert.match(key.props.placeholder, /^C:\\Users\\/);
  const text = elements(panel, element => element.type === 'p').flatMap(element => element.props.children).join(' ');
  assert.match(text, /%USERPROFILE%/);
  assert.match(text, /~ 指 WSL 用户目录/);
  assert.match(text, /0 表示持续至手动断开/);
  assert.match(text, /独立的认证等待时间/);

  client.hooks.states = [];
  client.hooks.forcedStates = new Map([[0, {
    name: 'Aliyun', host: '192.0.2.10', port: '22', wslDistro: 'Ubuntu-22.04',
    identityFile: 'C:\\Users\\ZXH\\.ssh\\id_ed25519', connectTimeoutSeconds: '45', connectionDurationMinutes: '120',
  }]]);
  const filled = formNode.type(formNode.props);
  elements(filled, element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  const saved = client.calls.find(call => call.body?.action === 'save').body.server;
  assert.equal(saved.identityFile, 'C:\\Users\\ZXH\\.ssh\\id_ed25519');
  assert.equal(saved.port, 22);
  assert.equal(saved.connectTimeoutSeconds, 45);
  assert.equal(saved.connectionDurationMinutes, 120);
  client.dispose();
});

test('editing older profiles supplies backward-compatible connection time defaults', () => {
  const client = clientHarness();
  const oldProfile = { id: 'cluster', name: 'Legacy', host: 'cluster', port: 0, wslDistro: 'Ubuntu-22.04', identityFile: '~/.ssh/id_ed25519' };
  const tree = serversTree(client, { server: oldProfile, editing: oldProfile });
  const node = elements(tree, element => element.type?.name === 'ProfileForm')[0];
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const form = node.type(node.props);
  const inputs = elements(form, element => element.type === 'input');
  assert.equal(inputs.find(element => element.props.name === 'connectTimeoutSeconds').props.value, 15);
  assert.equal(inputs.find(element => element.props.name === 'connectionDurationMinutes').props.value, 0);
  assert.equal(inputs.find(element => element.props.name === 'identityFile').props.value, '~/.ssh/id_ed25519');
  assert.equal(elements(form, element => element.type === 'select')[0].props.value, 'ssh');
  client.dispose();
});

test('switching to local Teleport hides SSH fields and clears incompatible values on save', async () => {
  const client = clientHarness();
  const old = {
    id: 'cluster', name: 'NPU cluster', host: 'ascend-node-01', username: 'developer', connectionType: 'ssh',
    port: 2200, wslDistro: 'Ubuntu-22.04', identityFile: '~/.ssh/private_key', connectTimeoutSeconds: '45', connectionDurationMinutes: '90',
  };
  const formNode = elements(serversTree(client, { server: old, editing: old }), element => element.type?.name === 'ProfileForm')[0];
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const initial = formNode.type(formNode.props);
  elements(initial, element => element.type === 'select')[0].props.onChange({ target: { value: 'tsh' } });
  const next = client.hooks.states[0].value;
  client.hooks.states = []; client.hooks.forcedStates = new Map([[0, next]]);
  const teleport = formNode.type(formNode.props);
  const inputs = elements(teleport, element => element.type === 'input');
  assert.deepEqual(inputs.map(element => element.props.name), ['name', 'host', 'username', 'connectTimeoutSeconds', 'connectionDurationMinutes']);
  assert.match(inputs.find(element => element.props.name === 'host').props.placeholder, /ascend-dev-01/);
  const hint = elements(teleport, element => element.type === 'p').flatMap(element => element.props.children).join(' ');
  assert.match(hint, /Teleport Connect 或通过 tsh login 登录/);
  assert.match(hint, /不代为登录/);
  assert.match(hint, /Windows 本机/);
  assert.match(hint, /0 表示持续至手动断开/);
  elements(teleport, element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  const saved = client.calls.find(call => call.body?.action === 'save').body.server;
  assert.equal(saved.connectionType, 'tsh');
  assert.equal(saved.host, old.host);
  assert.equal(saved.username, old.username);
  assert.equal(saved.port, 22);
  assert.equal(saved.identityFile, '');
  assert.equal(saved.wslDistro, '');
  assert.equal(saved.connectTimeoutSeconds, 45);
  assert.equal(saved.connectionDurationMinutes, 90);
  client.dispose();
});

test('Teleport cards show their transport, hide saved passwords and retain the shared connection actions', async () => {
  const client = clientHarness();
  const server = { id: 'cluster', name: 'Teleport node', host: 'npu-01', username: 'developer', connectionType: 'tsh', port: 2200, wslDistro: 'Legacy-WSL' };
  const tree = serversTree(client, { server, savedPasswords: ['cluster'], passwordEditing: 'cluster', passwordRemoving: 'cluster' });
  const text = elements(tree, element => element.type === 'span').flatMap(element => element.props.children).join(' ');
  assert.match(text, /Teleport（本机 tsh）/);
  assert.match(text, /developer@npu-01/);
  assert.doesNotMatch(text, /2200|Legacy-WSL|密码已保存/);
  const buttons = elements(tree, element => element.type?.name === 'Button');
  assert.ok(!buttons.some(element => /保存登录密码|更新登录密码|删除已保存密码|确认删除密码/.test(element.props.children.join(' '))));
  assert.equal(elements(tree, element => element.type?.name === 'PasswordEditor').length, 0);
  buttons.find(element => element.props.children.includes('连接')).props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(client.calls[0].body, { id: 'cluster', action: 'connect' });
  const legacy = serversTree(client);
  assert.ok(elements(legacy, element => element.type === 'span').some(element => element.props.children.includes('WSL SSH')));
  client.dispose();
});

test('connected cards show actual server information, units and connection dates', async () => {
  const client = clientHarness();
  const connectedAt = '2026-10-29T12:00:00.000Z';
  const expiresAt = '2026-10-29T13:00:00.000Z';
  const connection = {
    id: 'cluster', state: 'connected', connectedAt, expiresAt, infoCheckedAt: connectedAt,
    info: {
      hostname: 'compute-01', os: 'Ubuntu 22.04', kernel: '6.8.0', architecture: 'x86_64', username: 'root', cpuCount: 8,
      memoryTotalBytes: 8 * 1024 ** 3, memoryAvailableBytes: 3.5 * 1024 ** 3,
      diskTotalBytes: 100 * 1024 ** 3, diskAvailableBytes: 40 * 1024 ** 3, uptimeSeconds: 90061,
    },
  };
  const tree = serversTree(client, { connection });
  const times = elements(tree, element => element.type === 'span').flatMap(element => element.props.children).join(' ');
  assert.ok(times.includes(`建立时间 · ${new Date(connectedAt).toLocaleString()}`));
  assert.ok(times.includes(`到期时间 · ${new Date(expiresAt).toLocaleString()}`));
  const node = elements(tree, element => element.type?.name === 'BasicInfo')[0];
  const panel = node.type(node.props);
  const values = elements(panel, element => element.type === 'dd').flatMap(element => element.props.children);
  for (const expected of ['compute-01', 'Ubuntu 22.04', '6.8.0', 'x86_64', 'root', '8', '3.5 GiB / 8 GiB', '40 GiB / 100 GiB', '1天 1小时 1分钟']) assert.ok(values.includes(expected), expected);
  const refresh = elements(tree, element => element.type?.name === 'Button' && element.props.children.includes('刷新信息'))[0];
  assert.notEqual(refresh.props.disabled, true);
  await refresh.props.onClick();
  assert.deepEqual(client.calls[0].body, { id: 'cluster', action: 'info' });
  client.dispose();
});

test('missing server information stays unavailable without fabricated values or disconnecting the card', () => {
  const client = clientHarness();
  const tree = serversTree(client, { connection: { id: 'cluster', state: 'connected', connectedAt: 'invalid', expiresAt: null, info: { memoryAvailableBytes: 0, uptimeSeconds: 0 }, infoError: '信息读取超时。' } });
  const spans = elements(tree, element => element.type === 'span').flatMap(element => element.props.children);
  assert.ok(spans.includes('建立时间 · --'));
  assert.ok(spans.includes('到期时间 · 手动断开'));
  assert.ok(spans.includes('已连接'));
  const node = elements(tree, element => element.type?.name === 'BasicInfo')[0];
  const panel = node.type(node.props);
  const values = elements(panel, element => element.type === 'dd').flatMap(element => element.props.children);
  assert.ok(values.includes('--'));
  assert.ok(values.includes('0 B / --'));
  assert.ok(values.includes('-- / --'));
  assert.ok(values.includes('0秒'));
  assert.equal(elements(panel, element => element.props?.role === 'alert')[0].props.children[0], '信息读取超时。');

  const disconnected = serversTree(client);
  assert.equal(elements(disconnected, element => element.type?.name === 'BasicInfo').length, 0);
  assert.equal(elements(disconnected, element => element.type?.name === 'Button' && element.props.children.includes('刷新信息'))[0].props.disabled, true);
  client.dispose();
});

test('safe saved-password metadata displays status and an unhydrated separate editor', () => {
  const client = clientHarness();
  const tree = serversTree(client, { savedPasswords: ['cluster'], passwordEditing: 'cluster' });
  assert.ok(elements(tree, element => element.type === 'span').some(element => element.props.children.includes('密码已保存')));
  assert.ok(elements(tree, element => element.type?.name === 'Button').some(element => element.props.children.includes('更新登录密码')));
  const editor = elements(tree, element => element.type?.name === 'PasswordEditor')[0];
  assert.equal(editor.props.id, 'cluster');
  assert.equal(Object.hasOwn(editor.props, 'password'), false);
  client.hooks.effects = []; client.hooks.states = []; client.hooks.forcedStates = undefined;
  const panel = editor.type(editor.props);
  const input = elements(panel, element => element.type === 'input')[0];
  assert.equal(input.props.type, 'password');
  assert.equal(Object.hasOwn(input.props, 'value'), false);
  assert.equal(Object.hasOwn(input.props, 'defaultValue'), false);
  assert.equal(input.props.ref.current, null);
  assert.equal(elements(tree, element => element.type?.name === 'ProfileForm').length, 0);
  assert.equal(client.calls.length, 0, 'Displaying saved status must not request decrypted credentials.');
  const text = elements(panel, element => element.type === 'p').flatMap(element => element.props.children).join(' ');
  assert.match(text, /当前 Windows 用户加密保存/);
  assert.match(text, /请勿在这里保存 OTP/);
  client.dispose();
});

test('saving a password clears its uncontrolled input before the UI-only request', async () => {
  const client = clientHarness();
  const tree = serversTree(client, { passwordEditing: 'cluster' });
  const editor = elements(tree, element => element.type?.name === 'PasswordEditor')[0];
  client.hooks.effects = []; client.hooks.states = []; client.hooks.forcedStates = undefined;
  const panel = editor.type(editor.props);
  const input = elements(panel, element => element.type === 'input')[0];
  const synthetic = '  synthetic-long-term-password  ';
  input.props.ref.current = { value: synthetic };
  client.inspectFetch((_url, options) => {
    if (JSON.parse(options.body).action === 'password-save') assert.equal(input.props.ref.current.value, '');
  });
  await elements(panel, element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(client.calls[0].body, { id: 'cluster', password: synthetic, action: 'password-save' });
  assert.equal(input.props.ref.current.value, '');
  assert.ok(!client.hooks.states.some(record => record.value === synthetic));
  assert.ok(!client.calls.some(call => call.body?.action === 'save'), 'Secrets must not travel in a server profile.');
  client.dispose();
});

test('empty password update makes no request and keeps saved metadata intact', async () => {
  const client = clientHarness();
  const tree = serversTree(client, { savedPasswords: ['cluster'], passwordEditing: 'cluster' });
  const editor = elements(tree, element => element.type?.name === 'PasswordEditor')[0];
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const panel = editor.type(editor.props);
  elements(panel, element => element.type === 'input')[0].props.ref.current = { value: '' };
  await elements(panel, element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  assert.equal(client.calls.length, 0);
  assert.match(client.hooks.states[0].value, /留空不会更改已保存密码/);
  assert.ok(elements(tree, element => element.type === 'span').some(element => element.props.children.includes('密码已保存')));
  client.dispose();
});

test('password editor clears transient input on cancel and hide without saving', () => {
  const client = clientHarness();
  const editor = elements(serversTree(client, { passwordEditing: 'cluster' }), element => element.type?.name === 'PasswordEditor')[0];
  client.hooks.effects = []; client.hooks.states = []; client.hooks.forcedStates = undefined;
  const panel = editor.type(editor.props);
  const input = elements(panel, element => element.type === 'input')[0];
  input.props.ref.current = { value: 'temporary-entry' };
  const cleanup = client.hooks.effects[0]();
  elements(panel, element => element.type?.name === 'Button' && element.props.children.includes('取消'))[0].props.onClick();
  assert.equal(input.props.ref.current.value, '');
  input.props.ref.current.value = 'another-entry';
  cleanup();
  assert.equal(input.props.ref.current.value, '');
  assert.equal(client.calls.length, 0);
  client.dispose();
});

test('forgetting a password uses its own action and never deletes the server', async () => {
  const client = clientHarness();
  const tree = serversTree(client, { savedPasswords: ['cluster'], passwordRemoving: 'cluster' });
  const confirm = elements(tree, element => element.type?.name === 'Button' && element.props.children.includes('确认删除密码'))[0];
  await confirm.props.onClick();
  assert.deepEqual(client.calls[0].body, { id: 'cluster', action: 'password-remove' });
  assert.ok(!client.calls.some(call => call.body?.action === 'remove'));
  assert.ok(!client.calls.some(call => Object.hasOwn(call.body || {}, 'password')));
  client.dispose();
});

test('OTP after password autofill remains a manual response and is never saved', async () => {
  const client = clientHarness();
  const tree = serversTree(client, { savedPasswords: ['cluster'], connection: {
    id: 'cluster', attemptId: 'attempt-otp', state: 'authentication_required', authPromptKind: 'otp', passwordAutoFillState: 'filled',
  } });
  const auth = elements(tree, element => element.type?.name === 'Authentication')[0];
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const panel = auth.type(auth.props);
  const input = elements(panel, element => element.type === 'input')[0];
  assert.equal(input.props.placeholder, '输入本次动态口令');
  assert.ok(elements(panel, element => element.type === 'span').some(element => element.props.children.includes('动态 OTP')));
  const notice = elements(panel, element => element.props?.role === 'status')[0];
  assert.match(notice.props.children[0], /已自动填充保存的密码/);
  assert.match(notice.props.children[0], /OTP 不会保存/);
  input.props.ref.current = { value: '654321' };
  await elements(panel, element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  assert.deepEqual(client.calls[0].body, { id: 'cluster', input: '654321', attemptId: 'attempt-otp', action: 'respond' });
  assert.equal(input.props.ref.current.value, '');
  assert.ok(!client.calls.some(call => call.body?.action === 'password-save'));
  client.dispose();
});

test('filled password waits for the next prompt while failed autofill allows manual recovery', () => {
  const client = clientHarness();
  const connection = { id: 'cluster', attemptId: 'attempt-password', state: 'authentication_required', authPromptKind: 'password', passwordAutoFillState: 'filled' };
  const auth = elements(serversTree(client, { connection }), element => element.type?.name === 'Authentication')[0];
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const waiting = auth.type(auth.props);
  assert.equal(elements(waiting, element => element.type === 'form').length, 0);
  assert.match(elements(waiting, element => element.props?.role === 'status')[0].props.children[0], /等待服务器的下一步认证提示/);
  client.hooks.states = [];
  const failed = auth.type({ ...auth.props, passwordAutoFillState: 'failed' });
  assert.equal(elements(failed, element => element.type === 'form').length, 1);
  assert.match(elements(failed, element => element.props?.role === 'status')[0].props.children[0], /不会自动反复重试/);
  client.dispose();
});

test('mac-ssh and linux-ssh are selectable and do not offer saved passwords', async () => {
  const client = clientHarness();
  const formNode = elements(serversTree(client, { editing: null }), element => element.type?.name === 'ProfileForm')[0];
  client.hooks.states = []; client.hooks.forcedStates = undefined;
  const panel = formNode.type(formNode.props);
  const options = elements(panel, element => element.type === 'option');
  assert.deepEqual(options.map(element => element.props.value), ['ssh', 'mac-ssh', 'linux-ssh', 'tsh']);
  assert.deepEqual(options.map(element => element.props.children[0]), ['WSL SSH', 'macOS SSH', 'Linux SSH', 'Teleport（本机 tsh）']);
  elements(panel, element => element.type === 'select')[0].props.onChange({ target: { value: 'linux-ssh' } });
  const next = { ...client.hooks.states[0].value, name: 'Edge', host: 'edge.example', username: 'ada', identityFile: '~/.ssh/id_ed25519', connectTimeoutSeconds: '20' };
  client.hooks.states = [];
  client.hooks.forcedStates = new Map([[0, next]]);
  const linux = formNode.type(formNode.props);
  const names = elements(linux, element => element.type === 'input').map(element => element.props.name);
  assert.equal(names.includes('wslDistro'), false);
  assert.equal(names.includes('identityFile'), true);
  assert.match(elements(linux, element => element.props?.name === 'identityFile')[0].props.placeholder, /~\/\.ssh\/id_ed25519/);
  assert.match(elements(linux, element => element.type === 'p').flatMap(element => element.props.children).join(' '), /\/usr\/bin\/ssh/);
  elements(linux, element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  const saved = client.calls.find(call => call.body?.action === 'save').body.server;
  assert.equal(saved.connectionType, 'linux-ssh');
  assert.equal(saved.identityFile, '~/.ssh/id_ed25519');
  assert.equal(saved.wslDistro, '');
  assert.equal(saved.port, 22);
  assert.equal(Object.hasOwn(saved, 'password'), false);

  const server = { id: 'cluster', name: 'Mac', host: 'mac.example', username: 'ada', connectionType: 'mac-ssh', port: 22, identityFile: '~/.ssh/id_ed25519' };
  client.hooks.forcedStates = undefined;
  const card = serversTree(client, { server, savedPasswords: ['cluster'], passwordEditing: 'cluster' });
  const text = elements(card, element => element.type === 'span').flatMap(element => element.props.children).join(' ');
  assert.match(text, /macOS SSH/);
  assert.match(text, /系统 OpenSSH/);
  assert.equal(elements(card, element => element.type?.name === 'PasswordEditor').length, 0);
  assert.ok(!elements(card, element => element.type?.name === 'Button').some(element => /保存登录密码|更新登录密码/.test([].concat(element.props.children).join(''))));
  client.dispose();
});

test('older list responses remain usable and storage failures stay visible', () => {
  const client = clientHarness();
  const legacy = serversTree(client);
  assert.ok(elements(legacy, element => element.type?.name === 'Button').some(element => element.props.children.includes('保存登录密码')));
  assert.equal(elements(legacy, element => element.type === 'span').some(element => element.props.children.includes('密码已保存')), false);
  const unavailable = serversTree(client, { passwordStorageError: '密码存储暂不可用。' });
  assert.ok(elements(unavailable, element => element.props?.role === 'alert').some(element => element.props.children.includes('密码存储暂不可用。')));
  client.dispose();
});
