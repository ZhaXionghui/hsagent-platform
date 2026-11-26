import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { discardOutput, terminateProcess, waitForProcessExit } from './process-lifecycle.js';

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const protectionError = () => Object.assign(new Error('Windows 密码加密服务不可用，请手动登录或稍后重试。'), { code: 'password_protection_unavailable' });
const storageError = () => Object.assign(new Error('已保存密码无法读取或写入，请检查本地密码存储。'), { code: 'password_storage_unavailable' });

// This constant program contains no credential. Secret input travels only over
// stdin, and decrypted output uses an uncollected pipe, never process arguments.
const DPAPI_PROGRAM = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$bytes = $null
try {
  Add-Type -AssemblyName System.Security
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $entropy = [Text.Encoding]::UTF8.GetBytes($request.entropy)
  if ($request.action -eq 'protect') {
    $bytes = [Text.Encoding]::UTF8.GetBytes($request.value)
    $protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    $result = [Convert]::ToBase64String($protected)
  } elseif ($request.action -eq 'unprotect') {
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($request.value), $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    $result = [Text.Encoding]::UTF8.GetString($bytes)
  } else { throw 'unsupported action' }
  [Console]::Out.Write((@{ value = $result } | ConvertTo-Json -Compress))
} catch {
  [Console]::Error.Write('password_protection_failed')
  exit 1
} finally {
  if ($null -ne $bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
  $request = $null
  $result = $null
}
`;

export class WindowsPasswordProtector {
  constructor({ subprocess, platform = process.platform }) {
    this.subprocess = subprocess;
    this.platform = platform;
  }

  async transform(action, value, entropy) {
    if (this.platform !== 'win32') throw protectionError();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    timer.unref?.();
    let handle;
    try {
      const executable = await this.subprocess.resolveExecutable('powershell.exe');
      handle = this.subprocess.spawn({
        argv: [executable, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', DPAPI_PROGRAM],
        cwd: process.cwd(), env: {},
        stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
        graceMs: 1000, signal: controller.signal,
      });
      const output = (async () => {
        let length = 0;
        const chunks = [];
        for await (const chunk of handle.stdout) {
          const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          length += data.length;
          if (length > 65536) throw protectionError();
          chunks.push(data);
        }
        const buffer = Buffer.concat(chunks);
        try { return JSON.parse(buffer.toString('utf8')).value; }
        finally { buffer.fill(0); for (const chunk of chunks) chunk.fill(0); }
      })();
      output.catch(() => controller.abort());
      const stderr = discardOutput(handle.stderr);
      stderr.catch(() => controller.abort());
      const input = new Promise((resolve, reject) => {
        handle.stdin.once('error', reject);
        handle.stdin.end(JSON.stringify({ action, value, entropy }), error => error ? reject(error) : resolve());
      });
      const [outcome, result] = await Promise.all([handle.done, output, input, stderr, waitForProcessExit(handle, controller.signal)]);
      if (controller.signal.aborted || outcome.exitCode !== 0 || typeof result !== 'string') throw protectionError();
      return result;
    } catch {
      controller.abort();
      throw protectionError();
    } finally {
      clearTimeout(timer);
      if (controller.signal.aborted && handle) await terminateProcess(handle);
    }
  }

  protect(value, entropy) { return this.transform('protect', value, entropy); }
  unprotect(value, entropy) { return this.transform('unprotect', value, entropy); }
}

export function passwordBinding(profile) {
  return createHash('sha256').update(JSON.stringify([
    profile.id, profile.host, profile.username || '', profile.port ?? 22, profile.wslDistro || 'Ubuntu-22.04',
  ])).digest('hex');
}

export class SavedPasswordStore {
  constructor({ dataDir, protector, resolveTarget = async profile => profile }) {
    this.dataDir = dataDir;
    this.file = join(dataDir, 'passwords.dpapi.json');
    this.protector = protector;
    this.resolveTarget = resolveTarget;
    this.entries = {};
    this.queue = Promise.resolve();
    this.ready = this.load();
    this.ready.catch(() => {});
  }

  async load() {
    let raw;
    try { raw = await readFile(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return; throw storageError(); }
    try {
      const data = JSON.parse(raw);
      if (data.version !== 1 || !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries) || Object.keys(data.entries).length > 1000) throw storageError();
      for (const [id, entry] of Object.entries(data.entries)) {
        if (!idPattern.test(id) || !entry || !/^[a-f0-9]{64}$/.test(entry.binding) || !/^[a-f0-9]{64}$/.test(entry.profileBinding) ||
            typeof entry.ciphertext !== 'string' || entry.ciphertext.length > 65536 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(entry.ciphertext) ||
            Object.keys(entry).some(key => !['binding', 'profileBinding', 'ciphertext'].includes(key))) throw storageError();
      }
      this.entries = data.entries;
    } catch { throw storageError(); }
  }

  serialize(operation) {
    const result = this.queue.then(async () => { await this.ready; return operation(); });
    this.queue = result.catch(() => {});
    return result;
  }

  async persist(entries) {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
      this.entries = entries;
    } catch { throw storageError(); }
    finally { await rm(temporary, { force: true }).catch(() => {}); }
  }

  async savedIds(profiles) {
    await this.ready;
    return profiles.filter(profile => this.entries[profile.id]?.profileBinding === passwordBinding(profile)).map(profile => profile.id);
  }

  save(profile, password) {
    if (!idPattern.test(profile.id) || typeof password !== 'string' || !password.length || password.length > 4096 || /[\x00-\x1f\x7f]/.test(password)) {
      throw Object.assign(new Error('请输入有效的单行登录密码，不超过 4096 个字符。'), { code: 'invalid_password' });
    }
    return this.serialize(async () => {
      const binding = passwordBinding(await this.resolveTarget({ ...profile }));
      const ciphertext = await this.protector.protect(password, binding);
      if (typeof ciphertext !== 'string' || ciphertext.length > 65536 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(ciphertext)) throw protectionError();
      await this.persist({ ...this.entries, [profile.id]: { binding, profileBinding: passwordBinding(profile), ciphertext } });
      return { id: profile.id, saved: true };
    });
  }

  async read(profile) {
    await this.ready;
    await this.queue;
    const entry = this.entries[profile.id];
    if (!entry || entry.profileBinding !== passwordBinding(profile)) return null;
    const resolved = await this.resolveTarget({ ...profile });
    if (entry.binding !== passwordBinding(resolved) || this.entries[profile.id] !== entry) return null;
    const password = await this.protector.unprotect(entry.ciphertext, entry.binding);
    return this.entries[profile.id] === entry ? password : null;
  }

  remove(id) {
    if (!idPattern.test(id)) throw storageError();
    return this.serialize(async () => {
      if (Object.hasOwn(this.entries, id)) {
        const entries = { ...this.entries };
        delete entries[id];
        await this.persist(entries);
      }
      return { id, saved: false };
    });
  }
}
