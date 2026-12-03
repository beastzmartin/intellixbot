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
import {Alert, Pressable, StyleSheet, Switch, Text, TextInput, View} from 'react-native';

import type {ConfirmedScope} from '../../workspaces/types';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {fetchTaskFieldForm, setTaskFieldValues} from '../api/tasks';
import type {TaskFieldForm, FieldDefinition} from '../api/schemas';
import {specForType, decodeDisplay} from './fieldTypes';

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

export function CustomFieldsSection({scope, taskId, taskVersion, canEdit}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [localValues, setLocalValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldIssue[]>([]);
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
    return localValues[fieldId] !== undefined ? localValues[fieldId] : serverValue;
  };

  const handleChange = (fieldId: string, value: string) => {
    setLocalValues(prev => ({...prev, [fieldId]: value}));
  };

  const handleSave = async () => {
    if (!canEdit) {
      return;
    }
    setSaving(true);
    setFieldErrors([]);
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
          const issues: FieldIssue[] = (result.problem as any).fieldIssues ?? [];
          if (issues.length > 0) {
            setFieldErrors(issues);
          } else {
            Alert.alert('Could not save fields', result.problem.detail ?? 'Something went wrong.');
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
        <Text style={[styles.sectionTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>
          Custom fields
        </Text>
        {hasUnsaved && canEdit && (
          <Pressable onPress={() => void handleSave()} disabled={saving} style={[styles.saveBtn, {backgroundColor: tokens.brandPrimary}]}>
            <Text style={[styles.saveBtnText, {fontFamily: fontFamilies.sansMedium, color: tokens.textOnBrand}]}>
              {saving ? 'Saving…' : 'Save'}
            </Text>
          </Pressable>
        )}
      </View>

      {form.fields.map(field => {
        const value = getLocalValue(field.id, field.value);
        const spec = specForType(field.fieldType);
        const fieldError = fieldErrors.find(e => e.field === field.id || e.field === field.name);
        const displayValue = decodeDisplay(field.fieldType, value, field.options?.map(o => ({key: o.key, label: o.label})));

        return (
          <View key={field.id} style={[styles.fieldRow, {borderTopColor: tokens.hairline}]}>
            <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>
              {field.name}
              {field.isRequired === true && <Text style={{color: tokens.semanticDanger}}> *</Text>}
            </Text>

            <FieldControl
              field={field}
              value={value}
              canEdit={canEdit && field.canEdit !== false}
              tokens={tokens}
              onChange={v => handleChange(field.id, v)}
            />

            {fieldError != null && (
              <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>
                {fieldError.message}
              </Text>
            )}
          </View>
        );
      })}

      {form.history.length > 0 && (
        <View style={[styles.historySection, {borderTopColor: tokens.hairline}]}>
          <Pressable onPress={() => setShowHistory(h => !h)} style={styles.historyToggle}>
            <Text style={[styles.historyLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
              Earlier answers ({form.history.length}) {showHistory ? '▲' : '▼'}
            </Text>
          </Pressable>
          {showHistory && form.history.map(h => (
            <View key={h.id} style={[styles.historyRow, {borderTopColor: tokens.hairline}]}>
              <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>{h.name}</Text>
              <Text style={[styles.historyValue, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>{h.display}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function FieldControl({field, value, canEdit, tokens, onChange}: {
  field: FieldDefinition & {value: string; display: string};
  value: string;
  canEdit: boolean;
  tokens: any;
  onChange: (v: string) => void;
}): React.JSX.Element {
  const spec = specForType(field.fieldType);

  if (field.fieldType === 'CHECKBOX') {
    return (
      <Switch
        value={value === 'true'}
        onValueChange={v => onChange(v ? 'true' : 'false')}
        disabled={!canEdit}
        trackColor={{true: tokens.brandPrimary}}
      />
    );
  }

  if (field.fieldType === 'SELECT' && field.options != null) {
    return (
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
        {field.options.filter(o => o.isActive !== false).map(opt => (
          <Pressable
            key={opt.key}
            onPress={() => canEdit && onChange(value === opt.key ? '' : opt.key)}
            style={[
              {
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: value === opt.key ? tokens.brandPrimary : tokens.borderDefault,
                backgroundColor: value === opt.key ? tokens.brandPrimary : 'transparent',
              },
            ]}
          >
            <Text style={{fontSize: 12, fontFamily: tokens.sansRegular, color: value === opt.key ? tokens.textOnBrand : tokens.textSecondary}}>
              {opt.label}
            </Text>
          </Pressable>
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
      <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
        {field.options.filter(o => o.isActive !== false).map(opt => {
          const isSelected = selected.includes(opt.key);
          return (
            <Pressable
              key={opt.key}
              onPress={() => {
                if (!canEdit) {
                  return;
                }
                const next = isSelected ? selected.filter(k => k !== opt.key) : [...selected, opt.key];
                onChange(JSON.stringify(next));
              }}
              style={[
                {
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: isSelected ? tokens.brandPrimary : tokens.borderDefault,
                  backgroundColor: isSelected ? tokens.brandPrimary : 'transparent',
                },
              ]}
            >
              <Text style={{fontSize: 12, color: isSelected ? tokens.textOnBrand : tokens.textSecondary}}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  // DATE / DATETIME: show as text with a placeholder; full picker integration requires DeadlinePicker extension
  if (field.fieldType === 'DATE' || field.fieldType === 'DATETIME') {
    return (
      <TextInput
        style={{fontSize: 13, color: value ? tokens.textPrimary : tokens.textDisabled}}
        placeholder={spec.placeholder}
        placeholderTextColor={tokens.textDisabled}
        value={value}
        onChangeText={onChange}
        editable={canEdit}
        keyboardType="default"
      />
    );
  }

  // Default: text input
  return (
    <TextInput
      style={{
        fontSize: 13,
        color: tokens.textPrimary,
        flex: 1,
        textAlign: 'right',
        minHeight: spec.multiline ? 60 : undefined,
      }}
      placeholder={field.placeholder ?? spec.placeholder}
      placeholderTextColor={tokens.textDisabled}
      value={value}
      onChangeText={onChange}
      editable={canEdit}
      keyboardType={spec.inputMode === 'decimal' ? 'decimal-pad' : spec.inputMode === 'url' ? 'url' : 'default'}
      multiline={spec.multiline}
      textAlignVertical={spec.multiline ? 'top' : 'center'}
    />
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: 0.5, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.base},
  sectionTitle: {fontSize: 14},
  saveBtn: {paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.sm},
  saveBtnText: {fontSize: 12},
  fieldRow: {
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderTopWidth: 0.5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  fieldLabel: {fontSize: 13, flex: 1},
  fieldError: {fontSize: 11, width: '100%', marginTop: 2},
  historySection: {borderTopWidth: 0.5},
  historyToggle: {padding: spacing.base},
  historyLabel: {fontSize: 12},
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderTopWidth: 0.5,
  },
  historyValue: {fontSize: 12},
});
