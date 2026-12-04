/**
 * Event scoping for realtime channels. Socket.IO delivers an event to every listener of that event name on the
 * socket, whatever room it came through, so a listener for `workspace:A` would also see `task.updated` from
 * workspace B (another subscription, or events still in flight right after a workspace switch). Events that name
 * a different workspace or project than the listener's channel are dropped here.
 */
export function eventMatchesChannel(channel: string, payload: unknown): boolean {
  const data = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!data) return true;
  const [kind, id] = channel.split(':');
  if (!id) return true;
  const differs = (value: unknown) => typeof value === 'string' && value !== '' && value !== id;
  if (kind === 'workspace') return !differs(data.workspaceId);
  if (kind === 'project') return !differs(data.projectId);
  return true;
}
