/**
 * PHX-018: the one place that answers "which environment is this process running in?".
 *
 * Startup (`validateEnvironment`) refuses a missing or unknown NODE_ENV. Code that may run before or outside that
 * validation asks `isLocalRuntime()`, which is true only for an explicit development or test mode, so an unset or
 * misspelled mode never switches on development conveniences (test codes, in-memory data, private networks).
 */
export const RUNTIME_MODES = ['development', 'test', 'staging', 'production'] as const;
export type RuntimeMode = (typeof RUNTIME_MODES)[number];

export function isLocalRuntime(): boolean {
  return process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
}
