/**
 * International phone number input.
 *
 * Uses libphonenumber-js for E.164 normalization and full country coverage. The
 * parent component receives both the display-formatted value and the validated
 * E.164 string.
 */

import {getCountries, getCountryCallingCode, isValidPhoneNumber, parsePhoneNumber} from 'libphonenumber-js';
import type {CountryCode} from 'libphonenumber-js';
import React, {forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type ReturnKeyTypeOptions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {SearchableSelectSheet, type SelectOption} from '../../../design/components/DateTimePickerSheet';
import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {typographyScale} from '../../../design/typography';

interface Country {
  code: CountryCode;
  dial: string;
  name: string;
}

export const DEFAULT_PHONE_COUNTRY: CountryCode = 'IN';

const DEFAULT_COUNTRY: Country = {code: DEFAULT_PHONE_COUNTRY, dial: '+91', name: 'India'};

const PINNED_CODES: ReadonlyArray<CountryCode> = ['IN', 'US', 'GB', 'AE', 'SA', 'SG', 'PK', 'BD', 'ID', 'MY', 'AU', 'CA', 'DE', 'FR'];

const FALLBACK_NAMES: Partial<Record<CountryCode, string>> = {
  IN: 'India',
  US: 'United States',
  GB: 'United Kingdom',
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
  SG: 'Singapore',
  PK: 'Pakistan',
  BD: 'Bangladesh',
  ID: 'Indonesia',
  MY: 'Malaysia',
  AU: 'Australia',
  CA: 'Canada',
  DE: 'Germany',
  FR: 'France',
  EG: 'Egypt',
  NG: 'Nigeria',
  ZA: 'South Africa',
  PH: 'Philippines',
  TR: 'Turkey',
  BR: 'Brazil',
};

function buildCountryList(): Country[] {
  let displayNames: Intl.DisplayNames | null = null;
  try {
    displayNames = new Intl.DisplayNames(['en'], {type: 'region'});
  } catch {
    displayNames = null;
  }
  const all = getCountries().map(code => {
    const dial = `+${getCountryCallingCode(code)}`;
    const resolved = displayNames?.of(code) ?? FALLBACK_NAMES[code] ?? code;
    return {code, dial, name: resolved};
  });
  const pinnedSet = new Set<CountryCode>(PINNED_CODES);
  const pinned = PINNED_CODES.map(code => all.find(c => c.code === code)).filter((c): c is Country => c != null);
  const rest = all
    .filter(c => !pinnedSet.has(c.code))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...pinned, ...rest];
}

const ALL_COUNTRIES = buildCountryList();

export interface PhoneInputValue {
  nationalNumber: string;
  e164: string | null;
  isValid: boolean;
  countryCode: CountryCode;
}

export function createEmptyPhoneValue(countryCode: CountryCode = DEFAULT_PHONE_COUNTRY): PhoneInputValue {
  return {
    nationalNumber: '',
    e164: null,
    isValid: false,
    countryCode,
  };
}

interface PhoneInputProps {
  value: PhoneInputValue;
  onChangeValue: (value: PhoneInputValue) => void;
  label?: string | undefined;
  error?: string | null | undefined;
  hint?: string | null | undefined;
  tone?: 'surface' | 'canvas' | undefined;
  disabled?: boolean | undefined;
  style?: StyleProp<ViewStyle> | undefined;
  testID?: string | undefined;
  autoFocus?: boolean | undefined;
  returnKeyType?: ReturnKeyTypeOptions | undefined;
  onSubmitEditing?: (() => void) | undefined;
  onBlur?: (() => void) | undefined;
}

function parseAndValidate(national: string, country: CountryCode): PhoneInputValue {
  if (national.trim() === '') {
    return {nationalNumber: national, e164: null, isValid: false, countryCode: country};
  }
  try {
    if (isValidPhoneNumber(national, country)) {
      const parsed = parsePhoneNumber(national, country);
      return {
        nationalNumber: national,
        e164: parsed.format('E.164'),
        isValid: true,
        countryCode: country,
      };
    }
  } catch {
    // libphonenumber-js throws on completely invalid input
  }
  return {nationalNumber: national, e164: null, isValid: false, countryCode: country};
}

