import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const unavailable = () => Object.assign(new Error('无法读取或保存工作台界面设置。'), { code: 'preferences_storage_unavailable' });

export class WorkbenchPreferences {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.file = join(dataDir, 'ui-preferences.json');
    this.sidebarEnabled = false;
    this.queue = Promise.resolve();
    this.ready = this.load();
    this.ready.catch(() => {});
  }

  async load() {
    let raw;
    try { raw = await readFile(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return; throw unavailable(); }
    try {
      const value = JSON.parse(raw);
      if (!value || value.version !== 1 || typeof value.sidebarEnabled !== 'boolean' ||
          Object.keys(value).some(key => !['version', 'sidebarEnabled'].includes(key))) throw unavailable();
      this.sidebarEnabled = value.sidebarEnabled;
    } catch { throw unavailable(); }
  }

  async read() {
    await this.ready;
    await this.queue;
    return { sidebarEnabled: this.sidebarEnabled };
  }

  save(sidebarEnabled) {
    const operation = this.queue.then(async () => {
      await this.ready;
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
        await writeFile(temporary, `${JSON.stringify({ version: 1, sidebarEnabled }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
        await rename(temporary, this.file);
        this.sidebarEnabled = sidebarEnabled;
        return { sidebarEnabled };
      } catch { throw unavailable(); }
      finally { await rm(temporary, { force: true }).catch(() => {}); }
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
}
