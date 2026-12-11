// `npm run build` entry point.
// Inside Cloudflare Workers Builds it runs the OpenNext build, so `.open-next/` exists for the deploy
// step (`wrangler deploy` hands off to `opennextjs-cloudflare deploy`, which needs
// `.open-next/.build/open-next.config.edge.mjs`). Everywhere else (local, Vercel, plain Node hosting)
// it runs a normal `next build`. OpenNext itself calls `next build` through `buildCommand` in
// open-next.config.ts, so this never recurses.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';

const env = process.env;
const truthy = (v) => v !== undefined && v !== '' && v !== '0' && v.toLowerCase() !== 'false';
const signals = {
  WORKERS_CI: truthy(env.WORKERS_CI),
  WORKERS_CI_BUILD_UUID: truthy(env.WORKERS_CI_BUILD_UUID),
  CF_PAGES: truthy(env.CF_PAGES),
  OPENNEXT_BUILD: truthy(env.OPENNEXT_BUILD),
  buildhome: homedir().startsWith('/opt/buildhome'), // Cloudflare's build image home directory
};
const onCloudflare = !truthy(env.VERCEL) && Object.values(signals).some(Boolean);
const [cmd, args] = onCloudflare ? ['opennextjs-cloudflare', ['build']] : ['next', ['build']];

console.log(`[build] target=${onCloudflare ? 'cloudflare-opennext' : 'nextjs'} signals=${JSON.stringify(signals)}`);
console.log(`[build] running: ${cmd} ${args.join(' ')}`);
const result = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(result.status ?? 1);
