/** Workspace voice capabilities from the server; the pure logic lives in voice-logic.ts. */
import { apiClient } from '@/lib/api/client';
import type { VoiceCapabilities } from './voice-logic';

export * from './voice-logic';

const capsCache = new Map<string, Promise<VoiceCapabilities | null>>();

/** GET /workspaces/{id}/ai/voice/capabilities, once per workspace per page load. Null when unreachable. */
export function fetchVoiceCapabilities(workspaceId: string): Promise<VoiceCapabilities | null> {
  let p = capsCache.get(workspaceId);
  if (!p) {
    p = apiClient<VoiceCapabilities>(`/workspaces/${workspaceId}/ai/voice/capabilities`).catch(() => {
      capsCache.delete(workspaceId);
      return null;
    });
    capsCache.set(workspaceId, p);
  }
  return p;
}
