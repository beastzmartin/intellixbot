// OpenNext adapter config for Cloudflare Workers (https://opennext.js.org/cloudflare).
// The app has no ISR/revalidation, so prerendered pages are served read-only from
// Workers static assets: no R2 bucket or KV namespace is needed.
import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import staticAssetsIncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache';

export default {
  ...defineCloudflareConfig({
    incrementalCache: staticAssetsIncrementalCache,
    enableCacheInterception: true,
  }),
  // `npm run build` runs OpenNext on Cloudflare (scripts/build.mjs); call Next directly to avoid a loop.
  buildCommand: 'npx next build',
};
