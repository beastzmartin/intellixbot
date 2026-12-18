// PHX-018 evidence: start the real entrypoints under controlled environments in an .env-free copy.
const { spawn } = require('child_process');
const fs = require('fs');
const C = '/private/tmp/claude-501/s/206789056329/scratchpad/clean';
const DB = process.argv[2];
const strong = { OTP_HASH_SECRET: 'o'.repeat(48), AUTH_ACCESS_TOKEN_SECRET: 'a'.repeat(48), AUTH_ENCRYPTION_KEY: 'e'.repeat(48) };
const base = { DATABASE_URL: DB, REDIS_HOST: '127.0.0.1', REDIS_PORT: '6399', APP_PORT: '4997', CORS_ALLOWED_ORIGINS: 'http://localhost:3000' };
const api = ['src/main.ts'];
const admin = ['src/scripts/migrate-local-storage-to-r2.ts'];
const cases = [
  ['API: NODE_ENV missing', api, { ...base, ...strong }, 'fail'],
  ['API: NODE_ENV=prod (unknown)', api, { ...base, ...strong, NODE_ENV: 'prod' }, 'fail'],
  ['API: staging without OTP_HASH_SECRET', api, { ...base, ...strong, NODE_ENV: 'staging', OTP_HASH_SECRET: '' }, 'fail'],
  ['API: production with DEFAULT_TEST_OTP', api, { ...base, ...strong, NODE_ENV: 'production', DEFAULT_TEST_OTP: '123456' }, 'fail'],
  ['API: production with PLATFORM_ADMIN_MFA_OPTIONAL=true', api, { ...base, ...strong, NODE_ENV: 'production', PLATFORM_ADMIN_MFA_OPTIONAL: 'true' }, 'fail'],
  ['Admin script: NODE_ENV missing', admin, { ...base, ...strong }, 'fail'],
  ['API: explicit test mode (control)', api, { ...base, ...strong, NODE_ENV: 'test' }, 'start'],
  ['API: explicit development mode (control)', api, { ...base, NODE_ENV: 'development' }, 'start'],
];
const secretValues = Object.values(strong).concat(['123456']);
const redact = (s) => secretValues.reduce((acc, v) => acc.split(v).join('[REDACTED]'), s);

function runCase([name, entry, env, expect]) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, ['-r', 'ts-node/register', '-r', 'tsconfig-paths/register', ...entry], {
      cwd: C,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TS_NODE_TRANSPILE_ONLY: 'true', TS_NODE_PROJECT: `${C}/tsconfig.json`, ...env },
    });
    let out = '';
    let mapped = false, started = false;
    const onData = (d) => {
      out += d.toString();
      if (/Mapped \{/.test(out)) mapped = true;
      if (/successfully started|ATMP Backend running/.test(out)) {
        started = true;
        child.kill('SIGTERM');
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => child.kill('SIGKILL'), 240_000);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      const clean = out.replace(/\x1b\[[0-9;]*m/g, '');
      const reason = (clean.match(/Property "[^"]+": [^\n]+|SECURITY INVARIANT VIOLATION: [^\n]+/g) || []).slice(0, 2);
      const ok = expect === 'fail' ? !mapped && !started && code !== 0 : started;
      resolve({ name, expect, exit: code, signal, routesMapped: mapped, listening: started, seconds: Math.round((Date.now() - t0) / 1000), reason: reason.map(redact), result: ok ? 'PASS' : 'FAIL' });
    });
  });
}

(async () => {
  const results = [];
  for (const c of cases) {
    const r = await runCase(c);
    console.log(JSON.stringify(r));
    results.push(r);
  }
  fs.writeFileSync(`${__dirname}/phx018-startup-results.json`, JSON.stringify(results, null, 2));
})();
