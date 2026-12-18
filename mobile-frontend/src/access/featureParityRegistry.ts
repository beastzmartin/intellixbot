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
  | 'Planned'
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
    'Supported' | 'Partially supported' | 'Web-only by design' | 'Pending native implementation' | 'Planned'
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
    baselineStatus: 'Planned',
    capabilityId: 'calendar.read',
    moduleKey: 'calendar',
    webRoute: '/calendar',
    webHandoffNote: 'Open the Calendar on Web. Due dates show on task lists and My Day in the app.',
    notes: 'No calendar screen exists in the mobile app yet, and the app does not sync with any device or external calendar.',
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
    notes: 'Directory views All, Mine, Managed by me, Recently viewed, Active, Overdue, On hold, Starred, Client, Internal, Done, Archived (first 100 per view; search narrows). Detail tabs: overview, tasks, structure (folders and task lists), milestones, people, files, discussion, activity. Public projects stay view-only.',
  },
  {
    id: 'approvals.reports',
    domain: 'administration',
    label: 'Approval Reports (volumes, overdue, turnaround, approvers)',
    baselineStatus: 'Supported',
    capabilityId: 'approvals.reports',
    webRoute: '/approvals',
    mobileRoute: 'MoreTab/ApprovalReports',
    notes: 'Eight server reports with 30/90-day or all-time periods, shown as cards; rows limited to approvals the viewer can see. CSV export on Web.',
  },
  {
    id: 'approvals.rules_admin',
    domain: 'administration',
    label: 'Approval Rules, Workflows, Templates, Versions & Simulation',
    baselineStatus: 'Web-only by design',
    webRoute: '/approvals',
    webHandoffNote: 'Build, simulate, publish and version approval rules on Web.',
    notes: 'Approving, delegating, escalating, bulk decisions and comments work on mobile; rule authoring stays on Web.',
  },
  {
    id: 'automations.quick_rules',
    domain: 'administration',
    label: 'Automations (Quick Rules): rules, runs, usage, on/off',
    baselineStatus: 'Partially supported',
    capabilityId: 'automations.read',
    webRoute: '/automations',
    mobileRoute: 'MoreTab/Automations',
    webHandoffNote: 'Create, edit, test and publish rules in the Web Quick Rules form.',
    notes: 'Mobile lists rules with plan usage, shows each rule’s recent live runs and switches published rules on or off. No canvas builder anywhere (owner decision DEC-300/301).',
  },
  {
    id: 'organization.hub',
    domain: 'administration',
    label: 'Organization Hub (members, workspaces, structure shortcuts)',
    baselineStatus: 'Partially supported',
    capabilityId: 'organization.read',
    webRoute: '/people',
    mobileRoute: 'MoreTab/OrganizationHub',
    webHandoffNote: 'Change organization roles, transfer ownership, create workspaces and edit organization settings on Web.',
    notes: 'Mobile shows the organization profile, visible workspaces and members (no phone numbers), and suspends, reactivates or removes members with confirmation. Departments, teams, org chart and invitations open their existing screens.',
  },
  {
    id: 'archive_trash',
    domain: 'core_work',
    label: 'Archive & Trash Recovery',
    baselineStatus: 'Partially supported',
    capabilityId: 'tasks.archiveView',
    moduleKey: 'tasks',
    webRoute: '/archive',
    mobileRoute: 'TasksTab/TaskArchive',
    webHandoffNote: 'Permanently delete trashed tasks from Web.',
    notes: 'Mobile lists archived and trashed tasks, unarchives (bulk selection) and restores from trash. Permanent deletion stays on Web.',
  },

  {
    id: 'tasks.views',
    domain: 'core_work',
    label: 'Task Views & Server Filters',
    baselineStatus: 'Supported',
    capabilityId: 'tasks.read',
    moduleKey: 'tasks',
    webRoute: '/tasks',
    mobileRoute: 'TasksTab/TasksHome',
    notes: 'All, My Tasks, Created by me, Assigned by me, Watching, Team; list and board; status, priority, assignee, project, due, completion, recurring, needs-proof and approval filters; saved views. No task favourites exist on the server.',
  },
  {
    id: 'tasks.workload_confirmation',
    domain: 'core_work',
    label: 'Workload Warnings on Assignment',
    baselineStatus: 'Supported',
    capabilityId: 'tasks.create',
    moduleKey: 'tasks',
    webRoute: '/tasks',
    mobileRoute: 'TasksTab/TasksHome',
    notes: 'Create and add-assignee ask before assigning over a CONFIRM workload policy and resend with an explicit override; BLOCK is never overridable.',
  },
  {
    id: 'tasks.proof_ai_summary',
    domain: 'collaboration_ai',
    label: 'AI Summary of Completion Evidence (advisory)',
    baselineStatus: 'Supported',
    capabilityId: 'tasks.approve',
    moduleKey: 'tasks',
    webRoute: '/tasks',
    mobileRoute: 'TasksTab/TaskDetail',
    notes: 'Reviewers can ask for an advisory summary of the proof under review; it never approves, rejects or changes the proof.',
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
    notes: 'Consent-gated tracking status, journey timeline (estimated distance, no-data periods never filled in), gap explanations. Background capture uses the AtmpLocation foreground service / iOS Always permission and has not been verified on a device.',
  },
  {
    id: 'location_intel.team',
    domain: 'attendance_location',
    label: 'Team Location Status & Journey History',
    baselineStatus: 'Partially supported',
    capabilityId: 'locationIntel.live',
    moduleKey: 'employees',
    webRoute: '/location-intelligence',
    mobileRoute: 'MoreTab/TeamLocation',
    webHandoffNote: 'Use Web for the map, route playback, heatmap and exports.',
    notes: 'Mobile lists people in scope with status, reading age and accuracy, and (with history permission) each person’s journey; every history view is audited by the server. No map on mobile (no approved map SDK).',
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
    label: 'AI Assistant: writing tools, voice task capture, usage & credits',
    baselineStatus: 'Supported',
    capabilityId: 'ai.use',
    moduleKey: 'ai',
    webRoute: '/tasks',
    mobileRoute: 'WorkspaceTab/AiAssistant',
    notes:
      'Write, summarise, rewrite (the server’s 8 modes) and translate with original-vs-result review; AI usage, credits, limits and unavailable features from GET /ai/billing (Part 13 fixed a schema that showed "—" for every figure). Voice: record-then-transcribe through the backend. OS live dictation (`AtmpSpeechRecognizer`) is in the iOS and Android sources but has not been built or run on a device.',
  },
  {
    id: 'ai.ask',
    domain: 'collaboration_ai',
    label: 'Ask about my work (AI questions over your own data)',
    baselineStatus: 'Partially supported',
    capabilityId: 'ai.use',
    moduleKey: 'ai',
    mobileRoute: 'WorkspaceTab/AiAsk',
    notes:
      'Native conversation over POST /ai/ask: read-only lookups run as the caller (tasks, deadlines, task status, attendance, project progress, report figures), advisory label, lookups shown, stop/edit/ask again/share. History is on this device only per account and workspace, kept 30 days, wiped on sign-out. Not available: streaming, attachments and record links (the endpoint takes text only and returns no record ids), and approvals/HR lookups.',
  },
  {
    id: 'ai.expense_extraction',
    domain: 'collaboration_ai',
    label: 'AI receipt / expense extraction',
    baselineStatus: 'Planned',
    moduleKey: 'hrms',
    webHandoffNote: 'Not on Web either: enter expense details by hand (Web or mobile); duplicate receipts are still detected.',
    notes: 'No backend extraction API exists (only duplicate-receipt detection). Needs a vision-capable AI extraction endpoint first.',
  },
  {
    id: 'notifications.delivery_center',
    domain: 'administration',
    label: 'Notification delivery center (status, attempts, retry)',
    baselineStatus: 'Supported',
    capabilityId: 'notifications.logs',
    webRoute: '/alerts-wallet',
    mobileRoute: 'MoreTab/NotificationDeliveries',
    notes:
      'Server-side filters (status, channel, module, search) and pagination with server totals; detail with route, attempts and billing (billing rights only); retry only for failed/expired and only with notifications.retry; unknown outcomes are decided (sent / not sent), never retried.',
  },
  {
    id: 'notifications.analytics',
    domain: 'administration',
    label: 'Notification analytics',
    baselineStatus: 'Partially supported',
    capabilityId: 'notifications.logs',
    webRoute: '/alerts-wallet',
    mobileRoute: 'MoreTab/NotificationAnalytics',
    webHandoffNote: 'Exports stay on the web.',
    notes: 'Volume, provider-confirmed vs accepted, failures, top errors, median send time, sender split and wallet reconciliation (billing rights) over 7/30/90 days from the server aggregation.',
  },
  {
    id: 'notifications.admin_config',
    domain: 'administration',
    label: 'Notification rules, templates, events, escalations, digests',
    baselineStatus: 'Web-only by design',
    webRoute: '/notifications',
    webHandoffNote: 'Configured in Notifications on the web; mobile keeps personal preferences, quiet hours, sender modes and spend controls.',
    notes: 'Template/rule editors carry provider-specific fields the mobile forms cannot preserve safely.',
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
    label: 'Automation Rule Authoring (Quick Rules form)',
    baselineStatus: 'Web-only by design',
    moduleKey: 'automation',
    webRoute: '/automations',
    webHandoffNote: 'Create, edit, test and publish When → If → Then rules in the Web Quick Rules form.',
    notes: 'The old canvas studio was removed (DEC-300); Quick Rules is a form, not a graph. Mobile views rules and runs and switches rules on/off (see automations.quick_rules).',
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
    id: 'hrms.expenses_loans',
    domain: 'hrms_workplace',
    label: 'Expense Claims (with receipts and AI reading) & Salary Advances / Loans',
    baselineStatus: 'Supported',
    capabilityId: 'hrms.expensesApply',
    moduleKey: 'hrms',
    webRoute: '/hrms/payroll',
    mobileRoute: 'MoreTab/HrmsExpenses',
    notes: 'Claims attach a receipt photo or PDF (required above the category threshold); AI can pre-fill a claim from a receipt photo for the person to check (advisory, AI limits and wallet apply). Employees request and withdraw their own advances or loans; approvers decide claims. Payroll runs stay on Web.',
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
    label: 'Integrations hub (Google Calendar, WhatsApp Business, SMTP, MCP)',
    baselineStatus: 'Partially supported',
    capabilityId: 'integrations.hub',
    moduleKey: 'integrations',
    webRoute: '/integrations',
    mobileRoute: 'MoreTab/IntegrationsHub',
    webHandoffNote: 'Enter credentials (WhatsApp token, SMTP password, MCP auth), template mapping and MCP tool policy in Integrations on the web.',
    notes:
      'Mobile: catalog with server availability, connections with server health, provider connection test, pause/resume, disconnect with consequences, job history, activity log, MCP tool-call approvals, personal Google Calendar connect (browser consent, server-side state + PKCE) and resync. The backend has exactly five integrations; Sheets, Drive, Outlook, Teams, Tally, Zoho, Shopify, Razorpay, n8n/Make, custom REST and incoming/outgoing webhooks do not exist (an earlier row wrongly mentioned webhooks).',
  },
  {
    id: 'inventory.stock',
    domain: 'core_work',
    label: 'Inventory stock: balances, ledger, receive, issue, adjust',
    baselineStatus: 'Partially supported',
    capabilityId: 'inventory.stock',
    moduleKey: 'inventory',
    webRoute: '/inventory/stock',
    mobileRoute: 'MoreTab/InventoryStock',
    webHandoffNote: 'Transfers, reservations, returns, reversals, opening balances, item masters and valuation reports are on the web.',
    notes: 'Server dashboard figures, stock list (search, status, location, pagination), item stock by location, movements ledger, and receive/issue/adjust posted with idempotency keys. Batches, serials, physical counts, assets, suppliers, purchase requisitions and purchase orders do not exist in the backend yet.',
  },
  {
    id: 'inventory.assets_procurement',
    domain: 'core_work',
    label: 'Batches, serials, stock counts, assets, suppliers and purchasing',
    baselineStatus: 'Planned',
    moduleKey: 'inventory',
    webHandoffNote: 'Not on the web either; needs backend models and APIs first.',
    notes: 'No backend models for batches/expiry, serial numbers, count sessions, fixed assets or employee asset assignment, suppliers, purchase requisitions or purchase orders.',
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
    baselineStatus: 'Supported',
    nativeDependency: 'expo-camera barcode scanner (ML Kit on Android, AVFoundation on iOS); AtmpQrScanner on iOS',
    notes: 'Attendance QR uses the expo-camera scanner sheet (QrScanHost) wherever the native module is incomplete; the server verifies the signed kiosk code. Not yet tested on a physical device.',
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
    nativeDependency: '@react-native-firebase/app + messaging 21.14.0 (installed); needs google-services.json + GoogleService-Info.plist + APNs key in Firebase',
    notes: 'FCM tokens on Android and iOS, rotation, sign-out removal and deep links are implemented. Push stays off until the Firebase config files are added to the build; in-app notifications and live counts work without it.',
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
    id: 'native.google_sign_in',
    domain: 'native_platform',
    label: 'Google Sign-In (nonce-bound)',
    baselineStatus: 'Partially supported',
    nativeDependency: 'AtmpGoogleIdentity (Android Credential Manager / iOS GoogleSignIn 7.1)',
    notes: 'Signs the server nonce into the Google ID token. Needs the Android app SHA-1 and the iOS client id (URL scheme) registered in Google Cloud; hidden in builds without the native module.',
  },
  {
    id: 'native.biometric_lock',
    domain: 'native_platform',
    label: 'Biometric App Lock',
    baselineStatus: 'Supported',
    nativeDependency: 'react-native-keychain biometry (Face ID / Touch ID / Android BiometricPrompt)',
    notes: 'Optional lock over the stored session; never replaces server authentication. Not yet tested on a physical device.',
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
    baselineStatus: 'Partially supported',
    nativeDependency: 'atmp:// scheme (works); https App Links / Associated Domains need a verified domain',
    notes: 'atmp:// links and push taps open in-app with workspace and permission checks. https links are configured for app.atmp.io, which serves no assetlinks.json / apple-app-site-association, so they open in the browser until the owner picks the domain.',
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
