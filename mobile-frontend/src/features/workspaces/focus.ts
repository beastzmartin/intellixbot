/**
 * After a confirmed switch the tenant tree remounts; the new header asks for
 * screen-reader focus once so focus lands on the new workspace name.
 */
let pending = false;

export function requestHeaderFocus(): void {
  pending = true;
}

export function consumeHeaderFocus(): boolean {
  const p = pending;
  pending = false;
  return p;
}