export const PhoneInput = forwardRef<TextInput, PhoneInputProps>(function PhoneInput(
  {
    value,
    onChangeValue,
    label,
    error,
    hint,
    tone = 'surface',
    disabled = false,
    style,
    testID,
    autoFocus = false,
    returnKeyType = 'done',
    onSubmitEditing,
    onBlur,
  },
  ref,
): React.JSX.Element {
  const tokens = useTheme();
  const [pickerVisible, setPickerVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<TextInput>(null);

  useImperativeHandle(ref, () => inputRef.current as TextInput, []);

  const hasError = error != null && error !== '';
  const selectedCountry = ALL_COUNTRIES.find(c => c.code === value.countryCode) ?? DEFAULT_COUNTRY;
  const countryOptions = useMemo<SelectOption[]>(
    () => ALL_COUNTRIES.map(c => ({value: c.code, label: c.name, detail: c.dial})),
    [],
  );

  const handleNationalChange = useCallback(
    (text: string) => {
      onChangeValue(parseAndValidate(text, value.countryCode));
    },
    [value.countryCode, onChangeValue],
  );

  const handleCountrySelect = useCallback(
    (nextCode: string | null) => {
      if (nextCode == null) {
        return;
      }
      const country = ALL_COUNTRIES.find(c => c.code === nextCode);
      if (country == null) {
        return;
      }
      setPickerVisible(false);
      const updated = parseAndValidate(value.nationalNumber, country.code);
      onChangeValue(updated);
      setTimeout(() => inputRef.current?.focus(), 100);
    },
    [value.nationalNumber, onChangeValue],
  );

  const fieldBg = disabled ? tokens.surfaceTertiary : tone === 'canvas' ? tokens.canvas : tokens.surfaceSecondary;
  const borderColor = hasError
    ? tokens.semanticDanger
    : focused
      ? tokens.borderFocus
      : value.isValid
        ? tokens.brandPrimary
        : tokens.borderDefault;
  const borderWidth = hasError || focused || value.isValid ? 1.5 : 1;

  return (
    <View style={[styles.wrap, style]}>
      {label != null && (
        <Text variant="labelSm" color="secondary">
          {label}
        </Text>
      )}
      <View style={styles.container}>
        <Pressable
          onPress={() => setPickerVisible(true)}
          disabled={disabled}
          style={({pressed}) => [
            styles.countryChip,
            {
              backgroundColor: pressed ? tokens.surfacePressed : fieldBg,
              borderColor: tokens.borderDefault,
              opacity: disabled ? 0.45 : 1,
            },
          ]}
          accessibilityLabel={`Country: ${selectedCountry.name} (${selectedCountry.dial}). Tap to change.`}
          accessibilityRole="button"
        >
          <Text variant="labelMd" color="primary" style={styles.mono}>
            {selectedCountry.dial}
          </Text>
          <Icon name="chevron-down" color={tokens.textSecondary} size={14} />
        </Pressable>

        <TextInput
          ref={inputRef}
          value={value.nationalNumber}
          onChangeText={handleNationalChange}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel-national"
          placeholder="98765 43210"
          placeholderTextColor={tokens.textPlaceholder}
          editable={!disabled}
          autoFocus={autoFocus}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          style={[
            styles.input,
            Platform.OS === 'web' ? ({outlineStyle: 'none'} as never) : null,
            {
              backgroundColor: fieldBg,
              borderColor,
              borderWidth,
              color: disabled ? tokens.textMuted : tokens.textPrimary,
            },
          ]}
          testID={testID ?? 'phone-input'}
          accessibilityLabel={label ?? 'Phone number'}
          accessibilityHint={hasError ? error : hint ?? undefined}
        />

        <SearchableSelectSheet
          visible={pickerVisible}
          title="Select country"
          searchPlaceholder="Search country or dial code"
          options={countryOptions}
          selectedValue={selectedCountry.code}
          onSelect={handleCountrySelect}
          onClose={() => setPickerVisible(false)}
        />
      </View>
      {hasError ? (
        <View style={styles.errorRow} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Icon name="alert" color={tokens.semanticDanger} size={14} />
          <Text variant="bodySm" color="danger" style={styles.errorText}>
            {error}
          </Text>
        </View>
      ) : hint != null && hint !== '' ? (
        <Text variant="bodySm" color="secondary">
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.xs,
  },
  container: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  countryChip: {
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: sizes.control.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  mono: {fontVariant: ['tabular-nums']},
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: sizes.control.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    fontFamily: typographyScale.bodyLg.fontFamily,
    fontSize: typographyScale.bodyLg.fontSize,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  errorText: {
    flex: 1,
    minWidth: 0,
  },
});
