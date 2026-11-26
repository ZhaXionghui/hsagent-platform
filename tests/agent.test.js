import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { apply, inject, name } from '../agent.js';

const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

function scopedContext() {
  const effects = [];
  const sections = new Set();
  const restrictions = new Set();
  return {
    effects, sections, restrictions,
    ctx: {
      effect: effect => effects.push(effect()),
      systemPrompt: { section: value => { sections.add(value); return () => sections.delete(value); } },
      tools: { restrict: value => { restrictions.add(value); return () => restrictions.delete(value); } },
    },
  };
}

test('guidance registers literal scoped knowledge and excludes only workbench connection tools with disposal', async () => {
  assert.equal(name, 'zxh-ascendc-guidance');
  assert.deepEqual(inject, ['systemPrompt', 'tools', 'zxhWorkbenchHost']);
  const scope = scopedContext();
  apply(scope.ctx);
  assert.equal(scope.effects.length, 2);
  assert.deepEqual([...scope.sections], [{
    name: 'zxh:ascendc:instructions', order: 300,
    text: await read('knowledge/ascendc.md'), interpolate: false,
  }]);
  assert.deepEqual([...scope.restrictions], [{ deny: ['zxh_workbench_servers', 'zxh_workbench_connection'] }]);
  for (const dispose of [...scope.effects].reverse()) {
    assert.equal(typeof dispose, 'function');
    dispose();
  }
  assert.equal(scope.sections.size, 0);
  assert.equal(scope.restrictions.size, 0);
});

test('unloading one scoped instance leaves another instance registered', () => {
  const first = scopedContext();
  const second = scopedContext();
  apply(first.ctx);
  apply(second.ctx);
  for (const dispose of first.effects) dispose();
  assert.equal(first.sections.size, 0);
  assert.equal(first.restrictions.size, 0);
  assert.equal(second.sections.size, 1);
  assert.equal(second.restrictions.size, 1);
  for (const dispose of second.effects) dispose();
});

test('distributed knowledge is self-contained and carries no private paths or credential material', async () => {
  const knowledge = await read('knowledge/ascendc.md');
  assert.ok(knowledge.length > 1000);
  assert.ok(!/[A-Z]:[\\/]|(?:^|\s)\/(?:home|Users)\//im.test(knowledge), 'Local absolute path');
  assert.ok(!/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(knowledge), 'IPv4 address');
  assert.ok(!/-----BEGIN [^-]*PRIVATE KEY-----|\b(?:ssh-rsa|ssh-ed25519)\s+[A-Za-z0-9+/]+/i.test(knowledge), 'SSH material');
  assert.ok(!/\b(?:password|passwd|api[_-]?key|access[_-]?token|authorization|cookie)\s*[:=]\s*\S+/i.test(knowledge), 'Credential assignment');
  for (const term of ['L0 编程模型', 'L1 模式映射', 'L2 执行约束', 'L3 分块策略', 'L4 API 依据', 'L5 范例与反例',
    'sourceSha256', 'binarySha256', 'inputHashes', 'environmentRef', 'evidenceId', '单假设迭代', '同卡、同输入',
    '代码生成不等于硬件通过', '用户说停止时', '不按完整评测元组逐点特判']) {
    assert.ok(knowledge.includes(term), `Missing knowledge boundary: ${term}`);
  }
});

test('guidance waits for host registration without reading connections, executing processes or calling a model', async () => {
  const scope = scopedContext();
  Object.defineProperty(scope.ctx, 'zxhWorkbenchHost', {
    get() { throw new Error('Guidance must not read the connection service'); },
  });
  apply(scope.ctx);
  for (const dispose of scope.effects) dispose();
  const source = await read('agent.js');
  assert.deepEqual([...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1]), ['node:fs']);
  assert.ok(!/\b(?:fetch|spawn|exec|require|import|connect|generate|chat)\s*\(/.test(source));
  assert.equal([...source.matchAll(/ctx\.([A-Za-z]+)\./g)].map(match => match[1]).join(','), 'systemPrompt,tools');
});

test('bundle keeps workbench at root and places guidance and shell tools only inside the independent preset', async () => {
  const patch = await read('cordis.patch.yml');
  const rootIds = [...patch.matchAll(/^    - id: (.+)$/gm)].map(match => match[1].trim());
  assert.deepEqual(rootIds, ['zxh-workbench', 'preset-zxh-ascendc']);
  const [workbench, preset] = patch.split('    - id: preset-zxh-ascendc');
  assert.match(workbench, /^      name: dsh-plugin-zxh-workbench\r?\n      config: \{\}/m);
  assert.ok(!/guidance|tool-fs|tool-pwsh|tool-bash|agent-preset/.test(workbench));
  assert.match(preset, /^      name: '@deepseek-ai\/dsh-agent-preset'\r?\n      config:\r?\n        id: zxh-ascendc\r?\n        name: Ascend C 算子开发/m);
  assert.match(preset, /^        order: 40\r?\n        plugins:/m);
  const scopedIds = [...preset.matchAll(/^          - id: (.+)$/gm)].map(match => match[1].trim());
  assert.deepEqual(scopedIds, ['persona', 'ascendc-guidance', 'agent-instructions', 'tool-fs', 'tool-fs-search', 'tool-pwsh', 'tool-bash', 'compaction']);
  const scopedBlocks = preset.split(/^          - id: /m).slice(1);
  const plugin = id => scopedBlocks.find(block => block.split(/\r?\n/, 1)[0] === id);
  assert.match(plugin('persona'), /name: '@deepseek-ai\/dsh-persona'[\s\S]*prefix: .*中文/);
  assert.match(plugin('ascendc-guidance'), /^ascendc-guidance\r?\n            name: dsh-plugin-zxh-workbench\/agent\s*$/);
  assert.match(plugin('agent-instructions'), /name: '@deepseek-ai\/dsh-agent-instructions'[\s\S]*maxBytes: 65536/);
  assert.match(plugin('tool-fs'), /name: '@deepseek-ai\/dsh-tool-fs'/);
  assert.match(plugin('tool-fs-search'), /name: '@deepseek-ai\/dsh-tool-fs-search'[\s\S]*sampleOverCapGlobResults: false/);
  assert.match(plugin('tool-pwsh'), /name: '@deepseek-ai\/dsh-tool-pwsh'[\s\S]*disabled: !!js process.platform !== 'win32'/);
  assert.match(plugin('tool-bash'), /name: '@deepseek-ai\/dsh-tool-bash'[\s\S]*disabled: !!js process.platform === 'win32'/);
  assert.match(plugin('compaction'), /name: cordis:group\r?\n            group: true\r?\n            isolate:\r?\n              compaction: true\r?\n            config:/);
  assert.match(plugin('compaction'), /name: '@deepseek-ai\/dsh-compaction-basic'/);
  assert.match(plugin('compaction'), /name: '@deepseek-ai\/dsh-command-compact'/);
  assert.equal([...patch.matchAll(/name: dsh-plugin-zxh-workbench\/agent/g)].length, 1);
});
