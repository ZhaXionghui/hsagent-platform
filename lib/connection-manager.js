// The two transports own their authentication and resources. This router only
// keeps profile IDs stable when a user changes the connection type.
export class ConnectionManager {
  constructor({ ssh, tsh }) {
    this.ssh = ssh;
    this.tsh = tsh;
    this.routes = new Map();
    this.versions = new Map();
    this.queues = new Map();
    this.disposed = false;
  }

  manager(id) { return this.routes.get(id) || this.ssh; }
  snapshot(id) { return this.manager(id).snapshot(id); }
  snapshots() {
    const ids = new Set([...this.ssh.snapshots(), ...this.tsh.snapshots()].map(item => item.id));
    return [...ids].map(id => this.snapshot(id));
  }

  async connect(profile) {
    if (this.disposed) throw Object.assign(new Error('连接服务已关闭。'), { code: 'service_disposed' });
    const version = this.versions.get(profile.id) || 0;
    const operation = (this.queues.get(profile.id) || Promise.resolve()).catch(() => {}).then(async () => {
      if (version !== (this.versions.get(profile.id) || 0) || this.disposed) return this.snapshot(profile.id);
      const next = profile.connectionType === 'tsh' ? this.tsh : this.ssh;
      const previous = this.routes.get(profile.id);
      if (previous && previous !== next) await previous.disconnect(profile.id);
      if (version !== (this.versions.get(profile.id) || 0) || this.disposed) return this.snapshot(profile.id);
      this.routes.set(profile.id, next);
      return next.connect(profile);
    });
    this.queues.set(profile.id, operation);
    try { return await operation; }
    finally { if (this.queues.get(profile.id) === operation) this.queues.delete(profile.id); }
  }

  status(id) { return this.manager(id).status(id); }
  info(id) { return this.manager(id).info(id); }
  terminal(id, cursor) { return this.manager(id).terminal(id, cursor); }
  respond(id, input, attemptId) { return this.manager(id).respond(id, input, attemptId); }
  tryAutoFill(id) { return this.manager(id).tryAutoFill?.(id); }
  forgetSavedPassword(id) { this.ssh.forgetSavedPassword?.(id); }

  async close(id, method) {
    this.versions.set(id, (this.versions.get(id) || 0) + 1);
    const results = await Promise.allSettled([this.ssh[method](id), this.tsh[method](id)]);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    return this.snapshot(id);
  }
  disconnect(id) { return this.close(id, 'disconnect'); }
  cancel(id) { return this.close(id, 'cancel'); }

  async dispose() {
    this.disposed = true;
    const results = await Promise.allSettled([this.ssh.dispose(), this.tsh.dispose()]);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}
