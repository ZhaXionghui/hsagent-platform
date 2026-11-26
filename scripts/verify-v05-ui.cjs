/* Source-only visual fixture. Installed DSH React/ReactDOM and the actual
 * client.js render in local Chrome. Host services and HTTP data are synthetic.
 * No production DSH page, profile, credential, Agent or network is accessed.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');

const pluginDir = path.resolve(__dirname, '..');
const installation = process.argv[2] || 'D:\\program\\DeepSeek Harness';
const outputDir = path.join(pluginDir, '.test-output', 'v05-ui');
const reportPath = path.join(pluginDir, '.test-output', 'v05-ui.json');
const dependencies = path.join(process.env.USERPROFILE, '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules');
const report = {
  kind: 'actual-client-browser-synthetic-host', testedAt: new Date().toISOString(), checks: {},
  limitations: [
    'Actual client.js and installed DSH React/ReactDOM render in local headless Chrome.',
    'DSH slots, Fiber lifecycle, sidebar services, HTTP preferences/server data and session actions are synthetic fixtures.',
    'Screenshots demonstrate the fixture layout, not installation in the production DSH desktop. No actual SSH/Teleport authentication, Agent prompt or NPU task is run.',
  ],
};

function browserFixture(React, ReactDOMClient) {
  const h = React.createElement;
  let revision = 0;
  const listeners = new Set();
  const update = () => { revision++; for (const listener of listeners) listener(); };
  const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  const slots = new Map();
  const types = new Map();
  const localeListeners = new Set();
  const dictionaries = new Map();
  let locale = { active: 'zh', revision: 0 };
  let openTabs = [];
  const tabListeners = new Set();
  const occurrences = new Map();
  let nextTab = 0;
  const currentSession = 'visual-session-one';
  let view = 'workbench';
  let openedSession = null;
  const createdSessions = [];

  const slotKey = definition => `${definition.name}:${definition.key || definition.id || ''}`;
  const slotServices = {
    inject(_name, register) { return register(); },
    register(definition, component) {
      const key = slotKey(definition);
      if (slots.has(key)) throw new Error(`Duplicate fixture slot ${key}`);
      const entry = { definition, component };
      slots.set(key, entry); update();
      return () => { if (slots.get(key) === entry) { slots.delete(key); update(); } };
    },
  };
  const publishTabs = tabs => {
    openTabs = tabs;
    for (const listener of tabListeners) listener();
    update();
  };
  const makeOccurrence = record => {
    const controller = new AbortController();
    const actions = {
      close() {
        controller.abort(); occurrences.delete(record.tabId);
        publishTabs(openTabs.filter(item => item.tabId !== record.tabId));
      },
      bindCommands() { return () => {}; },
    };
    const occurrence = { record, controller, tab: { id: record.tabId, kind: record.kind, visible: true, signal: controller.signal, actions } };
    occurrences.set(record.tabId, occurrence);
    return occurrence;
  };
  const sidebar = {
    openTabs: { getSnapshot: () => openTabs, subscribe(listener) { tabListeners.add(listener); return () => tabListeners.delete(listener); } },
    openTab(kind) {
      if (![...types.values()].some(item => item.kind === kind && item.guide)) throw new Error('Fixture cannot open an unavailable sidebar type.');
      const existing = openTabs.find(item => item.sessionId === currentSession && item.kind === kind);
      if (existing) return;
      const record = { sessionId: currentSession, tabId: `fixture-tab-${++nextTab}`, kind, contentId: null };
      makeOccurrence(record); publishTabs([...openTabs, record]);
    },
  };
  const services = {
    slots: slotServices,
    locale: {
      register(namespace, dictionary) { dictionaries.set(namespace, dictionary); return () => dictionaries.delete(namespace); },
      bind(namespace) { return key => dictionaries.get(namespace)?.[locale.active]?.[key] || key; },
      getSnapshot: () => locale,
      subscribe(listener) { localeListeners.add(listener); return () => localeListeners.delete(listener); },
    },
    sidebarRight: sidebar,
    sidebarRightTabs: {
      register(definition) {
        if (types.has(definition.id)) throw new Error('Duplicate fixture sidebar type.');
        types.set(definition.id, definition); update();
        return () => { if (types.get(definition.id) === definition) { types.delete(definition.id); update(); } };
      },
    },
    sessions: { async create(options) { createdSessions.push(options); return `created-session-${createdSessions.length}`; } },
    uiWorkspace: { openSession(id) { openedSession = id; update(); } },
  };

  function context() {
    const effects = [];
    const children = new Set();
    let disposed = false;
    const ctx = {
      ...services,
      effect(register) {
        if (disposed) throw new Error('Fixture context is disposed.');
        const dispose = register();
        if (typeof dispose === 'function') effects.push(dispose);
        return dispose;
      },
      provide(name, value) { ctx[name] = value; return () => { delete ctx[name]; }; },
      get(name) { return ctx[name]; },
      inject(_required, apply) {
        const child = context(); children.add(child);
        try { apply(child.ctx); }
        catch (error) { child.error = error; throw error; }
        return { await: () => Promise.resolve(), dispose: () => child.dispose() };
      },
    };
    return { ctx, async dispose() {
      if (disposed) return;
      disposed = true;
      for (const child of [...children].reverse()) await child.dispose();
      for (const dispose of effects.reverse()) await dispose();
    } };
  }

  let loaded;
  window.__ModuleLoader__ = { load(definition) { loaded = definition; } };
  const rootContext = context();
  const load = () => new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.src = '/client.js';
    script.onload = resolve; script.onerror = reject; document.head.append(script);
  });

  function Harness() {
    React.useSyncExternalStore(subscribe, () => revision, () => revision);
    const body = slots.get('conversation.view:dsh-plugin-zxh-workbench');
    const entry = slots.get('conversation.session.header.utilities:zxh-workbench-entry');
    const rightBody = slots.get('sidebar.right.pane.tab:dsh-plugin-zxh-workbench');
    const currentTabs = openTabs.filter(item => item.sessionId === currentSession);
    const showSidebar = currentTabs.length && rightBody;
    return h('div', { className: 'fixture-shell' },
      h('div', { className: 'fixture-banner' }, '本地视觉夹具 · 合成数据 · 实际 ZXH Client'),
      h('div', { className: 'fixture-tabs' },
        ['Chat', 'Trajectory'].map(name => h('button', { key: name, type: 'button', onClick: () => { view = name; update(); } }, name)),
        h('button', { type: 'button', 'data-fixture-view': 'workbench', onClick: () => { view = 'workbench'; update(); } }, 'ZXH 工作台'),
        entry ? h(entry.component, { sessionId: currentSession }) : null,
      ),
      h('div', { className: `fixture-content${showSidebar ? ' with-sidebar' : ''}` },
        h('div', { className: 'fixture-main' }, view === 'workbench' && body
          ? h(body.component, { key: currentSession, sessionId: currentSession })
          : h('div', { className: 'fixture-chat' }, `${view} 视图夹具`)),
        showSidebar ? h('aside', { className: 'fixture-sidebar', 'data-fixture-sidebar': '' },
          h('div', { className: 'fixture-sidebar-label' }, '右侧栏'),
          currentTabs.map(record => {
            const occurrence = occurrences.get(record.tabId) || makeOccurrence(record);
            return h(rightBody.component, {
              key: record.tabId, sessionId: currentSession,
              useTabInfo: () => ({ tab: occurrence.tab, sidebar: { expanded: true }, panel: { id: 'fixture-right', isFloating: false } }),
            });
          })) : null,
      ),
    );
  }

  window.fixture = {
    getSnapshot: () => ({ openTabs, types: [...types.keys()], createdSessions, openedSession, reactVersion: React.version }),
    setTheme(theme) { document.documentElement.dataset.theme = theme; },
    setLocale(language) { locale = { active: language, revision: locale.revision + 1 }; for (const listener of localeListeners) listener(); update(); },
    switchView(next) { view = next; update(); },
    addColdTab() { publishTabs([...openTabs, { sessionId: 'cold-session', tabId: 'cold-tab', kind: 'zxh-workbench', contentId: null }]); },
    async dispose() { reactRoot.unmount(); await rootContext.dispose(); },
  };
  let reactRoot;
  load().then(() => {
    const plugin = loaded.factory(name => { if (name !== 'react') throw new Error(`Unexpected module ${name}`); return React; });
    plugin.apply(rootContext.ctx);
    reactRoot = ReactDOMClient.createRoot(document.getElementById('root'));
    reactRoot.render(h(Harness));
    window.fixture.ready = true;
  }).catch(error => { window.fixture.error = error.stack || String(error); });
}

const style = `
*{box-sizing:border-box}html,body,#root{height:100%;margin:0}body{font-family:Inter,"Segoe UI","Microsoft YaHei",sans-serif;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}button,input,select{font:inherit}button{cursor:pointer}
:root{--dsw-alias-label-primary:#20232d;--dsw-alias-label-secondary:#697182;--dsw-alias-label-tertiary:#8b94a5;--dsw-alias-label-primary-inverted:#fff;--dsw-alias-bg-base:#f4f6fa;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#eef1f7;--dsw-alias-border-l3:#dce2ec;--dsw-alias-brand-primary:#315cff;--dsw-alias-brand-text:#fff;--dsw-alias-button-primary-fill:#315cff;--dsw-alias-button-primary-hover:#2649d8;--dsw-alias-interactive-bg-hover:#eaf0ff;--dsw-alias-interactive-bg-hover-accent:#eaf0ff;--dsw-alias-interactive-bg-active:#e9efff;--dsw-alias-state-success-primary:#24704b;--dsw-alias-state-warn-primary:#956716;--dsw-alias-state-error-primary:#c13f4d}
:root[data-theme=dark]{--dsw-alias-label-primary:#e8ecf5;--dsw-alias-label-secondary:#a1adbf;--dsw-alias-label-tertiary:#8795aa;--dsw-alias-label-primary-inverted:#111722;--dsw-alias-bg-base:#111722;--dsw-alias-bg-layer-1:#1a2230;--dsw-alias-bg-layer-2:#222e3f;--dsw-alias-border-l3:#354257;--dsw-alias-brand-primary:#819dff;--dsw-alias-button-primary-fill:#819dff;--dsw-alias-button-primary-hover:#9ab0ff;--dsw-alias-interactive-bg-hover:#2b3c60;--dsw-alias-interactive-bg-hover-accent:#26385a;--dsw-alias-interactive-bg-active:#2b3c60;--dsw-alias-state-success-primary:#79cda5;--dsw-alias-state-warn-primary:#f1c16f;--dsw-alias-state-error-primary:#ff9aa7}
.fixture-shell{height:100%;display:flex;flex-direction:column}.fixture-banner{font-size:11px;padding:6px 16px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}.fixture-tabs{display:flex;gap:5px;align-items:center;padding:7px 12px;background:var(--dsw-alias-bg-layer-1);border-bottom:1px solid var(--dsw-alias-border-l3)}.fixture-tabs>button{background:transparent;color:inherit;border:0;padding:7px 11px;border-radius:7px}.fixture-tabs>button[data-fixture-view]{color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover)}.fixture-content{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr)}.fixture-content.with-sidebar{grid-template-columns:minmax(0,1fr) 400px}.fixture-main,.fixture-sidebar{min-height:0;min-width:0;overflow:hidden}.fixture-sidebar{display:flex;flex-direction:column;border-left:1px solid var(--dsw-alias-border-l3)}.fixture-sidebar-label{font-size:11px;padding:7px 14px;border-bottom:1px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary)}.fixture-sidebar>[data-zxh-workbench]{flex:1;min-height:0}.fixture-chat{padding:40px}.fixture-main>[data-zxh-workbench]{height:100%}
@media(max-width:700px){.fixture-content.with-sidebar{grid-template-columns:minmax(0,1fr)}.fixture-content.with-sidebar .fixture-sidebar{position:fixed;top:88px;right:0;bottom:0;width:min(400px,100%);background:var(--dsw-alias-bg-base);box-shadow:-8px 0 32px #0003}.fixture-banner{font-size:10px}}
`;

async function prepareAssets() {
  const frontend = path.join(installation, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist');
  const html = await fs.readFile(path.join(frontend, 'index.html'), 'utf8');
  const scriptName = /src="\.\/assets\/([^"]+\.js)"/.exec(html)?.[1];
  assert.ok(scriptName, 'Installed frontend script not found.');
  const source = await fs.readFile(path.join(frontend, 'assets', scriptName), 'utf8');
  const vendor = /from"\.\/([^"/]*vendor[^"/]*\.js)"/.exec(source)?.[1];
  const modules = /return\{react:(\w+),"react\/jsx-runtime":\w+,"react-dom":\w+,"react-dom\/client":(\w+)/.exec(source);
  assert.ok(vendor && modules, 'Installed static React module table not found.');
  const alias = modules[2];
  const definition = source.indexOf(`${alias}=oc(`);
  const cutoff = source.indexOf(';var ', definition) + 1;
  assert.ok(definition > 0 && cutoff > definition, 'Installed ReactDOM prefix boundary not found.');
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(path.join(outputDir, vendor), await fs.readFile(path.join(frontend, 'assets', vendor)));
  await fs.writeFile(path.join(outputDir, 'react-runtime.js'), `${source.slice(0, cutoff)}\nexport { ${modules[1]} as React, ${alias} as ReactDOMClient };\n`);
  await fs.writeFile(path.join(outputDir, 'fixture.js'), `import { React, ReactDOMClient } from './react-runtime.js';\n(${browserFixture.toString()})(React, ReactDOMClient);\n`);
  await fs.writeFile(path.join(outputDir, 'index.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ZXH v0.5 本地视觉验收</title><style>${style}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`);
  report.reactRuntimeSource = scriptName;
}

async function main() {
  assert.ok(process.versions.electron, 'Run with installed Electron and ELECTRON_RUN_AS_NODE=1 so app.asar is readable.');
  await prepareAssets();
  const { chromium } = require(path.join(dependencies, 'playwright'));
  const state = { sidebarEnabled: false, actions: [] };
  const servers = [{ id: 'synthetic-ssh', name: '演示服务器', host: 'login.example.edu', username: 'demo', port: 22, wslDistro: 'Ubuntu-22.04', connectionType: 'ssh', connectTimeoutSeconds: 15, connectionDurationMinutes: 0 }];
  const server = http.createServer(async (request, response) => {
    try {
      if (request.method === 'POST' && request.url === '/api/zxh-workbench/action') {
        let body = ''; for await (const chunk of request) { body += chunk; if (body.length > 16384) throw new Error('Fixture request too large.'); }
        const data = JSON.parse(body); state.actions.push(data.action);
        let value;
        if (data.action === 'preferences-get') value = { sidebarEnabled: state.sidebarEnabled };
        else if (data.action === 'preferences-save') { assert.equal(typeof data.sidebarEnabled, 'boolean'); state.sidebarEnabled = data.sidebarEnabled; value = { sidebarEnabled: state.sidebarEnabled }; }
        else if (data.action === 'list') value = { servers, connections: [], savedPasswords: [] };
        else value = { id: data.id, state: 'disconnected', message: '合成连接状态' };
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify({ ok: true, data: value })); return;
      }
      const name = request.url.split('?')[0] === '/' ? 'index.html' : request.url.split('?')[0].slice(1);
      if (!/^[\w.-]+$/.test(name)) throw new Error('Invalid fixture asset.');
      const target = name === 'client.js' ? path.join(pluginDir, name) : path.join(outputDir, name);
      const bytes = await fs.readFile(target);
      response.writeHead(200, { 'content-type': name.endsWith('.js') ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' }); response.end(bytes);
    } catch { response.writeHead(404); response.end('fixture unavailable'); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
    report.browserVersion = browser.version();
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.fixture?.ready || window.fixture?.error);
    assert.equal(await page.evaluate(() => window.fixture.error), undefined);
    await page.getByRole('switch').waitFor();
    await page.waitForFunction(() => !document.querySelector('input[type=checkbox]')?.disabled);
    const toggle = page.getByRole('switch');
    assert.equal(await toggle.isChecked(), false);
    assert.ok(await toggle.evaluate(element => element.getBoundingClientRect().width === 16 && element.getBoundingClientRect().height === 16 && element.closest('label').getBoundingClientRect().height <= 32), 'Preference switch must remain compact.');
    report.checks.preferenceSwitchIsCompact = true;
    await page.locator('[data-zxh-feature="servers"]').waitFor();
    await page.screenshot({ path: path.join(outputDir, 'desktop-light.png'), fullPage: true });
    report.checks.actualClientAndInstalledReactRendered = true;
    report.reactVersion = await page.evaluate(() => window.fixture.getSnapshot().reactVersion);
    await toggle.check();
    await page.waitForFunction(() => window.fixture.getSnapshot().types.length === 1);
    await page.reload();
    await page.getByRole('switch').waitFor();
    await page.waitForFunction(() => !document.querySelector('input[type=checkbox]')?.disabled && window.fixture.getSnapshot().types.length === 1);
    assert.equal(await toggle.isChecked(), true);
    report.checks.preferenceReloadRestoresEnabled = true;
    await page.getByRole('button', { name: /打开 ZXH 工作台|Open ZXH Workbench/ }).click();
    await page.locator('[data-fixture-sidebar]').waitFor();
    assert.equal(await page.locator('[data-zxh-workbench]').count(), 2);
    report.checks.mainAndSidebarRenderTogether = true;
    await page.locator('[data-fixture-sidebar]').getByRole('tab', { name: '服务器', exact: true }).click();
    await page.locator('[data-fixture-sidebar]').getByText('演示服务器', { exact: true }).waitFor();
    assert.equal(await page.locator('.fixture-main [data-zxh-feature="servers"]').count(), 1);
    assert.equal(await page.locator('.fixture-main').getByRole('tab', { name: '首页', exact: true }).getAttribute('aria-selected'), 'true');
    report.checks.surfacesKeepIndependentNavigation = true;
    await page.evaluate(() => window.fixture.setTheme('dark'));
    await page.screenshot({ path: path.join(outputDir, 'desktop-dark-with-sidebar.png'), fullPage: true });
    await toggle.uncheck();
    await page.waitForFunction(() => window.fixture.getSnapshot().openTabs.length === 0 && window.fixture.getSnapshot().types.length === 0);
    report.checks.sidebarToggleClosesOwnedOccurrence = true;
    await page.reload();
    await page.getByRole('switch').waitFor();
    await page.waitForFunction(() => !document.querySelector('input[type=checkbox]')?.disabled);
    assert.equal(await page.getByRole('switch').isChecked(), false);
    report.checks.preferenceReloadRestoresDisabled = true;
    await page.setViewportSize({ width: 440, height: 1000 });
    assert.ok(await page.getByRole('switch').evaluate(element => element.getBoundingClientRect().width === 16 && element.getBoundingClientRect().height === 16 && element.closest('label').getBoundingClientRect().height <= 32), 'Narrow preference label must stay readable.');
    await page.getByRole('tab', { name: '服务器', exact: true }).click();
    await page.getByText('演示服务器', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(outputDir, 'narrow-light-servers.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
    report.checks.narrowLayoutHasNoDocumentOverflow = true;
    await page.getByRole('tab', { name: '算子开发 Agent', exact: true }).click();
    await page.getByRole('button', { name: /创建算子开发会话/ }).click();
    await page.waitForFunction(() => window.fixture.getSnapshot().createdSessions.length === 1);
    const created = await page.evaluate(() => window.fixture.getSnapshot());
    assert.deepEqual(created.createdSessions, [{ agentPreset: 'zxh-ascendc' }]);
    assert.equal(created.openedSession, 'created-session-1');
    report.checks.independentAgentCreatesOnlyNewSessionStub = true;
    await page.evaluate(() => window.fixture.setTheme('dark'));
    await page.screenshot({ path: path.join(outputDir, 'narrow-dark-agent.png'), fullPage: true });
    assert.deepEqual(errors, []);
    report.checks.noBrowserRuntimeErrors = true;
    await page.evaluate(() => window.fixture.dispose());
    report.checks.pluginUiDisposes = true;
    report.ok = true;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { report.ok = false; report.error = error.message; process.exitCode = 1; }).finally(async () => {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
});
