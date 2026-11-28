import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const manifest = JSON.parse(await read('package.json'));
assert.equal(manifest.name, 'dsh-plugin-zxh-workbench');
assert.equal(manifest.version, '0.5.2');
assert.equal(manifest.engines.node, '>=24.9.0');
assert.equal(manifest.icon, './icon.svg');
assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
assert.equal(manifest.exports['.'], './index.js');
assert.equal(manifest.exports['./client'], './client.js');
assert.equal(manifest.exports['./agent'], './agent.js');
assert.equal(manifest.exports['./package.json'], './package.json');
assert.equal(manifest.exports['./icon'], './icon.svg');
assert.equal(manifest.exports['./locale/*.json'], './locale/*.json');
const libraryFiles = async directory => {
  const files = [];
  for (const entry of await readdir(new URL(`../${directory}/`, import.meta.url), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) files.push(...await libraryFiles(path));
    else if (entry.name.endsWith('.js')) files.push(path);
  }
  return files;
};
for (const file of ['index.js', 'client.js', 'agent.js', ...await libraryFiles('lib')]) {
  execFileSync(process.execPath, ['--check', file], { cwd: root, stdio: 'pipe' });
}
const localeFiles = (await readdir(new URL('../locale/', import.meta.url))).filter(file => file.endsWith('.json'));
assert.ok(localeFiles.includes('zh.json') && localeFiles.includes('en.json'));
for (const file of localeFiles) {
  const locale = JSON.parse(await read(`locale/${file}`));
  assert.ok(locale.meta.title && locale.meta.description);
}
const icon = await read('icon.svg');
assert.match(icon, /<svg[\s>]/);
assert.match(icon, /<\/svg>/);
assert.ok(Buffer.byteLength(icon) < 256 * 1024);
const logo = await readFile(new URL('../assets/zxh-workbench-logo.png', import.meta.url));
assert.ok(logo.length > 33 && logo.length < 2 * 1024 * 1024);
assert.ok(logo.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'Logo must be PNG.');
assert.equal(logo.readUInt32BE(8), 13);
assert.equal(logo.toString('ascii', 12, 16), 'IHDR');
assert.equal(logo.readUInt32BE(16), 512);
assert.equal(logo.readUInt32BE(20), 512);
assert.ok(logo.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130])));
const client = await read('client.js');
assert.ok(client.includes("id: 'dsh-plugin-zxh-workbench'"));
assert.ok(!/require\(['"]@deepseek-ai\//.test(client));
for (const file of ['README.md', 'LICENSE', 'dev.md', 'cordis.patch.yml']) assert.ok((await read(file)).trim());
assert.ok((await read('knowledge/ascendc.md')).trim(), 'Ascend C guidance must be packaged.');
for (const file of ['index.js', 'client.js', 'agent.js', 'lib', 'knowledge', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'assets/zxh-workbench-logo.png', 'README.md', 'LICENSE']) {
  assert.ok(manifest.files.includes(file), `Required release resource missing from files: ${file}`);
}
const patch = await read('cordis.patch.yml');
assert.ok(patch.includes('@deepseek-ai/dsh-agent-preset') && patch.includes('zxh-ascendc'));
console.log('Bundle syntax, manifest, locales, 512px logo and Agent resources checked.');
