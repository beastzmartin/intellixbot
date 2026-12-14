/**
 * API_PROXY_TARGET (server-side, read at build time), e.g. https://api.example.com
 * When set, /api/v1/* on this site is forwarded to that backend. The browser then talks to its own
 * origin, so the HttpOnly refresh cookie is first-party and survives reloads (a backend on another
 * site cannot keep the session, because browsers do not send its SameSite=Lax cookie).
 * Pair it with NEXT_PUBLIC_API_BASE_URL=/api/v1. Unset locally: nothing is forwarded.
 */
const apiProxyTarget = (process.env.API_PROXY_TARGET || '').replace(/\/+$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The landing page is gone; old links to it open the login page
  async redirects() {
    return [{ source: '/home', destination: '/login', permanent: false }];
  },
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  ...(apiProxyTarget
    ? {
        async rewrites() {
          return [{ source: '/api/v1/:path*', destination: `${apiProxyTarget}/api/v1/:path*` }];
        },
      }
    : {}),
};

module.exports = nextConfig;
