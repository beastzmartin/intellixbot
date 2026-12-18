import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  createBlankDraft,
  removeDraftFromList,
  summarizeDraft,
} from '../../../src/features/ai/generation/taskDraftManager';
import {resolveAiCapabilities} from '../../../src/features/ai/services/aiCapabilityRegistry';
import {
  loadAiDrafts,
  saveAiDraft,
} from '../../../src/features/ai/services/aiDraftStore';
import {
  canTransitionAiState,
  transitionAiState,
} from '../../../src/features/ai/services/aiProcessingStateMachine';
import {transcribeRecordedAudio} from '../../../src/features/ai/transcription/transcriptionService';
import {
  AiTaskContextSchema,
  WorkspaceAiBillingSchema,
  WorkspaceAiOverviewSchema,
  type TaskDraft,
} from '../../../src/features/ai/types';
import {computeLocalDraftWarnings} from '../../../src/features/ai/validation/draftValidator';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {clearAllOfflineCache} from '../../../src/infrastructure/offline';

jest.mock('../../../src/features/ai/api/aiApi', () => ({
  transcribeTaskAudioBase64: jest.fn(),
  transcribeTaskAudioUpload: jest.fn(),
  validateAiTaskDrafts: jest.fn(),
}));

const aiApi = jest.requireMock('../../../src/features/ai/api/aiApi') as {
  transcribeTaskAudioBase64: jest.Mock;
  transcribeTaskAudioUpload: jest.Mock;
};

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'u1',
  workspaceId: 'ws1',
  workspaceName: 'WS',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(['task.create']),
  confirmedAt: Date.now(),
};

