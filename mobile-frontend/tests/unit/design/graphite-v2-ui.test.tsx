import * as DocumentPickerLib from '@react-native-documents/picker';
import {fireEvent, render, type RenderResult} from '@testing-library/react-native';
import React from 'react';
import {TurboModuleRegistry} from 'react-native';
import * as HapticsLib from 'react-native-haptic-feedback';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {BarChart} from '../../../src/components/charts/BarChart';
import {donutArcs, linePaths} from '../../../src/components/charts/chartMath';
import {DonutChart} from '../../../src/components/charts/DonutChart';
import {LineChart} from '../../../src/components/charts/LineChart';
import {Sparkline} from '../../../src/components/charts/Sparkline';
import {ActionMenuSheet, ConfirmActionSheet} from '../../../src/design/components/ActionMenuSheet';
import {BRAND_ICON_NAMES, BrandIcon} from '../../../src/design/components/BrandIcon';
import {
  isNativeDateTimePickerAvailable,
  SearchableSelectSheet,
  TimePickerSheet,
} from '../../../src/design/components/DateTimePickerSheet';
import {MoreOptionsToggle} from '../../../src/design/components/Disclosure';
import {FloatingActionButton} from '../../../src/design/components/FloatingActionButton';
import {Glyph, type GlyphName} from '../../../src/design/components/Glyph';
import {ICON_NAMES, Icon} from '../../../src/design/components/Icon';
import {ScreenState} from '../../../src/design/components/ScreenState';
import {Text} from '../../../src/design/components/Text';
import {Toast, toastOverlayStore} from '../../../src/design/components/Toast';
import {graphiteTokens} from '../../../src/design/tokens';
import {AccountIcon} from '../../../src/features/account/icons';
import {buildHumanSnapshotDiff, formatReadablePayloadLines} from '../../../src/features/attendance/snapshotDiff';
import {DEFAULT_DASHBOARD_PREFS, normalizeDashboardPrefs, reorderHomeSection} from '../../../src/features/dashboards/useDashboardPrefs';
import {getFilePicker} from '../../../src/infrastructure/files/filePicker';
import {isHapticsAvailable, setHapticsAdapter, triggerHaptic, type HapticKind} from '../../../src/infrastructure/haptics/hapticsAdapter';

const SAFE_METRICS = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 44, bottom: 34, left: 0, right: 0},
};

