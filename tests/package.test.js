import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const privateData = /39\.105\.142\.114|211\.86\.151\.(?:101|113)|[CD]:[\\/]Users[\\/]ZXH[\\/]|D:[\\/]Dev[\\/]hsagent/i;
const checkPublicText = (text, path) => {
  assert.ok(!privateData.test(text), `Private machine data in ${path}`);
  assert.ok(!/-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----/.test(text), `Private key in ${path}`);
};

test('release keeps a runtime allowlist and excludes local user data and development evidence', async () => {
  const manifest = JSON.parse(await read('package.json'));
  assert.equal(manifest.version, '0.5.1');
  assert.deepEqual([...manifest.files].sort(), [
    'index.js', 'client.js', 'agent.js', 'lib', 'knowledge', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'assets/zxh-workbench-logo.png', 'README.md', 'LICENSE',
  ].sort());
  assert.equal(manifest.exports['.'], './index.js');
  assert.equal(manifest.exports['./client'], './client.js');
  assert.equal(manifest.exports['./agent'], './agent.js');
  assert.equal(manifest.exports['./package.json'], './package.json');
  assert.equal(manifest.exports['./icon'], './icon.svg');
  assert.equal(manifest.icon, './icon.svg');
  assert.equal(manifest.engines.node, '>=24.9.0');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.deepEqual(manifest.dependencies ?? {}, {});
  for (const dependency of ['@deepseek-ai/dsh-client-ui-sidebar-right', '@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-client-ui-workspace', '@deepseek-ai/dsh-api-session-controller']) {
    assert.ok(manifest.dsh.client.inject.includes(dependency), `Missing Client service: ${dependency}`);
  }

  // A broad lib entry is intentional for runtime helpers, but a future local
  // key/config dump in that directory must never silently enter a release.
  const visit = async (directory, extension) => {
    for (const entry of await readdir(new URL(directory, root), { withFileTypes: true })) {
      const path = `${directory}${entry.name}`;
      assert.ok(!entry.isSymbolicLink(), `Runtime asset must be a local file: ${path}`);
      if (entry.isDirectory()) await visit(`${path}/`, extension);
      else {
        assert.ok(extension.test(entry.name), `Unexpected runtime asset: ${path}`);
        assert.ok(!/^(?:servers|passwords|credentials)(?:\.[^.]+)*\.json$/i.test(entry.name), path);
        checkPublicText(await read(path), path);
      }
    }
  };
  await visit('lib/', /\.(?:js|ps1)$/);
  await visit('knowledge/', /\.md$/);
  await visit('locale/', /\.json$/);
  for (const file of ['index.js', 'client.js', 'agent.js', 'cordis.patch.yml']) checkPublicText(await read(file), file);
  assert.ok((await read('knowledge/ascendc.md')).trim());
  const patch = await read('cordis.patch.yml');
  assert.match(patch, /@deepseek-ai\/dsh-agent-preset/);
  assert.match(patch, /zxh-ascendc/);
});

test('release includes the display icon and 512px workbench logo', async () => {
  const icon = await read('icon.svg');
  assert.match(icon, /<svg[\s>]/);
  assert.match(icon, /<\/svg>/);
  checkPublicText(icon, 'icon.svg');
  const logo = await readFile(new URL('assets/zxh-workbench-logo.png', root));
  assert.ok(logo.length > 33 && logo.length < 2 * 1024 * 1024);
  assert.ok(logo.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
  assert.equal(logo.toString('ascii', 12, 16), 'IHDR');
  assert.equal(logo.readUInt32BE(16), 512);
  assert.equal(logo.readUInt32BE(20), 512);
  assert.ok(logo.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130])));
  checkPublicText(logo.toString('latin1'), 'assets/zxh-workbench-logo.png');
});

test('recipient instructions use a self-contained tarball and generic local paths', async () => {
  const readme = await read('README.md');
  assert.match(readme, /file:C:\/Downloads\/dsh-plugin-zxh-workbench-0\.5\.1\.tgz/);
  assert.match(readme, /0\.2\.2-rc\.1/);
  assert.match(readme, /24\.9\.0/);
  assert.match(readme, /Chat \/ Trajectory/);
  assert.match(readme, /启用右侧栏入口/);
  assert.match(readme, /默认关闭/);
  assert.match(readme, /profile/);
  assert.match(readme, /plugin --profile desktop add/);
  assert.match(readme, /完整退出 DSH/);
  assert.match(readme, /无需开发者的源码目录/);
  assert.match(readme, /OTP 不保存、不自动填写/);
  assert.match(readme, /当前 Windows 用户/);
  assert.match(readme, /tsh login/);
  assert.match(readme, /Ascend C/);
  assert.match(readme, /独立会话/);
  assert.match(readme, /明确授权/);
  checkPublicText(readme, 'README.md');
  assert.ok(!/link:D:/i.test(readme));
});
