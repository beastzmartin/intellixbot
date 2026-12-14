import { registerAs } from '@nestjs/config';

const list = (raw?: string): string[] =>
  (raw || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export const intellixConfig = registerAs('intellix', () => ({
  apiBaseUrl: process.env.INTELLIX_API_BASE_URL || '',
  apiKey: process.env.INTELLIX_API_KEY || '',
  apiUrl: process.env.INTELLIX_API_URL || 'https://crmapi.intellixapi.com/api/meta',
  apiVersion: process.env.INTELLIX_API_VERSION || 'v19.0',
  phoneNumberId: process.env.INTELLIX_PHONE_NUMBER_ID || '1394502523753822',
  wabaId: process.env.INTELLIX_WABA_ID || '1041581705631825',
  businessId: process.env.INTELLIX_BUSINESS_ID || '1490786844110668',
  accessToken: process.env.INTELLIX_ACCESS_TOKEN || '',
  authTemplate: process.env.INTELLIX_AUTH_TEMPLATE || 'authentication_template',
  invitationTemplate: process.env.INTELLIX_INVITATION_TEMPLATE || '',
  clientInvitationTemplate:
    process.env.INTELLIX_CLIENT_INVITATION_TEMPLATE ||
    process.env.INTELLIX_INVITATION_TEMPLATE ||
    '',
  projectUpdateTemplate: process.env.INTELLIX_PROJECT_UPDATE_TEMPLATE || '',
  taskReminderTemplate: process.env.INTELLIX_TASK_REMINDER_TEMPLATE || '',
  securityAlertTemplate: process.env.INTELLIX_SECURITY_ALERT_TEMPLATE || '',
  accountNoticeTemplate: process.env.INTELLIX_ACCOUNT_NOTICE_TEMPLATE || '',
  announcementTemplate: process.env.INTELLIX_ANNOUNCEMENT_TEMPLATE || '',
  reportTemplate: process.env.INTELLIX_REPORT_TEMPLATE || '',
  templateLanguage: process.env.INTELLIX_TEMPLATE_LANGUAGE || 'en',
  invitationTemplateLanguage: process.env.INTELLIX_INVITATION_TEMPLATE_LANGUAGE || 'en',
  requestTimeoutMs: parseInt(process.env.INTELLIX_REQUEST_TIMEOUT_MS || '10000', 10),
  assistant: {
    enabled: process.env.WHATSAPP_ASSISTANT_ENABLED === 'true',
    phoneNumberId: (process.env.WHATSAPP_ASSISTANT_PHONE_NUMBER_ID || '').trim(),
    platformTextEnabled: process.env.WHATSAPP_ASSISTANT_PLATFORM_TEXT_ENABLED === 'true',
    workspaceTextEnabled: process.env.WHATSAPP_ASSISTANT_WORKSPACE_TEXT_ENABLED === 'true',
    interactiveEnabled: process.env.WHATSAPP_ASSISTANT_INTERACTIVE_ENABLED === 'true',
    templateFallbackEnabled: process.env.WHATSAPP_ASSISTANT_TEMPLATE_FALLBACK_ENABLED === 'true',
    sessionSafetyMarginSeconds: parseInt(
      process.env.WHATSAPP_ASSISTANT_SESSION_SAFETY_MARGIN_SECONDS || '60',
      10,
    ),
    maxTextLength: parseInt(process.env.WHATSAPP_ASSISTANT_MAX_TEXT_LENGTH || '4096', 10),
    draftingEnabled: process.env.WHATSAPP_ASSISTANT_DRAFTING_ENABLED === 'true',
    platformVoiceEnabled: process.env.WHATSAPP_ASSISTANT_PLATFORM_VOICE_ENABLED === 'true',
    workspaceVoiceEnabled: process.env.WHATSAPP_ASSISTANT_WORKSPACE_VOICE_ENABLED === 'true',
    /** Rollout: workspaces whose administrators may switch the assistant on. Empty = none, * = every workspace. */
    pilotWorkspaceIds: list(process.env.WHATSAPP_ASSISTANT_PILOT_WORKSPACE_IDS),
    /** Conversations handled at the same time by one server, apart from the other integration jobs. */
    concurrency: parseInt(process.env.WHATSAPP_ASSISTANT_CONCURRENCY || '4', 10),
    messagesPerMinute: parseInt(process.env.WHATSAPP_ASSISTANT_MESSAGES_PER_MINUTE || '10', 10),
    maxAudioSeconds: parseInt(process.env.WHATSAPP_ASSISTANT_MAX_AUDIO_SECONDS || '120', 10),
    maxAudioBytes: parseInt(process.env.WHATSAPP_ASSISTANT_MAX_AUDIO_BYTES || '2097152', 10),
    /** Extra hosts the provider may serve media from. Access tokens are never sent anywhere else. */
    mediaHosts: list(process.env.WHATSAPP_ASSISTANT_MEDIA_HOSTS),
  },
  appWebUrl: process.env.APP_WEB_URL || 'http://localhost:3000',
  emailApiUrl: process.env.EMAIL_API_URL || '',
  emailApiKey: process.env.EMAIL_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'noreply@taskflow.local',
}));
