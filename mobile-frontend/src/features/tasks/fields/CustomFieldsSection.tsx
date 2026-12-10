/**
 * Custom fields section on task detail / editor.
 *
 * Loads GET /tasks/{taskId}/custom-field-form.
 * Each field has a native control based on its fieldType (see fieldTypes.ts).
 * PUT /tasks/{taskId}/custom-fields writes all field values in one operation.
 * RFC 7807 fieldIssues[] are shown inline under each field.
 *
 * "Earlier answers" (fields whose task has moved out of scope or the field is
 * archived) are shown in a collapsed history section from TaskFieldForm.history.
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, Switch, View} from 'react-native';

import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {DateField} from '../../../components/DateField';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import type {FieldDefinition, TaskFieldForm} from '../api/schemas';
import {fetchTaskFieldForm, setTaskFieldValues} from '../api/tasks';

import {specForType} from './fieldTypes';

interface FieldIssue {
  field: string;
  message: string;
}

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  taskVersion: number;
  canEdit: boolean;
}

export function CustomFieldsSection({scope, taskId, taskVersion: _taskVersion, canEdit}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [localValues, setLocalValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldIssue[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const query = useScopedQuery<TaskFieldForm>({
    scope,
    key: ['task-fields', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchTaskFieldForm(scope, taskId, signal), [scope, taskId]),
  });

  const form = query.data;
  if (form == null || form.fields.length === 0) {
    return <></>;
  }

  const getLocalValue = (fieldId: string, serverValue: string): string => {
    return localValues[fieldId] ?? serverValue;
  };

  const handleChange = (fieldId: string, value: string): void => {
    setLocalValues(prev => ({...prev, [fieldId]: value}));
  };

  const handleSave = async (): Promise<void> => {
    if (!canEdit) {
      return;
    }
    setSaving(true);
    setFieldErrors([]);
    setSaveError(null);
    try {
      const fieldValues = form.fields.map(f => ({
        fieldId: f.id,
        value: getLocalValue(f.id, f.value),
      }));
      const {result, stillCurrent} = await setTaskFieldValues(scope, taskId, fieldValues);
      if (stillCurrent) {
        if (result.ok) {
          setLocalValues({});
          invalidateScoped(['task-fields', taskId], scope);
          query.refresh();
        } else {
          const issues: FieldIssue[] = (result.problem.fieldIssues ?? []).map(i => ({field: i.customFieldId ?? i.field ?? '', message: i.message}));
          if (issues.length > 0) {
            setFieldErrors(issues);
          } else {
            setSaveError(result.problem.detail ?? 'Could not save fields.');
          }
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const hasUnsaved = Object.keys(localValues).length > 0;

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
      <View style={styles.headerRow}>
        <Text variant="labelMd">Custom fields</Text>
        {hasUnsaved && canEdit && (
          <Button
            label={saving ? 'Saving…' : 'Save'}
            size="sm"
            loading={saving}
            disabled={saving}
            onPress={() => void handleSave()}
          />
        )}
      </View>

      {saveError != null && (
        <Text variant="bodySm" color="danger" style={styles.bannerError} accessibilityLiveRegion="polite">
          {saveError}
        </Text>
      )}

      {form.fields.map(field => {
        const value = getLocalValue(field.id, field.value);
        const fieldError = fieldErrors.find(e => e.field === field.id || e.field === field.name);

        return (
          <View key={field.id} style={[styles.fieldRow, {borderTopColor: tokens.hairline}]}>
            <Text variant="bodySm" color="secondary" style={styles.fieldLabel}>
              {field.name}
              {field.isRequired === true && <Text variant="bodySm" color="danger"> *</Text>}
            </Text>

            <View style={styles.controlWrap}>
              <FieldControl
                field={field}
                value={value}
                canEdit={canEdit && field.canEdit !== false}
                tokens={tokens}
                onChange={v => handleChange(field.id, v)}
              />
            </View>

            {fieldError != null && (
              <Text variant="caption" color="danger" style={styles.fieldError}>
                {fieldError.message}
              </Text>
            )}
          </View>
        );
      })}

      {form.history.length > 0 && (
        <View style={[styles.historySection, {borderTopColor: tokens.hairline}]}>
          <Pressable
            onPress={() => setShowHistory(h => !h)}
            accessibilityRole="button"
            accessibilityState={{expanded: showHistory}}
            style={styles.historyToggle}
          >
            <Text variant="caption" color="muted">
              Earlier answers ({form.history.length})
            </Text>
            <Icon name={showHistory ? 'chevron-up' : 'chevron-down'} color={tokens.textMuted} size={14} />
          </Pressable>
          {showHistory &&
            form.history.map(h => (
              <View key={h.id} style={[styles.historyRow, {borderTopColor: tokens.hairline}]}>
                <Text variant="bodySm" color="muted" style={styles.fieldLabel}>
                  {h.name}
                </Text>
                <Text variant="caption" color="muted">
                  {h.display}
                </Text>
              </View>
            ))}
        </View>
      )}
    </View>
  );
}

function FieldControl({
  field,
  value,
  canEdit,
  tokens,
  onChange,
}: {
  field: FieldDefinition & {value: string; display: string};
  value: string;
  canEdit: boolean;
  tokens: ReturnType<typeof useTheme>;
  onChange: (v: string) => void;
}): React.JSX.Element {
  const spec = specForType(field.fieldType);

  if (field.fieldType === 'CHECKBOX') {
    return (
      <Switch
        value={value === 'true'}
        onValueChange={v => onChange(v ? 'true' : 'false')}
        disabled={!canEdit}
        trackColor={{true: tokens.brandFill}}
        accessibilityLabel={field.name}
      />
    );
  }

  if (field.fieldType === 'SELECT' && field.options != null) {
    return (
      <View style={styles.chipWrap}>
        {field.options
          .filter(o => o.isActive !== false)
          .map(opt => (
            <Chip
              key={opt.key}
              label={opt.label}
              selected={value === opt.key}
              disabled={!canEdit}
              onPress={() => canEdit && onChange(value === opt.key ? '' : opt.key)}
            />
          ))}
      </View>
    );
  }

  if (field.fieldType === 'MULTI_SELECT' && field.options != null) {
    let selected: string[] = [];
    try {
      selected = JSON.parse(value || '[]');
    } catch {}
    return (
      <View style={styles.chipWrap}>
        {field.options
          .filter(o => o.isActive !== false)
          .map(opt => {
            const isSelected = selected.includes(opt.key);
            return (
              <Chip
                key={opt.key}
                label={opt.label}
                selected={isSelected}
                disabled={!canEdit}
                onPress={() => {
                  if (!canEdit) {
                    return;
                  }
                  const next = isSelected ? selected.filter(k => k !== opt.key) : [...selected, opt.key];
                  onChange(JSON.stringify(next));
                }}
              />
            );
          })}
      </View>
    );
  }

  if (field.fieldType === 'DATE' && canEdit) {
    return <DateField label={field.name} value={value} onChange={onChange} placeholder={spec.placeholder} />;
  }

  if (field.fieldType === 'DATE' || field.fieldType === 'DATETIME') {
    return (
      <TextField
        placeholder={spec.placeholder}
        value={value}
        onChangeText={onChange}
        editable={canEdit}
        accessibilityLabel={field.name}
      />
    );
  }

  return (
    <TextField
      placeholder={field.placeholder ?? spec.placeholder}
      value={value}
      onChangeText={onChange}
      editable={canEdit}
      keyboardType={spec.inputMode === 'decimal' ? 'decimal-pad' : spec.inputMode === 'url' ? 'url' : 'default'}
      multiline={spec.multiline}
      accessibilityLabel={field.name}
    />
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.base},
  bannerError: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  fieldRow: {
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
  },
  fieldLabel: {flexShrink: 1},
  controlWrap: {width: '100%'},
  chipWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  fieldError: {width: '100%', marginTop: 2},
  historySection: {borderTopWidth: StyleSheet.hairlineWidth},
  historyToggle: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.base},
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
