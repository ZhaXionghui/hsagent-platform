const cleanupError = () => Object.assign(new Error('未能确认辅助进程已完全退出，请稍后重试。'), { code: 'cleanup_failed' });

/** Ordinary subprocess handles report direct exit separately from owned range exit. */
export async function waitForProcessExit(handle, signal) {
  if (signal?.aborted) throw cleanupError();
  let onAbort;
  try {
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(cleanupError());
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    const stopped = await Promise.race([handle.waitForExit(signal), aborted]);
    if (stopped !== true) throw cleanupError();
  } catch {
    throw cleanupError();
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Cleanup has its own budget, independent of the cancelled operation signal. */
export async function terminateProcess(handle, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    handle.terminate();
    await waitForProcessExit(handle, controller.signal);
  } catch {
    throw cleanupError();
  } finally {
    clearTimeout(timer);
  }
}

/** Consume a private pipe without collecting or forwarding its contents. */
export async function discardOutput(stream) {
  for await (const _chunk of stream) { /* Intentionally discarded. */ }
}
