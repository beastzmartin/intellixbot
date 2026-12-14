/**
 * Authoritative Web & Mobile Feature Parity Registry.
 *
 * Categorizes every audited product workflow, RBAC capability, and native hardware
 * integration strictly without faking unsupported capabilities or duplicating complex
 * web administration screens onto Mobile.
 */

import type {ConfirmedScope} from '../features/workspaces/types';

import {evaluateCapability, type CapabilityId, type OrganizationAnswers} from './capabilities';

export type FeatureParityStatus =
  | 'Supported'
  | 'Partially supported'
  | 'Web-only by design'
  | 'Pending native implementation'
  | 'Disabled by permission'
  | 'Unavailable by plan';

export interface FeatureParityEntry {
  readonly id: string;
  readonly domain:
    | 'core_work'
    | 'personal_analytics'
    | 'attendance_location'
    | 'collaboration_ai'
    | 'hrms_workplace'
    | 'administration'
    | 'native_platform';
  readonly label: string;
  readonly baselineStatus: Extract<
    FeatureParityStatus,
    'Supported' | 'Partially supported' | 'Web-only by design' | 'Pending native implementation'
  >;
  readonly capabilityId?: CapabilityId | undefined;
  readonly moduleKey?: string | undefined;
  readonly webRoute?: string | undefined;
  readonly mobileRoute?: string | undefined;
  readonly webHandoffNote?: string | undefined;
  readonly nativeDependency?: string | undefined;
  readonly notes: string;
}

export interface NativeRuntimeFlags {
  readonly platform: 'ios' | 'android' | 'web';
  readonly hasNativeAudioRecorder?: boolean;
  readonly hasNativeAudioPlayer?: boolean;
  readonly hasNativeSpeechRecognizer?: boolean;
  readonly hasNativeCamera?: boolean;
  readonly hasNativeQrScanner?: boolean;
  readonly hasNativeLocation?: boolean;
  readonly hasBackgroundLocation?: boolean;
  readonly hasNativePushTokens?: boolean;
  readonly hasDocumentPicker?: boolean;
  readonly hasDocumentViewer?: boolean;
  readonly hasSecureStorage?: boolean;
}