describe('Module D — AI Assistant & Voice Task Creation', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  it('validates local draft rules including title, recurrence due date, and required custom fields', () => {
    const ctx = AiTaskContextSchema.parse({
      available: true,
      workspaceId: 'ws1',
      defaultDueTime: '17:00',
      customFields: [
        {id: 'cf-1', name: 'Cost Center', fieldType: 'TEXT', isRequired: true, options: []},
      ],
    });

    const draft: TaskDraft = {
      ...createBlankDraft([]),
      title: '  ',
      recurrence: {type: 'WEEKLY', interval: 1, daysOfWeek: [], dayOfMonth: null, endDate: null, count: null},
      dueDate: null,
    };

    const warnings = computeLocalDraftWarnings(draft, ctx);
    expect(warnings.map(w => w.code)).toEqual([
      'TITLE_REQUIRED',
      'RECURRENCE_NEEDS_DUE_DATE',
      'REQUIRED_CUSTOM_FIELD',
    ]);
  });

  it('cleans dependent references when removing a draft and formats default due-time summaries', () => {
    const d1 = {...createBlankDraft([]), ref: 'T1', title: 'First', dueDate: '2026-12-10'};
    const d2 = {...createBlankDraft([d1]), ref: 'T2', title: 'Second', dependsOn: ['T1']};
    expect(d2.ref).toBe('T2');
    const remaining = removeDraftFromList([d1, d2], 'T1');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.dependsOn).toEqual([]);
    expect(summarizeDraft(d1, '18:00')).toContain('18:00 (default)');
  });

  it('routes audio transcription through backend AI Engine and fails closed when payload is empty', async () => {
    const missing = await transcribeRecordedAudio(scope, {
      fileName: 'empty.m4a',
      mimeType: 'audio/mp4',
      sizeBytes: 0,
      durationSeconds: 0,
    });
    expect(missing.ok).toBe(false);

    aiApi.transcribeTaskAudioBase64.mockResolvedValueOnce({
      stillCurrent: true,
      result: {ok: true, data: {text: 'Create Q1 launch task', language: 'en'}},
    });
    const b64 = await transcribeRecordedAudio(
      scope,
      {
        base64: 'AAAA',
        fileName: 'voice.m4a',
        mimeType: 'audio/mp4',
        sizeBytes: 4,
        durationSeconds: 2,
      },
      'auto',
    );
    expect(b64.ok).toBe(true);
    expect(b64.result?.text).toBe('Create Q1 launch task');
    expect(aiApi.transcribeTaskAudioBase64).toHaveBeenCalledWith(scope, {
      audioBase64: 'AAAA',
      language: undefined,
    });
  });

  it('strips any sensitive AI provider credentials if accidentally returned by server', () => {
    const overview = WorkspaceAiOverviewSchema.parse({
      enabled: true,
      available: true,
      rights: {canUse: true, canRead: true, canManage: false},
      openRouterApiKey: 'sk-secret',
    });
    expect((overview as Record<string, unknown>).openRouterApiKey).toBeUndefined();

    // Real ai-billing.service.ts workspaceOverview() shape (nested), plus a field that must be dropped.
    const billing = WorkspaceAiBillingSchema.parse({
      billing: {mode: 'INCLUDED', modeLabel: 'Included in plan'},
      credits: {balanceUsd: 25, balanceInr: null},
      thisMonth: {requests: 40},
      providerSecret: 'secret',
    });
    expect((billing as Record<string, unknown>).providerSecret).toBeUndefined();
    expect(billing.credits?.balanceUsd).toBe(25);
  });

  it('resolves centralized AI capabilities from server overview, task context, and RBAC without guessing credits', () => {
    const fullScope: ConfirmedScope = {
      ...scope,
      grants: new Set(['ai.use', 'ai.read', 'task.create', 'idea.create', 'idea.update']),
    };

    const enabled = resolveAiCapabilities({
      scope: fullScope,
      overview: {enabled: true, available: true},
      taskContext: AiTaskContextSchema.parse({available: true, defaultDueTime: '17:00'}),
    });
    expect(enabled.taskCreator.allowed).toBe(true);
    expect(enabled.voiceToTask.state).toBe('enabled');
    expect(enabled.reportInsights.allowed).toBe(true);

    const quotaExhausted = resolveAiCapabilities({
      scope: fullScope,
      overview: {enabled: true, available: false, reason: 'Monthly workspace AI quota exhausted.'},
    });
    expect(quotaExhausted.taskCreator.allowed).toBe(false);
    expect(quotaExhausted.taskCreator.state).toBe('quota_or_credit_restricted');
    expect(quotaExhausted.textRewrite.reason).toContain('quota exhausted');

    const denied = resolveAiCapabilities({
      scope: {...scope, grants: new Set(['task.create'])},
      overview: {enabled: true, available: true},
    });
    expect(denied.textGenerate.state).toBe('permission_denied');
  });

  it('enforces explicit AI processing state transitions and rejects invalid jumps', () => {
    let st = transitionAiState('IDLE', 'START_RECORDING');
    expect(st).toBe('RECORDING');
    st = transitionAiState(st, 'PAUSE_RECORDING');
    expect(st).toBe('RECORDING_PAUSED');
    st = transitionAiState(st, 'RESUME_RECORDING');
    expect(st).toBe('RECORDING');
    st = transitionAiState(st, 'STOP_RECORDING');
    expect(st).toBe('RECORDING_READY');
    st = transitionAiState(st, 'BEGIN_TRANSCRIBE');
    st = transitionAiState(st, 'TRANSCRIBE_SUCCEEDED');
    st = transitionAiState(st, 'BEGIN_GENERATE');
    st = transitionAiState(st, 'GENERATE_SUCCEEDED');
    st = transitionAiState(st, 'BEGIN_VALIDATE');
    st = transitionAiState(st, 'VALIDATE_SUCCEEDED');
    st = transitionAiState(st, 'BEGIN_SUBMIT');
    st = transitionAiState(st, 'SUBMIT_SUCCEEDED');
    expect(st).toBe('COMPLETED');

    expect(canTransitionAiState('IDLE', 'SUBMIT_SUCCEEDED')).toBe(false);
    expect(transitionAiState('IDLE', 'SUBMIT_SUCCEEDED')).toBe('IDLE');
  });

  it('isolates offline AI drafts per account/workspace and wipes them on sign-out cache clear', async () => {
    const otherScope: ConfirmedScope = {...scope, accountId: 'u2'};
    await saveAiDraft(scope, {instruction: 'Draft Q4 OKRs'});
    await saveAiDraft(otherScope, {instruction: 'Secret draft'});

    expect(await loadAiDrafts(scope)).toHaveLength(1);
    expect((await loadAiDrafts(otherScope))[0]?.instruction).toBe('Secret draft');

    await clearAllOfflineCache();
    expect(await loadAiDrafts(scope)).toHaveLength(0);
    expect(await loadAiDrafts(otherScope)).toHaveLength(0);
  });
});
