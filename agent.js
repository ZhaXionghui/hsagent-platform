import { readFileSync } from 'node:fs';

export const name = 'zxh-ascendc-guidance';
export const inject = ['systemPrompt', 'tools', 'zxhWorkbenchHost'];

export function apply(ctx) {
  const text = readFileSync(new URL('./knowledge/ascendc.md', import.meta.url), 'utf8');
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'zxh:ascendc:instructions',
    order: 300,
    text,
    interpolate: false,
  }));
  // Injection waits for host tool registration without reading the connection service.
  // Hide only this bundle's connection tools; other global tools follow host policy.
  ctx.effect(() => ctx.tools.restrict({ deny: ['zxh_workbench_servers', 'zxh_workbench_connection'] }));
}