export const FEATURE_PARITY_REGISTRY: ReadonlyArray<FeatureParityEntry> = [
  // Core Work
  {
    id: 'tasks.core',
    domain: 'core_work',
    label: 'Tasks, Subtasks, Checklists & Activity',
    baselineStatus: 'Supported',
    capabilityId: 'tasks.read',
    moduleKey: 'tasks',
    webRoute: '/tasks',
    mobileRoute: 'TasksTab/TasksHome',
    notes: 'Full read, create, update, comment, checklist execution and proof submission parity.',
  },
  {
    id: 'tasks.calendar',
    domain: 'core_work',
    label: 'Task & Schedule Calendar',
    baselineStatus: 'Supported',
    capabilityId: 'calendar.read',
    moduleKey: 'calendar',
    webRoute: '/calendar',
    mobileRoute: 'WorkspaceTab/Calendar',
    notes: 'Interactive schedule and deadline view across Web and Mobile.',
  },
  {
    id: 'tasks.templates',
    domain: 'core_work',
    label: 'Task Templates',
    baselineStatus: 'Partially supported',
    capabilityId: 'templates.read',
    moduleKey: 'tasks',
    webRoute: '/templates',
    mobileRoute: 'TasksTab/TaskTemplates',
    webHandoffNote: 'Bulk template JSON/schema authoring is optimized for Web.',
    notes: 'Mobile supports template selection and creation; full template builder lives on Web.',
  },
  {
    id: 'projects.core',
    domain: 'core_work',
    label: 'Projects, Folders, Milestones & Public Membership Request',
    baselineStatus: 'Supported',
    capabilityId: 'projects.read',
    moduleKey: 'projects',
    webRoute: '/projects',
    mobileRoute: 'ProjectsTab/ProjectsHome',
    notes: 'View-only public projects enforced uniformly; membership request workflow parity.',
  },
  {
    id: 'archive_trash',
    domain: 'core_work',
    label: 'Archive & Trash Recovery',
    baselineStatus: 'Web-only by design',
    moduleKey: 'tasks',
    webRoute: '/archive',
    webHandoffNote: 'Open Intellix.Bot on Web to bulk-restore or permanently purge archived/trashed tasks.',
    notes: 'Destructive/bulk recovery management intentionally scoped to Web.',
  },

  // Personal & Analytics
  {
    id: 'personal.billing',
    domain: 'personal_analytics',
    label: 'Personal Workspace Plan, Quota & AI Credits',
    baselineStatus: 'Supported',
    capabilityId: 'billing.read',
    webRoute: '/billing',
    mobileRoute: 'MoreTab/Billing',
    notes: 'Personal owners view personal quotas, consents and AI credits without org billing permissions.',
  },
  {
    id: 'personal.analytics',
    domain: 'personal_analytics',
    label: 'Personal Task Analytics (/me/analytics)',
    baselineStatus: 'Supported',
    capabilityId: 'analytics.personal',
    webRoute: '/analytics',
    mobileRoute: 'WorkspaceTab/Analytics',
    notes: 'Consistent non-guest/non-client personal productivity metrics on Web and Mobile without analytics.read.',
  },
  {
    id: 'dashboards.private',
    domain: 'personal_analytics',
    label: 'Personal Private Dashboards',
    baselineStatus: 'Supported',
    capabilityId: 'dashboard.read',
    webRoute: '/dashboards',
    mobileRoute: 'WorkspaceTab/Dashboard',
    notes: 'Private personal views separated from shared workspace boards.',
  },
  {
    id: 'analytics.organizational',
    domain: 'personal_analytics',
    label: 'Team, Project & Department Analytics',
    baselineStatus: 'Supported',
    capabilityId: 'analytics.read',
    moduleKey: 'reports',
    webRoute: '/analytics',
    mobileRoute: 'WorkspaceTab/Analytics',
    notes: 'Gated by analytics.read and reports module.',
  },

  // Attendance & Location
  {
    id: 'attendance.self_service',
    domain: 'attendance_location',
    label: 'Attendance Check-In/Out (GPS, Selfie, QR, Offline)',
    baselineStatus: 'Supported',
    capabilityId: 'attendance.checkIn',
    moduleKey: 'attendance',
    webRoute: '/attendance',
    mobileRoute: 'WorkspaceTab/Attendance',
    notes: 'Multi-factor verification combinations enforced server-side with offline outbox.',
  },
  {
    id: 'attendance.team_ops',
    domain: 'attendance_location',
    label: 'Team Attendance, Crew & Field Duty Operations',
    baselineStatus: 'Supported',
    capabilityId: 'attendance.team',
    moduleKey: 'attendance',
    webRoute: '/attendance/operations',
    mobileRoute: 'WorkspaceTab/TeamAttendance',
    notes: 'Team board, approval decisions, and field duty monitoring on Web & Mobile.',
  },
  {
    id: 'attendance.admin_settings',
    domain: 'attendance_location',
    label: 'Attendance Policies, Geofences & Biometric Hardware Rules',
    baselineStatus: 'Web-only by design',
    moduleKey: 'attendance',
    webRoute: '/attendance/settings',
    webHandoffNote: 'Configure complex geofence polygons, shifts and hardware terminals from the Web Attendance Settings panel.',
    notes: 'Complex multi-site policy/device configuration intentionally Web-only.',
  },
  {
    id: 'leave.core',
    domain: 'attendance_location',
    label: 'Leave Application, Balances & Manager Approvals',
    baselineStatus: 'Supported',
    capabilityId: 'leave.view',
    moduleKey: 'leave',
    webRoute: '/leave',
    mobileRoute: 'WorkspaceTab/Leave',
    notes: 'Full leave workflow parity across Web & Mobile.',
  },
  {
    id: 'location_intel.self',
    domain: 'attendance_location',
    label: 'My Location Tracking & Consent',
    baselineStatus: 'Supported',
    capabilityId: 'locationIntel.self',
    moduleKey: 'employees',
    webRoute: '/location-intelligence/me',
    mobileRoute: 'WorkspaceTab/MyTracking',
    notes: 'Consent-gated tracking status, timeline, gap explanations, and foreground/background capture.',
  },
  {
    id: 'location_intel.admin',
    domain: 'attendance_location',
    label: 'Location Intelligence Rules, Places & Compliance Reports',
    baselineStatus: 'Web-only by design',
    moduleKey: 'employees',
    webRoute: '/location-intelligence/settings',
    webHandoffNote: 'Manage tracking policies, places, and CSV/PDF fleet exports on Web.',
    notes: 'Administrative fleet policy setup is Web-only by design.',
  },

  // Collaboration & AI
  {
    id: 'approvals.core',
    domain: 'collaboration_ai',
    label: 'Approvals Inbox & Multi-Stage Decisions',
    baselineStatus: 'Supported',
    capabilityId: 'approvals.read',
    moduleKey: 'approvals',
    webRoute: '/approvals',
    mobileRoute: 'ApprovalsTab/ApprovalsInbox',
    notes: 'Offline-capable idempotent approvals with stage history.',
  },
  {
    id: 'ideas.core',
    domain: 'collaboration_ai',
    label: 'Ideas Pipeline, Voting & Promotion',
    baselineStatus: 'Supported',
    capabilityId: 'ideas.read',
    moduleKey: 'ideas',
    webRoute: '/ideas',
    mobileRoute: 'MoreTab/IdeasHome',
    notes: 'Full idea creation, voice structuring, review and promotion.',
  },
  {
    id: 'ai.assistant',
    domain: 'collaboration_ai',
    label: 'AI Assistant, Voice Task Capture & Live Dictation',
    baselineStatus: 'Supported',
    capabilityId: 'ai.use',
    moduleKey: 'ai',
    webRoute: '/tasks',
    mobileRoute: 'WorkspaceTab/AiAssistant',
    notes: 'Supports recorded cloud transcription and OS live dictation (`AtmpSpeechRecognizer`).',
  },
  {
    id: 'reports.viewer',
    domain: 'collaboration_ai',
    label: 'Generated Reports View & Export',
    baselineStatus: 'Supported',
    capabilityId: 'reports.access',
    moduleKey: 'reports',
    webRoute: '/reports',
    mobileRoute: 'WorkspaceTab/Reports',
    notes: 'CSV share sheet plus native authenticated document viewer for PDF/XLSX.',
  },
  {
    id: 'automations.studio',
    domain: 'collaboration_ai',
    label: 'Automation Studio Visual Rule Builder',
    baselineStatus: 'Web-only by design',
    moduleKey: 'automation',
    webRoute: '/automations',
    webHandoffNote: 'Build, simulate and publish multi-branch workflow automation rules in the Web Automation Studio.',
    notes: 'Node/rule graph editor requires desktop viewport.',
  },

  // My Workplace & HRMS
  {
    id: 'workplace.self_service',
    domain: 'hrms_workplace',
    label: 'My Workplace Employee Self-Service Hub',
    baselineStatus: 'Supported',
    capabilityId: 'workplace.home',
    webRoute: '/my-workplace',
    mobileRoute: 'WorkspaceTab/MyWorkplace',
    notes: 'Strictly employee self-service governed independently of admin HRMS visibility.',
  },
  {
    id: 'hrms.manager_mobile',
    domain: 'hrms_workplace',
    label: 'HRMS Manager Hub, Directory, Shifts, Leave & Policies',
    baselineStatus: 'Supported',
    capabilityId: 'hrms.view',
    moduleKey: 'hrms',
    webRoute: '/hrms',
    mobileRoute: 'WorkspaceTab/HrmsHome',
    notes: 'Operational employee & manager HRMS workflows on Mobile.',
  },
  {
    id: 'hrms.admin_payroll_recruitment',
    domain: 'hrms_workplace',
    label: 'HRMS Payroll Runs, Recruitment Pipeline, Performance Cycles & Settings',
    baselineStatus: 'Web-only by design',
    capabilityId: 'hrms.payroll',
    moduleKey: 'hrms',
    webRoute: '/hrms/payroll',
    webHandoffNote: 'Run payroll batches, manage applicant pipelines, calibrate appraisals and configure HR rules on Web.',
    notes: 'Complex multi-column HR batch administration is Web-only by design.',
  },

  // Administration
  {
    id: 'admin.team_access_and_roles',
    domain: 'administration',
    label: 'Team Access Controls, Custom Roles & Permission Preview',
    baselineStatus: 'Web-only by design',
    capabilityId: 'people.moduleAccess',
    webRoute: '/people',
    webHandoffNote: 'Inspect Team/Lead/Custom role permission matrices and access explanations in Web People & Team Access.',
    notes: 'Enterprise RBAC matrix editor is Web-only by design.',
  },
  {
    id: 'admin.integrations',
    domain: 'administration',
    label: 'Workspace Integrations & WhatsApp Assistant Config',
    baselineStatus: 'Web-only by design',
    moduleKey: 'integrations',
    webRoute: '/integrations',
    webHandoffNote: 'Connect Slack, WhatsApp, webhooks and API keys from the Web Integrations hub.',
    notes: 'OAuth/webhook setup is Web-only by design.',
  },
  {
    id: 'billing.org_checkout',
    domain: 'administration',
    label: 'Organizational Subscription Checkout, Wallet & Seat Assignment',
    baselineStatus: 'Partially supported',
    capabilityId: 'billing.read',
    moduleKey: 'billing',
    webRoute: '/billing',
    mobileRoute: 'MoreTab/Billing',
    webHandoffNote: 'Plan upgrades, wallet top-ups, payment proof submission and PDF invoices are managed on Web.',
    notes: 'Mobile shows plan/seats/wallet overview; financial mutations live on Web.',
  },
  {
    id: 'admin.client_portal',
    domain: 'administration',
    label: 'External Client Portal Management',
    baselineStatus: 'Web-only by design',
    capabilityId: 'clients.read',
    moduleKey: 'clients',
    webRoute: '/clients',
    webHandoffNote: 'Manage external clients and client-portal access from Web.',
    notes: 'External portal management is Web-only by design.',
  },

  // Native Hardware Capabilities (Track B §2)
  {
    id: 'native.voice_recording',
    domain: 'native_platform',
    label: 'Voice Recording (AAC/M4A & MediaRecorder)',
    baselineStatus: 'Supported',
    nativeDependency: 'AtmpAudioRecorder (AVAudioRecorder / MediaRecorder)',
    notes: 'Pure iOS/Android OS SDK implementation + Web MediaRecorder.',
  },
  {
    id: 'native.audio_playback',
    domain: 'native_platform',
    label: 'Authenticated Audio Playback',
    baselineStatus: 'Supported',
    nativeDependency: 'AtmpAudioPlayer (AVPlayer / MediaPlayer)',
    notes: 'Pure iOS/Android OS SDK with Bearer headers and live progress events.',
  },
  {
    id: 'native.live_transcription',
    domain: 'native_platform',
    label: 'Live Audio Transcription',
    baselineStatus: 'Supported',
    nativeDependency: 'AtmpSpeechRecognizer (SFSpeechRecognizer / android.speech.SpeechRecognizer)',
    notes: 'Pure iOS/Android OS speech engines + browser SpeechRecognition when available.',
  },
  {
    id: 'native.camera_selfie',
    domain: 'native_platform',
    label: 'Camera-Based Attendance Selfies (Live Front Only)',
    baselineStatus: 'Supported',
    nativeDependency: 'AtmpCamera (UIImagePickerController front / Camera2 AtmpCameraActivity)',
    notes: 'Enforces live front-camera capture with zero gallery fallback.',
  },
  {
    id: 'native.qr_scanner',
    domain: 'native_platform',
    label: 'Kiosk QR Code Scanning',
    baselineStatus: 'Partially supported',
    nativeDependency: 'iOS AVFoundation built-in; Android requires PROPOSED com.google.mlkit:barcode-scanning + CameraX',
    notes: 'iOS scans natively via AVCaptureMetadataOutput; Android fails closed cleanly pending PROPOSED ML Kit dependency.',
  },
  {
    id: 'native.foreground_gps',
    domain: 'native_platform',
    label: 'Foreground GPS & Mock Detection',
    baselineStatus: 'Supported',
    nativeDependency: 'AtmpLocation (CLLocationManager / LocationManager)',
    notes: 'Fresh single fix (maximumAgeMs: 0), approximate-location awareness, OS mock/spoof flags.',
  },
  {
    id: 'native.background_location',
    domain: 'native_platform',
    label: 'Authorized Background Location Tracking',
    baselineStatus: 'Supported',
    nativeDependency: 'AtmpLocation (Always auth + blue indicator / AtmpLocationService foreground service)',
    notes: 'Enforces explicit employee disclosure acceptance, workspace policy, and OS Always permission.',
  },
  {
    id: 'native.push_notifications',
    domain: 'native_platform',
    label: 'Mobile Push Notifications',
    baselineStatus: 'Partially supported',
    nativeDependency: 'PROPOSED @react-native-firebase/app + @react-native-firebase/messaging + google-services.json / GoogleService-Info.plist',
    notes: 'OS notification permissions + APNs hook implemented; Firebase FCM token registration requires PROPOSED Firebase config/SDK.',
  },
  {
    id: 'native.file_picker_upload',
    domain: 'native_platform',
    label: 'File Selection & Multipart Uploads',
    baselineStatus: 'Supported',
    nativeDependency: '@react-native-documents/picker + AtmpDocumentPicker (SAF / UIDocumentPickerViewController)',
    notes: 'Copies content:// security-scoped streams into app cache for reliable uploads.',
  },
  {
    id: 'native.document_viewer',
    domain: 'native_platform',
    label: 'Authenticated Document Viewing',
    baselineStatus: 'Supported',
    nativeDependency: 'AtmpDocumentViewer (QLPreviewController / FileProvider ACTION_VIEW)',
    notes: 'Downloads over Bearer auth into protected temp cache; never leaks tokens in intents or URLs.',
  },
  {
    id: 'native.secure_storage',
    domain: 'native_platform',
    label: 'Hardware-Backed Secure Token Storage',
    baselineStatus: 'Supported',
    nativeDependency: 'react-native-keychain (iOS Keychain / Android Keystore)',
    notes: 'Never falls back to unencrypted AsyncStorage.',
  },
  {
    id: 'native.connectivity_offline',
    domain: 'native_platform',
    label: 'Network Connectivity Detection & Scoped Offline Queue',
    baselineStatus: 'Supported',
    nativeDependency: '@react-native-community/netinfo + workspace-scoped outbox',
    notes: 'Checks internet reachability and isolates queued offline mutations by workspace/org/account.',
  },
  {
    id: 'native.deep_links',
    domain: 'native_platform',
    label: 'Deep Links & Universal / App Links',
    baselineStatus: 'Supported',
    nativeDependency: 'atmp:// scheme + https://app.atmp.io App Links / Associated Domains',
    notes: 'Enforces scheme/host allowlist, workspace isolation, and post-navigation capability checks.',
  },
];

