import type { NotificationEventDescriptor } from '../notifications/constants/notification.types';
import { LI_EVENTS } from './location-intel.constants';

const CH: NotificationEventDescriptor['availableChannels'] = ['IN_APP', 'EMAIL', 'WEB_PUSH', 'MOBILE_PUSH'];

/**
 * Recipients are always passed explicitly by the module (managers re-checked against
 * location_intel permissions and scope), so the defaults name nobody.
 */
const base = {
  module: 'LOCATION_INTELLIGENCE',
  category: 'LOCATION',
  availableChannels: CH,
  defaultChannels: ['IN_APP'] as NotificationEventDescriptor['defaultChannels'],
  defaultRecipients: [] as NotificationEventDescriptor['defaultRecipients'],
  classification: 'OPTIONAL' as NotificationEventDescriptor['classification'],
  defaultEnabled: true,
  supportedOptions: { supportsRules: false, supportsDigest: true },
};

export const LOCATION_NOTIFICATION_EVENTS: NotificationEventDescriptor[] = [
  {
    ...base,
    eventKey: LI_EVENTS.GEOFENCE_ENTRY,
    displayName: 'Arrived at a place',
    description: 'A tracked team member entered a geofenced place that has arrival alerts on.',
    defaultPriority: 'LOW',
    availableVariables: ['user_name', 'place_name', 'event_time', 'action_url'],
    defaultTitleTemplate: '{{user_name}} arrived at {{place_name}}',
    defaultBodyTemplate: '{{user_name}} entered {{place_name}}.',
    defaultEmailSubject: '{{user_name}} arrived at {{place_name}}',
    defaultDeepLink: '/location-intelligence',
  } as NotificationEventDescriptor,
  {
    ...base,
    eventKey: LI_EVENTS.GEOFENCE_EXIT,
    displayName: 'Left a place',
    description: 'A tracked team member left a geofenced place that has departure alerts on.',
    defaultPriority: 'LOW',
    availableVariables: ['user_name', 'place_name', 'event_time', 'action_url'],
    defaultTitleTemplate: '{{user_name}} left {{place_name}}',
    defaultBodyTemplate: '{{user_name}} left {{place_name}}.',
    defaultEmailSubject: '{{user_name}} left {{place_name}}',
    defaultDeepLink: '/location-intelligence',
  } as NotificationEventDescriptor,
  {
    ...base,
    eventKey: LI_EVENTS.GEOFENCE_DWELL,
    displayName: 'Long stay at a place',
    description: 'A tracked team member stayed at a geofenced place longer than its dwell time.',
    defaultPriority: 'MEDIUM',
    availableVariables: ['user_name', 'place_name', 'dwell_minutes', 'event_time', 'action_url'],
    defaultTitleTemplate: '{{user_name}} has been at {{place_name}} for {{dwell_minutes}} min',
    defaultBodyTemplate: '{{user_name}} has stayed at {{place_name}} for more than {{dwell_minutes}} minutes.',
    defaultEmailSubject: '{{user_name}} at {{place_name}} for {{dwell_minutes}} min',
    defaultDeepLink: '/location-intelligence',
  } as NotificationEventDescriptor,
  {
    ...base,
    eventKey: LI_EVENTS.GAP_REPORTED,
    displayName: 'Missing location explained',
    description: 'A team member explained a period without location data and it needs review.',
    defaultPriority: 'MEDIUM',
    availableVariables: ['user_name', 'action_url'],
    defaultTitleTemplate: '{{user_name}} explained missing location data',
    defaultBodyTemplate: 'Review the explanation from {{user_name}}.',
    defaultEmailSubject: 'Location exception from {{user_name}}',
    defaultDeepLink: '/location-intelligence/exceptions',
  } as NotificationEventDescriptor,
  {
    ...base,
    eventKey: LI_EVENTS.GAP_REVIEWED,
    displayName: 'Location explanation reviewed',
    description: 'Your explanation for missing location data was accepted or rejected.',
    defaultPriority: 'MEDIUM',
    availableVariables: ['decision_status', 'review_note', 'action_url'],
    defaultTitleTemplate: 'Your location explanation was {{decision_status}}',
    defaultBodyTemplate: 'Your explanation for missing location data was {{decision_status}}. {{review_note}}',
    defaultEmailSubject: 'Location explanation {{decision_status}}',
    defaultDeepLink: '/location-intelligence/me',
  } as NotificationEventDescriptor,
];