function renderUi(ui: React.ReactElement): RenderResult {
  return render(<SafeAreaProvider initialMetrics={SAFE_METRICS}>{ui}</SafeAreaProvider>);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance(hex: string): number {
  const channels = hexToRgb(hex).map(c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Graphite v2 UI primitives, contrast, pickers & safety sheets', () => {
  afterEach(() => {
    setHapticsAdapter(null);
  });

  it('maintains WCAG AA (>= 4.5:1) contrast for textOnBrand on brandFill in both themes', () => {
    expect(contrastRatio(graphiteTokens.light.brandFill, graphiteTokens.light.textOnBrand)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(graphiteTokens.dark.brandFill, graphiteTokens.dark.textOnBrand)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(graphiteTokens.dark.brandPrimary, graphiteTokens.dark.textOnBrand)).toBeLessThan(4.5);
  });

  it('toggles MoreOptionsToggle progressive disclosure with accessible expanded state', () => {
    function Harness(): React.JSX.Element {
      const [expanded, setExpanded] = React.useState(false);
      return (
        <MoreOptionsToggle
          label="More options"
          summary="Quiet hours & devices"
          expanded={expanded}
          onToggle={() => setExpanded(v => !v)}
        >
          <Text>Hidden secondary settings</Text>
        </MoreOptionsToggle>
      );
    }

    const {getByRole, queryByText} = renderUi(<Harness />);
    const toggle = getByRole('button', {name: 'More options, Quiet hours & devices'});
    expect(toggle.props.accessibilityState).toEqual({expanded: false});
    expect(queryByText('Hidden secondary settings')).toBeNull();

    fireEvent.press(toggle);
    expect(getByRole('button', {name: 'More options'}).props.accessibilityState).toEqual({expanded: true});
    expect(queryByText('Hidden secondary settings')).toBeTruthy();
  });

  it('enforces minimum reason length on ConfirmActionSheet and emits warning haptic on destructive confirm', () => {
    const triggered: HapticKind[] = [];
    setHapticsAdapter({isAvailable: () => true, trigger: kind => triggered.push(kind)});

    const onConfirm = jest.fn();
    const {getByText, getByPlaceholderText, getByRole} = renderUi(
      <ConfirmActionSheet
        visible
        title="Reject leave request"
        summary="Confirm declining Asha Rao’s leave."
        reasonLabel="Rejection reason"
        reasonPlaceholder="Explain why"
        reasonRequired
        reasonMinLength={3}
        confirmLabel="Reject"
        destructive
        onClose={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(getByText('Enter at least 3 characters (0/3).')).toBeTruthy();
    const confirmBtn = getByRole('button', {name: 'Reject'});
    expect(confirmBtn.props.accessibilityState?.disabled).toBe(true);

    fireEvent.changeText(getByPlaceholderText('Explain why'), 'Insufficient staffing');
    expect(getByRole('button', {name: 'Reject'}).props.accessibilityState?.disabled).toBe(false);

    fireEvent.press(getByRole('button', {name: 'Reject'}));
    expect(onConfirm).toHaveBeenCalledWith('Insufficient staffing');
    expect(triggered).toContain('warning');
  });

  it('fires selection haptic and invokes menu callback in ActionMenuSheet', () => {
    const triggered: HapticKind[] = [];
    setHapticsAdapter({isAvailable: () => true, trigger: kind => triggered.push(kind)});

    const onClose = jest.fn();
    const onSelect = jest.fn();
    const {getByText} = renderUi(
      <ActionMenuSheet
        visible
        title="Notification actions"
        onClose={onClose}
        items={[{label: 'Snooze until tomorrow', onPress: onSelect}]}
      />,
    );

    fireEvent.press(getByText('Snooze until tomorrow'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(triggered).toEqual(['selection']);
  });

  it('coordinates Toast bottom clearance with FloatingActionButton', () => {
    expect(toastOverlayStore.getOffset()).toBe(0);
    const {unmount, getByRole} = renderUi(
      <>
        <FloatingActionButton accessibilityLabel="Create task" onPress={jest.fn()} />
        <Toast message="Task saved" />
      </>,
    );
    expect(getByRole('button', {name: 'Create task'})).toBeTruthy();
    expect(toastOverlayStore.getOffset()).toBeGreaterThan(0);
    unmount();
    expect(toastOverlayStore.getOffset()).toBe(0);
  });

  it('allows selecting presets and applying canonical HH:MM in TimePickerSheet', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const {getByText, getByRole} = renderUi(
      <TimePickerSheet
        visible
        title="Quiet hours start"
        value="21:00"
        presets={['21:00', '22:00', '23:00']}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    fireEvent.press(getByText('22:00'));
    fireEvent.press(getByRole('button', {name: 'Apply time'}));
    expect(onSelect).toHaveBeenCalledWith('22:00');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('filters SearchableSelectSheet items with SearchField and selects option', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const {getByPlaceholderText, getByText, queryByText} = renderUi(
      <SearchableSelectSheet
        visible
        title="Time zone"
        searchPlaceholder="Search zone"
        selectedValue="Asia/Kolkata"
        options={[
          {value: 'Asia/Kolkata', label: 'Asia/Kolkata'},
          {value: 'America/New_York', label: 'America/New_York'},
        ]}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    fireEvent.changeText(getByPlaceholderText('Search zone'), 'new_york');
    expect(queryByText('Asia/Kolkata')).toBeNull();
    fireEvent.press(getByText('America/New_York'));
    expect(onSelect).toHaveBeenCalledWith('America/New_York');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('formats before/after snapshots as readable field diffs instead of JSON dumps', () => {
    const diff = buildHumanSnapshotDiff(
      {clockInAt: '09:42', workMode: 'REMOTE', technicalNote: {raw: true}},
      {clockInAt: '09:00', workMode: 'ON_SITE', technicalNote: {raw: true}},
    );
    expect(diff.some(entry => entry.before === '09:42' && entry.after === '09:00')).toBe(true);
    expect(diff.some(entry => entry.after === 'On Site')).toBe(true);
    expect(diff.some(entry => entry.after === 'Structured detail')).toBe(true);

    const lines = formatReadablePayloadLines({workMode: 'ON_SITE', metadata: {nested: true}});
    expect(lines.some(line => line.includes('{'))).toBe(false);
    expect(lines).toContain('Work mode: On Site');
  });

  it('renders every Lucide SVG icon, tab glyph, ScreenState illustration, and SVG chart cleanly', () => {
    const glyphs: ReadonlyArray<GlyphName> = ['workspace', 'directory', 'tasks', 'approvals', 'ideas', 'account', 'attendance', 'hub'];
    const {getByText} = renderUi(
      <>
        {ICON_NAMES.map(name => (
          <Icon key={name} name={name} color="#111112" />
        ))}
        {glyphs.map(name => (
          <Glyph key={name} name={name} color="#111112" />
        ))}
        <ScreenState kind="empty" title="No items" message="Nothing scheduled." />
        <DonutChart
          title="Work mix"
          data={[
            {label: 'Office', value: 6},
            {label: 'Field', value: 4},
          ]}
          centerLabel="hrs"
        />
        <LineChart
          title="Trend"
          data={[
            {label: 'Mon', value: 4},
            {label: 'Tue', value: 8},
          ]}
          unit="h"
        />
      </>,
    );

    expect(getByText('No items')).toBeTruthy();
    expect(getByText('Work mix')).toBeTruthy();
    expect(getByText('10')).toBeTruthy();
    expect(getByText('Trend')).toBeTruthy();
    expect(donutArcs([6, 4], 100)).toEqual([
      {index: 0, length: 60, offset: 0},
      {index: 1, length: 40, offset: 60},
    ]);
    expect(
      linePaths(
        [
          {x: 0, y: 80},
          {x: 100, y: 20},
        ],
        96,
      ),
    ).toEqual({
      strokePath: 'M 0.00 80.00 L 100.00 20.00',
      areaPath: 'M 0.00 80.00 L 100.00 20.00 L 100.00 96.00 L 0.00 96.00 Z',
    });
  });

  it('invokes react-native-haptic-feedback and @react-native-documents/picker when TurboModules are linked', async () => {
    expect(isNativeDateTimePickerAvailable()).toBe(false);
    expect(isHapticsAvailable()).toBe(false);

    const spy = jest.spyOn(TurboModuleRegistry, 'get').mockImplementation((name: string) => {
      if (name === 'RNHapticFeedback' || name === 'RNDocumentPicker') {
        return {};
      }
      return null;
    });
    const pickSpy = jest.spyOn(DocumentPickerLib, 'pick').mockResolvedValueOnce([
      {
        uri: 'file:///tmp/receipt.pdf',
        name: 'receipt.pdf',
        error: null,
        type: 'application/pdf',
        nativeType: 'application/pdf',
        size: 1024,
        isVirtual: false,
        convertibleToMimeTypes: null,
        hasRequestedType: true,
      },
    ]);
    const hapticsSpy = jest.spyOn(HapticsLib, 'trigger');

    try {
      expect(isHapticsAvailable()).toBe(true);
      triggerHaptic('success');
      expect(hapticsSpy).toHaveBeenCalledWith('notificationSuccess', expect.objectContaining({enableVibrateFallback: true}));

      expect(getFilePicker().isAvailable()).toBe(true);
      await expect(getFilePicker().pickFile()).resolves.toEqual({
        uri: 'file:///tmp/receipt.pdf',
        name: 'receipt.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
      });

      pickSpy.mockRejectedValueOnce(Object.assign(new Error('Canceled'), {code: DocumentPickerLib.errorCodes.OPERATION_CANCELED}));
      await expect(getFilePicker().pickFile()).resolves.toBeNull();
    } finally {
      spy.mockRestore();
      pickSpy.mockRestore();
      hapticsSpy.mockRestore();
    }
  });

  it('renders official BrandIcons, SVG AccountIcons, BarChart, and Sparkline accurately', () => {
    const {getByText, getByLabelText} = renderUi(
      <>
        {BRAND_ICON_NAMES.map(name => (
          <BrandIcon key={name} name={name} />
        ))}
        <AccountIcon name="google" color="#111112" />
        <AccountIcon name="phone" color="#111112" />
        <BarChart
          title="Priority volume"
          data={[
            {label: 'Urgent', value: 4},
            {label: 'High', value: 9},
          ]}
        />
        <Sparkline
          title="Weekly output"
          data={[
            {label: 'Mon', value: 2},
            {label: 'Tue', value: 5},
          ]}
          unit="t"
        />
      </>,
    );

    expect(getByText('Priority volume')).toBeTruthy();
    expect(getByLabelText('Urgent: 4')).toBeTruthy();
    expect(getByLabelText('Weekly output: Mon 2t, Tue 5t.')).toBeTruthy();
  });

  it('normalizes and reorders persisted Home dashboard customization preferences', () => {
    const normalized = normalizeDashboardPrefs({
      order: ['attendance', 'invalid_id'],
      hidden: ['insights', 'invalid_id'],
      defaultInsightsExpanded: true,
    });
    expect(normalized.order).toEqual(['attendance', 'glance', 'needs_you', 'insights']);
    expect(normalized.hidden).toEqual(['insights']);
    expect(normalized.defaultInsightsExpanded).toBe(true);
    expect(reorderHomeSection(DEFAULT_DASHBOARD_PREFS.order, 'needs_you', -1)).toEqual([
      'glance',
      'needs_you',
      'attendance',
      'insights',
    ]);
  });

  it('maintains WCAG AA (>= 4.5:1) contrast for Graphite 2.0 light and dark text/status pairs', () => {
    for (const scheme of [graphiteTokens.light, graphiteTokens.dark]) {
      for (const surface of [scheme.canvas, scheme.surface, scheme.surfaceElevated, scheme.surfaceSecondary]) {
        expect(contrastRatio(scheme.textPrimary, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(scheme.textSecondary, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(scheme.brandPrimary, surface)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(scheme.semanticSuccess, scheme.semanticSuccessSurface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(scheme.semanticWarning, scheme.semanticWarningSurface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(scheme.semanticDanger, scheme.semanticDangerSurface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(scheme.textInverse, scheme.surfaceInverse)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(scheme.textInverseSecondary, scheme.surfaceInverse)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