export function resolveFeatureParity(
  entry: FeatureParityEntry,
  scope: ConfirmedScope | null,
  orgAnswers: OrganizationAnswers,
  runtime?: NativeRuntimeFlags,
): FeatureParityStatus {
  // 1. Check plan entitlement if moduleKey exists and workspace context reports plan availability
  if (scope != null && entry.moduleKey != null && scope.moduleAvailability != null) {
    const avail = scope.moduleAvailability[entry.moduleKey];
    if (
      avail != null &&
      !avail.available &&
      /PLAN|UPGRADE|FEATURE_NOT_AVAILABLE|SUBSCRIPTION/i.test(avail.reasonCode ?? '')
    ) {
      return 'Unavailable by plan';
    }
  }

  // 2. Check RBAC & workspace module enablement
  if (entry.capabilityId != null) {
    const capState = evaluateCapability(entry.capabilityId, scope, orgAnswers);
    if (capState === 'denied') {
      return 'Disabled by permission';
    }
  }

  // 3. Check native build capability linkage where relevant
  if (runtime != null && entry.domain === 'native_platform') {
    if (entry.id === 'native.qr_scanner' && runtime.platform === 'android' && !runtime.hasNativeQrScanner) {
      return 'Pending native implementation';
    }
    if (entry.id === 'native.push_notifications' && !runtime.hasNativePushTokens) {
      return 'Pending native implementation';
    }
    if (entry.id === 'native.camera_selfie' && runtime.hasNativeCamera === false) {
      return 'Pending native implementation';
    }
    if (entry.id === 'native.voice_recording' && runtime.hasNativeAudioRecorder === false) {
      return 'Pending native implementation';
    }
    if (entry.id === 'native.live_transcription' && runtime.hasNativeSpeechRecognizer === false) {
      return 'Pending native implementation';
    }
    if (entry.id === 'native.foreground_gps' && runtime.hasNativeLocation === false) {
      return 'Pending native implementation';
    }
    if (entry.id === 'native.background_location' && runtime.hasBackgroundLocation === false) {
      return 'Pending native implementation';
    }
    if (entry.id === 'native.document_viewer' && runtime.hasDocumentViewer === false) {
      return 'Pending native implementation';
    }
  }

  return entry.baselineStatus;
}

export function getWebHandoffUrl(entry: FeatureParityEntry, webOrigin: string): string | null {
  if (entry.webRoute == null) {
    return null;
  }
  const base = webOrigin.replace(/\/+$/, '');
  return `${base}${entry.webRoute}`;
}
