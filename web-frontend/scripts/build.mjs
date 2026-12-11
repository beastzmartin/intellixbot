// `npm run build` entry point.
// Inside Cloudflare Workers Builds (WORKERS_CI=1) it runs the OpenNext build, so `.open-next/` exists
// for the deploy step (`wrangler deploy` hands off to `opennextjs-cloudflare deploy`).
// Everywhere else (local, Vercel, plain Node hosting) it runs a normal `next build`.
// OpenNext itself calls `next build` through `buildCommand` in open-next.config.ts, so this never recurses.
import { spawnSync } from 'node:child_process';

const onCloudflare = process.env.WORKERS_CI === '1' || process.env.OPENNEXT_BUILD === '1';
const [cmd, args] = onCloudflare ? ['opennextjs-cloudflare', ['build']] : ['next', ['build']];

console.log(`[build] ${onCloudflare ? 'Cloudflare Workers (OpenNext)' : 'Next.js'}: ${cmd} ${args.join(' ')}`);
const result = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(result.status ?? 1);
