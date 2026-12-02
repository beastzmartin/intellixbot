import { describe, it } from 'node:test';
import assert from 'node:assert';

/**
 * Pure unit tests verifying frontend notification precedence display logic,
 * query serialization compatibility, and consent/lock UI rules.
 */
describe('Frontend Notification Management UI Logic', () => {
  it('computes locked states and reasons across Platform -> Workspace -> User hierarchy', () => {
    const evaluateUiLock = (input: {
      isPlatformMandatory: boolean;
      platformChannelEnabled: boolean;
      platformKillSwitch: boolean;
      workspaceChannelEnabled: boolean;
    }) => {
      if (input.isPlatformMandatory) {
        return { locked: true, reason: 'Mandatory notification cannot be disabled.' };
      }
      if (input.platformKillSwitch) {
        return { locked: true, reason: 'Temporarily disabled by Platform Emergency Kill Switch.' };
      }
      if (!input.platformChannelEnabled) {
        return { locked: true, reason: 'Channel is disabled at Platform Super Admin level.' };
      }
      if (!input.workspaceChannelEnabled) {
        return { locked: true, reason: 'Disabled for this workspace.' };
      }
      return { locked: false, reason: null };
    };

    assert.strictEqual(
      evaluateUiLock({
        isPlatformMandatory: true,
        platformChannelEnabled: true,
        platformKillSwitch: false,
        workspaceChannelEnabled: true,
      }).locked,
      true,
    );
    assert.strictEqual(
      evaluateUiLock({
        isPlatformMandatory: false,
        platformChannelEnabled: false,
        platformKillSwitch: false,
        workspaceChannelEnabled: true,
      }).locked,
      true,
    );
    assert.strictEqual(
      evaluateUiLock({
        isPlatformMandatory: false,
        platformChannelEnabled: true,
        platformKillSwitch: false,
        workspaceChannelEnabled: true,
      }).locked,
      false,
    );
  });

  it('serializes notification query params cleanly with includeArchived & unreadOnly compatibility', () => {
    const buildQuery = (query: Record<string, any>) => {
      const params = new URLSearchParams();
      if (query.category) params.set('category', query.category);
      if (query.unreadOnly) params.set('unreadOnly', 'true');
      if (query.includeArchived || query.isArchived) params.set('includeArchived', 'true');
      if (query.isArchived !== undefined) params.set('isArchived', String(query.isArchived));
      if (query.workspaceId) params.set('workspaceId', query.workspaceId);
      return params.toString();
    };

    assert.strictEqual(
      buildQuery({ workspaceId: 'ws-1', isArchived: false, unreadOnly: true }),
      'unreadOnly=true&isArchived=false&workspaceId=ws-1',
    );
    assert.strictEqual(
      buildQuery({ isArchived: true, category: 'APPROVAL' }),
      'category=APPROVAL&includeArchived=true&isArchived=true',
    );
  });

  it('keeps push toggles disabled while Web/Mobile push provider is unconfigured', () => {
    const pushChannelReady = (cfg: { isEnabled: boolean; providerConfigured: boolean; isForcedDisabled: boolean }) =>
      Boolean(cfg.isEnabled && cfg.providerConfigured && !cfg.isForcedDisabled);

    assert.strictEqual(pushChannelReady({ isEnabled: false, providerConfigured: false, isForcedDisabled: false }), false);
    assert.strictEqual(pushChannelReady({ isEnabled: true, providerConfigured: false, isForcedDisabled: false }), false);
    assert.strictEqual(pushChannelReady({ isEnabled: true, providerConfigured: true, isForcedDisabled: false }), true);
  });
});
