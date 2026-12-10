/**
 * Searchable, paged option picker (repo unit 10) shared by create, edit and
 * workload: members (single / multiple), labels, projects, task lists,
 * statuses and priorities.
 *
 * - Search filters the authorised list the server sent; pages of 30 are
 *   shown with an explicit "Show more" (no infinite scroll surprises).
 * - Multi-select commits on Done; single-select commits on tap.
 * - Inline create appears only when the caller passes `onCreate` (the caller
 *   checks the real grant). The new option is selected after the server
 *   confirms it.
 * - Loading, empty, denied and error states stay distinct; every row is at
 *   least 44pt and announces its selected state.
 */

import React, {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {Modal} from '../../../design/components/Modal';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {pageOptions, type PickerOption} from '../collab/pickerState';

export type PickerLoadState = 'loading' | 'ready' | 'denied' | 'offline' | 'error';

interface Props {
  visible: boolean;
  title: string;
  options: ReadonlyArray<PickerOption>;
  state: PickerLoadState;
  errorMessage?: string | null | undefined;
  mode: 'single' | 'multiple';
  selected: ReadonlyArray<string>;
  /** Single mode: offer "None" to clear the field. */
  allowClear?: boolean | undefined;
  emptyMessage?: string | undefined;
  onRetry?: (() => void) | undefined;
  onDismiss: () => void;
  onConfirm: (ids: string[]) => void;
  /** Present only when the person holds the create grant. Resolves the new option or an error message. */
  onCreate?: ((name: string) => Promise<{ok: true; option: PickerOption} | {ok: false; message: string}>) | undefined;
  createLabel?: string | undefined;
}

export function OptionPickerSheet({
  visible,
  title,
  options,
  state,
  errorMessage,
  mode,
  selected,
  allowClear,
  emptyMessage,
  onRetry,
  onDismiss,
  onConfirm,
  onCreate,
  createLabel = 'Create',
}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const [pages, setPages] = useState(1);
  const [picked, setPicked] = useState<string[]>([...selected]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [extra, setExtra] = useState<PickerOption[]>([]);

  useEffect(() => {
    if (visible) {
      setSearch('');
      setPages(1);
      setPicked([...selected]);
      setCreateError(null);
      setExtra([]);
    }
    // Reset only when the sheet opens; `selected` changes while open are the sheet's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const all = useMemo(() => {
    const known = new Set(options.map(o => o.id));
    return [...options, ...extra.filter(o => !known.has(o.id))];
  }, [options, extra]);
  const page = useMemo(() => pageOptions(all, search, pages), [all, search, pages]);
  const trimmed = search.trim();
  const exactExists = all.some(o => o.label.toLowerCase() === trimmed.toLowerCase());

  const toggle = (id: string): void => {
    if (mode === 'single') {
      onConfirm([id]);
      return;
    }
    setPicked(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const create = async (): Promise<void> => {
    if (onCreate == null || trimmed === '' || creating) {
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const r = await onCreate(trimmed);
      if (r.ok) {
        setExtra(prev => [...prev, r.option]);
        setSearch('');
        if (mode === 'single') {
          onConfirm([r.option.id]);
        } else {
          setPicked(prev => [...prev, r.option.id]);
        }
      } else {
        setCreateError(r.message);
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onDismiss}>
      <KeyboardAvoidingView
        style={[
          styles.container,
          {backgroundColor: tokens.canvas, paddingTop: Platform.OS === 'android' ? insets.top : 0},
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.header, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={onDismiss} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Cancel">
            <Text variant="labelMd" color="secondary">
              Cancel
            </Text>
          </Pressable>
          <Text variant="headingSm" accessibilityRole="header" numberOfLines={1} style={styles.headerTitle}>
            {title}
          </Text>
          {mode === 'multiple' ? (
            <Pressable
              onPress={() => onConfirm(picked)}
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel={`Done, ${picked.length} selected`}
            >
              <Text variant="labelMd" color="brand">
                Done
              </Text>
            </Pressable>
          ) : (
            <View style={styles.headerBtn} />
          )}
        </View>

        <View style={styles.searchWrap}>
          <SearchField
            value={search}
            onChangeText={t => {
              setSearch(t);
              setPages(1);
            }}
            placeholder="Search"
            accessibilityLabel={`Search ${title.toLowerCase()}`}
          />
        </View>

        {onCreate != null && trimmed !== '' && !exactExists && (
          <View style={styles.createRow}>
            <Button
              label={creating ? 'Creating…' : `${createLabel} “${trimmed}”`}
              variant="secondary"
              size="sm"
              loading={creating}
              onPress={() => void create()}
              accessibilityLabel={`${createLabel} ${trimmed}`}
            />
            {createError != null && (
              <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                {createError}
              </Text>
            )}
          </View>
        )}

        {state === 'loading' && all.length === 0 ? (
          <SkeletonList rows={6} label={`Loading ${title.toLowerCase()}`} />
        ) : state !== 'ready' && all.length === 0 ? (
          <ScreenState
            kind={state === 'denied' ? 'denied' : state === 'offline' ? 'offline' : 'error'}
            message={errorMessage ?? null}
            {...(onRetry != null ? {onRetry} : {})}
          />
        ) : (
          <FlatList
            data={page.items}
            keyExtractor={o => o.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{paddingBottom: insets.bottom + spacing.xl}}
            ListHeaderComponent={
              allowClear === true && mode === 'single' && trimmed === '' ? (
                <OptionRow label="None" selected={selected.length === 0} onPress={() => onConfirm([])} />
              ) : null
            }
            ListEmptyComponent={
              <ScreenState kind={trimmed === '' ? 'empty' : 'empty-search'} message={trimmed === '' ? emptyMessage ?? null : null} />
            }
            ListFooterComponent={
              page.hasMore ? (
                <View style={styles.more}>
                  <Button label={`Show more (${page.total - page.items.length})`} variant="ghost" size="sm" onPress={() => setPages(p => p + 1)} />
                </View>
              ) : state === 'loading' ? (
                <ActivityIndicator style={styles.more} color={tokens.textMuted} />
              ) : null
            }
            renderItem={({item}) => (
              <OptionRow
                label={item.label}
                detail={item.detail ?? null}
                selected={mode === 'multiple' ? picked.includes(item.id) : selected.includes(item.id)}
                multiple={mode === 'multiple'}
                onPress={() => toggle(item.id)}
              />
            )}
          />
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function OptionRow({
  label,
  detail,
  selected,
  multiple,
  onPress,
}: {
  label: string;
  detail?: string | null;
  selected: boolean;
  multiple?: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={multiple === true ? 'checkbox' : 'button'}
      accessibilityState={multiple === true ? {checked: selected} : {selected}}
      accessibilityLabel={detail != null ? `${label}, ${detail}` : label}
      style={({pressed}) => [
        styles.row,
        {borderBottomColor: tokens.hairline, backgroundColor: pressed ? tokens.surfacePressed : tokens.surface},
      ]}
    >
      <View style={styles.rowBody}>
        <Text variant="bodyMd">{label}</Text>
        {detail != null && (
          <Text variant="bodySm" color="muted">
            {detail}
          </Text>
        )}
      </View>
      {multiple === true ? (
        <View
          style={[
            styles.check,
            {
              borderColor: selected ? tokens.brandFill : tokens.borderDefault,
              backgroundColor: selected ? tokens.brandFill : 'transparent',
            },
          ]}
        >
          {selected && <Icon name="check" color={tokens.textOnBrand} size={12} />}
        </View>
      ) : (
        <View
          style={[
            styles.radio,
            {borderColor: selected ? tokens.brandPrimary : tokens.borderDefault},
          ]}
        >
          {selected && <View style={[styles.radioDot, {backgroundColor: tokens.brandPrimary}]} />}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.xs,
    borderBottomWidth: hairlineWidth,
  },
  headerBtn: {minWidth: 64, minHeight: sizes.touch, justifyContent: 'center', alignItems: 'center'},
  headerTitle: {flex: 1, textAlign: 'center'},
  searchWrap: {padding: spacing.base, paddingBottom: spacing.sm},
  createRow: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm, gap: spacing.xs},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingHorizontal: spacing.base,
    borderBottomWidth: hairlineWidth,
    gap: spacing.sm,
  },
  rowBody: {flex: 1, gap: 2},
  check: {width: 20, height: 20, borderRadius: radius.sm, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  radio: {width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  radioDot: {width: 10, height: 10, borderRadius: 5},
  more: {padding: spacing.base, alignItems: 'center'},
});
