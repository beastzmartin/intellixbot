import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {triggerHaptic} from '../../infrastructure/haptics/hapticsAdapter';
import {hairlineWidth, radius, spacing, useTheme} from '../theme';

import {Button} from './Button';
import {type IconName} from './Icon';
import {Sheet, SheetRow} from './Sheet';
import {Text} from './Text';
import {TextField} from './TextField';

export interface ActionMenuItem {
  key?: string | undefined;
  label: string;
  detail?: string | undefined;
  icon?: IconName | undefined;
  selected?: boolean | undefined;
  destructive?: boolean | undefined;
  disabled?: boolean | undefined;
  onPress: () => void;
}

/**
 * Standard bottom action sheet replacing `Alert.alert` multi-option menus.
 * Closes before firing the item's callback so stacked navigation or secondary
 * sheets never collide.
 */
export function ActionMenuSheet({
  visible,
  title,
  subtitle,
  items,
  onClose,
  cancelLabel = 'Cancel',
}: {
  visible: boolean;
  title: string;
  subtitle?: string | null | undefined;
  items: ReadonlyArray<ActionMenuItem>;
  onClose: () => void;
  cancelLabel?: string | undefined;
}): React.JSX.Element | null {
  if (!visible) {
    return null;
  }
  return (
    <Sheet
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button label={cancelLabel} variant="secondary" fullWidth onPress={onClose} />
        </View>
      }
    >
      <View style={styles.list}>
        {items.map((item, index) => (
          <SheetRow
            key={item.key ?? `${item.label}-${index}`}
            label={item.label}
            detail={item.detail}
            icon={item.icon}
            selected={item.selected}
            danger={item.destructive}
            disabled={item.disabled}
            onPress={() => {
              triggerHaptic('selection');
              onClose();
              item.onPress();
            }}
          />
        ))}
      </View>
    </Sheet>
  );
}

export interface ConfirmDetailItem {
  label: string;
  value: string;
}

/**
 * Standard preview & confirmation sheet for irreversible, legal, HR, or
 * approval mutations — prevents accidental one-tap row mutations.
 */
export function ConfirmActionSheet({
  visible,
  title,
  summary,
  details,
  reasonLabel,
  reasonPlaceholder = 'Add a note or reason',
  reasonRequired = false,
  reasonMinLength = 0,
  initialReason = '',
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  error,
  onConfirm,
  onClose,
}: {
  visible: boolean;
  title: string;
  summary?: string | null | undefined;
  details?: ReadonlyArray<ConfirmDetailItem> | undefined;
  reasonLabel?: string | null | undefined;
  reasonPlaceholder?: string | undefined;
  reasonRequired?: boolean | undefined;
  reasonMinLength?: number | undefined;
  initialReason?: string | undefined;
  confirmLabel: string;
  cancelLabel?: string | undefined;
  destructive?: boolean | undefined;
  busy?: boolean | undefined;
  error?: string | null | undefined;
  onConfirm: (reason: string) => void | Promise<void>;
  onClose: () => void;
}): React.JSX.Element | null {
  const tokens = useTheme();
  const [reason, setReason] = useState(initialReason);

  useEffect(() => {
    if (visible) {
      setReason(initialReason);
    }
  }, [visible, initialReason]);

  if (!visible) {
    return null;
  }

  const trimmed = reason.trim();
  const minNeeded = reasonRequired ? Math.max(1, reasonMinLength) : reasonMinLength;
  const reasonMissing = reasonLabel != null && minNeeded > 0 && trimmed.length < minNeeded;
  const helperHint =
    reasonLabel != null && reasonMissing
      ? minNeeded === 1
        ? 'Required before confirming.'
        : `Enter at least ${minNeeded} characters (${trimmed.length}/${minNeeded}).`
      : null;

  return (
    <Sheet
      title={title}
      onClose={onClose}
      dismissDisabled={busy}
      footer={
        <View style={[styles.confirmFooter, {borderTopColor: tokens.hairline}]}>
          <View style={styles.footerBtn}>
            <Button label={cancelLabel} variant="secondary" fullWidth disabled={busy} onPress={onClose} />
          </View>
          <View style={styles.footerBtn}>
            <Button
              label={confirmLabel}
              variant={destructive ? 'destructive' : 'primary'}
              fullWidth
              loading={busy}
              disabled={busy || reasonMissing}
              onPress={() => {
                triggerHaptic(destructive ? 'warning' : 'success');
                void onConfirm(trimmed);
              }}
            />
          </View>
        </View>
      }
    >
      <View style={styles.confirmBody}>
        {summary != null && summary !== '' && (
          <Text variant="bodyMd" color="secondary">
            {summary}
          </Text>
        )}
        {details != null && details.length > 0 && (
          <View style={[styles.detailsCard, {backgroundColor: tokens.surfaceElevated, borderColor: tokens.hairline}]}>
            {details.map((item, idx) => (
              <View
                key={`${item.label}-${idx}`}
                style={[styles.detailRow, idx > 0 ? {borderTopWidth: hairlineWidth, borderTopColor: tokens.hairline} : null]}
              >
                <Text variant="labelSm" color="secondary" style={styles.detailLabel}>
                  {item.label}
                </Text>
                <Text variant="bodySm" color="primary" style={styles.detailValue}>
                  {item.value}
                </Text>
              </View>
            ))}
          </View>
        )}
        {reasonLabel != null && (
          <TextField
            label={reasonLabel}
            value={reason}
            onChangeText={setReason}
            placeholder={reasonPlaceholder}
            multiline
            tone="canvas"
            editable={!busy}
            hint={helperHint}
          />
        )}
        {error != null && error !== '' && (
          <Text variant="bodySm" color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  list: {paddingBottom: spacing.xs},
  footer: {paddingHorizontal: spacing.base, paddingTop: spacing.xs},
  confirmBody: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  detailsCard: {borderRadius: radius.md, borderWidth: hairlineWidth, overflow: 'hidden'},
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  detailLabel: {minWidth: 96},
  detailValue: {flex: 1, textAlign: 'right'},
  confirmFooter: {
    flexDirection: 'row',
    gap: spacing.sm,
    borderTopWidth: hairlineWidth,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
  },
  footerBtn: {flex: 1},
});
