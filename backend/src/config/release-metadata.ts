import * as fs from 'fs';
import * as path from 'path';

export interface ReleaseMetadata {
  name: string;
  service: string;
  apiVersion: string;
  version: string;
  releaseStage: string;
  commitSha?: string;
  buildTime?: string;
  environment: string;
}

interface PackageDescriptor {
  version?: string;
  name?: string;
}

let cachedPackageDescriptor: PackageDescriptor | null = null;

function normalizeNonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function readPackageDescriptor(): PackageDescriptor {
  if (cachedPackageDescriptor) {
    return cachedPackageDescriptor;
  }

  const candidates = [
    path.resolve(__dirname, '../../package.json'),
    path.resolve(__dirname, '../../../package.json'),
    path.resolve(process.cwd(), 'package.json'),
  ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as PackageDescriptor;
        if (parsed && typeof parsed === 'object') {
          cachedPackageDescriptor = parsed;
          return cachedPackageDescriptor;
        }
      }
    } catch {
      // Try next candidate path if package.json cannot be parsed.
    }
  }

  cachedPackageDescriptor = { version: '0.1.0' };
  return cachedPackageDescriptor;
}

function readDeployedCommitFromFile(): string | undefined {
  const candidates = [
    path.resolve(process.cwd(), 'DEPLOYED_COMMIT'),
    path.resolve(process.cwd(), '../DEPLOYED_COMMIT'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8').trim();
        if (!raw) continue;
        const parts = raw.split(/\s+/);
        const token = parts[parts.length - 1];
        if (token) return token;
      }
    } catch {
      // Ignore unreadable metadata file.
    }
  }
  return undefined;
}

function defaultReleaseStage(environment: string): string {
  switch (environment.toLowerCase()) {
    case 'production':
      return 'Production Release';
    case 'staging':
      return 'Staging Release';
    case 'test':
      return 'Automated Test Build';
    default:
      return 'Development Build';
  }
}

/**
 * Single authoritative source for runtime build/release metadata across
 * health probes, /system/info, Super Admin monitoring, and OpenAPI docs.
 */
export function getReleaseMetadata(): ReleaseMetadata {
  const pkg = readPackageDescriptor();
  const environment = normalizeNonEmpty(process.env.NODE_ENV) ?? 'development';
  const version =
    normalizeNonEmpty(process.env.APP_VERSION) ??
    normalizeNonEmpty(process.env.RELEASE_VERSION) ??
    normalizeNonEmpty(pkg.version) ??
    '0.1.0';
  const commitSha =
    normalizeNonEmpty(process.env.APP_COMMIT_SHA) ??
    normalizeNonEmpty(process.env.GIT_COMMIT) ??
    normalizeNonEmpty(process.env.DEPLOYED_COMMIT) ??
    readDeployedCommitFromFile();
  const buildTime =
    normalizeNonEmpty(process.env.APP_BUILD_TIME) ?? normalizeNonEmpty(process.env.BUILD_TIMESTAMP);
  const releaseStage =
    normalizeNonEmpty(process.env.RELEASE_STAGE) ??
    normalizeNonEmpty(process.env.APP_RELEASE_STAGE) ??
    defaultReleaseStage(environment);

  return {
    name: 'Advanced Task Management Platform (ATMP)',
    service: 'Centralized Backend API',
    apiVersion: normalizeNonEmpty(process.env.API_VERSION) ?? 'v1',
    version,
    releaseStage,
    ...(commitSha ? { commitSha } : {}),
    ...(buildTime ? { buildTime } : {}),
    environment,
  };
}
