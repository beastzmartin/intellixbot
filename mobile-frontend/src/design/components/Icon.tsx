/**
 * The app's unified SVG icon set backed by `react-native-svg` +
 * `lucide-react-native` (DEC-226 approved). Every screen asks for an icon by
 * semantic name, keeping stroke weight and dark/light tint uniform.
 *
 * Icons are decorative: they are hidden from screen readers and the control
 * that holds them carries the accessibility label.
 */

import {
  Activity,
  AlertCircle,
  Archive,
  ArrowLeft,
  BarChart3,
  Bell,
  Bookmark,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Columns3,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Folder,
  Home,
  Inbox,
  Info,
  Key,
  Layers,
  Link2,
  List,
  ListChecks,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  Mic,
  Monitor,
  MoreHorizontal,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Share2,
  Shield,
  Sliders,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  User,
  Users,
  Volume2,
  X,
  type LucideProps,
} from 'lucide-react-native';
import React from 'react';
import {View} from 'react-native';

export type IconName =
  | 'search'
  | 'filter'
  | 'list'
  | 'board'
  | 'plus'
  | 'more'
  | 'check'
  | 'chevron-down'
  | 'chevron-right'
  | 'chevron-left'
  | 'chevron-up'
  | 'arrow-left'
  | 'close'
  | 'calendar'
  | 'clock'
  | 'pin'
  | 'bell'
  | 'user'
  | 'info'
  | 'alert'
  | 'lock'
  | 'mic'
  | 'folder'
  | 'chart'
  | 'inbox'
  | 'trash'
  | 'edit'
  | 'copy'
  | 'share'
  | 'eye'
  | 'eye-off'
  | 'download'
  | 'upload'
  | 'shield'
  | 'users'
  | 'layers'
  | 'sliders'
  | 'pause'
  | 'play'
  | 'stop'
  | 'sparkles'
  | 'refresh'
  | 'star'
  | 'external-link'
  | 'building'
  | 'check-circle'
  | 'home'
  | 'briefcase'
  | 'file-text'
  | 'mail'
  | 'key'
  | 'smartphone'
  | 'monitor'
  | 'log-out'
  | 'activity'
  | 'compass'
  | 'archive'
  | 'bookmark'
  | 'link'
  | 'list-checks'
  | 'message'
  | 'paperclip'
  | 'repeat'
  | 'volume';

export const ICON_NAMES: ReadonlyArray<IconName> = [
  'search',
  'filter',
  'list',
  'board',
  'plus',
  'more',
  'check',
  'chevron-down',
  'chevron-right',
  'chevron-left',
  'chevron-up',
  'arrow-left',
  'close',
  'calendar',
  'clock',
  'pin',
  'bell',
  'user',
  'info',
  'alert',
  'lock',
  'mic',
  'folder',
  'chart',
  'inbox',
  'trash',
  'edit',
  'copy',
  'share',
  'eye',
  'eye-off',
  'download',
  'upload',
  'shield',
  'users',
  'layers',
  'sliders',
  'pause',
  'play',
  'stop',
  'sparkles',
  'refresh',
  'star',
  'external-link',
  'building',
  'check-circle',
  'home',
  'briefcase',
  'file-text',
  'mail',
  'key',
  'smartphone',
  'monitor',
  'log-out',
  'activity',
  'compass',
  'archive',
  'bookmark',
  'link',
  'list-checks',
  'message',
  'paperclip',
  'repeat',
  'volume',
];

const LUCIDE_ICONS: Record<IconName, React.ComponentType<LucideProps>> = {
  search: Search,
  filter: SlidersHorizontal,
  list: List,
  board: Columns3,
  plus: Plus,
  more: MoreHorizontal,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  'chevron-left': ChevronLeft,
  'chevron-up': ChevronUp,
  'arrow-left': ArrowLeft,
  close: X,
  calendar: Calendar,
  clock: Clock,
  pin: MapPin,
  bell: Bell,
  user: User,
  info: Info,
  alert: AlertCircle,
  lock: Lock,
  mic: Mic,
  folder: Folder,
  chart: BarChart3,
  inbox: Inbox,
  trash: Trash2,
  edit: Pencil,
  copy: Copy,
  share: Share2,
  eye: Eye,
  'eye-off': EyeOff,
  download: Download,
  upload: Upload,
  shield: Shield,
  users: Users,
  layers: Layers,
  sliders: Sliders,
  pause: Pause,
  play: Play,
  stop: Square,
  sparkles: Sparkles,
  refresh: RefreshCw,
  star: Star,
  'external-link': ExternalLink,
  building: Building2,
  'check-circle': CheckCircle2,
  home: Home,
  briefcase: Briefcase,
  'file-text': FileText,
  mail: Mail,
  key: Key,
  smartphone: Smartphone,
  monitor: Monitor,
  'log-out': LogOut,
  activity: Activity,
  compass: Compass,
  archive: Archive,
  bookmark: Bookmark,
  link: Link2,
  'list-checks': ListChecks,
  message: MessageSquare,
  paperclip: Paperclip,
  repeat: Repeat,
  volume: Volume2,
};

export function Icon({
  name,
  color,
  size = 20,
}: {
  name: IconName;
  color: string;
  size?: number;
}): React.JSX.Element {
  const Component = LUCIDE_ICONS[name];
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Component color={color} size={size} strokeWidth={1.75} />
    </View>
  );
}
