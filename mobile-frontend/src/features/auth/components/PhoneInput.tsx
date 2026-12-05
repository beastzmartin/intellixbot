/**
 * International phone number input.
 *
 * Uses libphonenumber-js for E.164 normalization. The parent component receives
 * both the display-formatted value and the validated E.164 string.
 *
 * Layout: [Country Code Selector] [National Number Input]
 *
 * The country code is a simple tappable chip. For Part 2, common regions are
 * included; a full country picker should be added in a future iteration.
 */

import {parsePhoneNumber, isValidPhoneNumber} from 'libphonenumber-js';
import type {CountryCode} from 'libphonenumber-js';
import React, {useState, useCallback, useRef} from 'react';
import {View, TextInput, TouchableOpacity, FlatList, StyleSheet, type StyleProp, type ViewStyle, } from 'react-native';

import {Modal} from '../../../design/components/Modal';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';

interface Country {
  code: CountryCode;
  dial: string;
  name: string;
}

const DEFAULT_COUNTRY: Country = {code: 'IN', dial: '+91', name: 'India'};

const COUNTRIES: Country[] = [
  {code: 'US', dial: '+1', name: 'United States'},
  {code: 'GB', dial: '+44', name: 'United Kingdom'},
  {code: 'IN', dial: '+91', name: 'India'},
  {code: 'PK', dial: '+92', name: 'Pakistan'},
  {code: 'AE', dial: '+971', name: 'UAE'},
  {code: 'SA', dial: '+966', name: 'Saudi Arabia'},
  {code: 'EG', dial: '+20', name: 'Egypt'},
  {code: 'NG', dial: '+234', name: 'Nigeria'},
  {code: 'ZA', dial: '+27', name: 'South Africa'},
  {code: 'BD', dial: '+880', name: 'Bangladesh'},
  {code: 'ID', dial: '+62', name: 'Indonesia'},
  {code: 'MY', dial: '+60', name: 'Malaysia'},
  {code: 'SG', dial: '+65', name: 'Singapore'},
  {code: 'PH', dial: '+63', name: 'Philippines'},
  {code: 'TR', dial: '+90', name: 'Turkey'},
  {code: 'DE', dial: '+49', name: 'Germany'},
  {code: 'FR', dial: '+33', name: 'France'},
  {code: 'CA', dial: '+1', name: 'Canada'},
  {code: 'AU', dial: '+61', name: 'Australia'},
  {code: 'BR', dial: '+55', name: 'Brazil'},
];

export interface PhoneInputValue {
  nationalNumber: string;
  e164: string | null;
  isValid: boolean;
  countryCode: CountryCode;
}

interface PhoneInputProps {
  value: PhoneInputValue;
  onChangeValue: (value: PhoneInputValue) => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  autoFocus?: boolean;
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

export function PhoneInput({
  value,
  onChangeValue,
  disabled = false,
  style,
  testID,
  autoFocus = false,
}: PhoneInputProps): React.JSX.Element {
  const tokens = useTheme();
  const [pickerVisible, setPickerVisible] = useState(false);
  const inputRef = useRef<TextInput>(null);

  const selectedCountry = COUNTRIES.find(c => c.code === value.countryCode) ?? DEFAULT_COUNTRY;

  const handleNationalChange = useCallback(
    (text: string) => {
      onChangeValue(parseAndValidate(text, value.countryCode));
    },
    [value.countryCode, onChangeValue],
  );

  const handleCountrySelect = useCallback(
    (country: Country) => {
      setPickerVisible(false);
      const updated = parseAndValidate(value.nationalNumber, country.code);
      onChangeValue(updated);
      setTimeout(() => inputRef.current?.focus(), 100);
    },
    [value.nationalNumber, onChangeValue],
  );

  return (
    <View style={[styles.container, style]}>
      {/* Country code chip */}
      <TouchableOpacity
        onPress={() => setPickerVisible(true)}
        disabled={disabled}
        style={[
          styles.countryChip,
          {
            backgroundColor: tokens.surface,
            borderColor: tokens.borderDefault,
          },
        ]}
        accessibilityLabel={`Country: ${selectedCountry.name}. Tap to change.`}
        accessibilityRole="button"
      >
        <Text variant="bodyMd" color="primary">
          {selectedCountry.dial}
        </Text>
      </TouchableOpacity>

      {/* National number */}
      <TextInput
        ref={inputRef}
        value={value.nationalNumber}
        onChangeText={handleNationalChange}
        keyboardType="phone-pad"
        textContentType="telephoneNumber"
        autoComplete="tel-national"
        placeholder="Phone number"
        placeholderTextColor={tokens.textMuted}
        editable={!disabled}
        autoFocus={autoFocus}
        returnKeyType="done"
        style={[
          styles.input,
          {
            backgroundColor: tokens.surface,
            borderColor: value.isValid ? tokens.brandPrimary : tokens.borderDefault,
            color: tokens.textPrimary,
            fontFamily: 'IBMPlexSans-Regular',
          },
        ]}
        testID={testID ?? 'phone-input'}
        accessibilityLabel="Phone number"
      />

      {/* Country picker modal */}
      <Modal
        visible={pickerVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setPickerVisible(false)}
      >
        <View style={[styles.modal, {backgroundColor: tokens.canvas}]}>
          <View style={[styles.modalHeader, {borderBottomColor: tokens.borderDefault}]}>
            <Text variant="headingMd" color="primary">Select Country</Text>
            <TouchableOpacity
              onPress={() => setPickerVisible(false)}
              accessibilityLabel="Close country picker"
              accessibilityRole="button"
            >
              <Text variant="bodyMd" color="brand">Done</Text>
            </TouchableOpacity>
          </View>
          <FlatList
            data={COUNTRIES}
            keyExtractor={item => item.code}
            renderItem={({item}) => (
              <TouchableOpacity
                onPress={() => handleCountrySelect(item)}
                style={[styles.countryRow, {borderBottomColor: tokens.hairline}]}
                accessibilityRole="button"
                accessibilityLabel={`${item.name} ${item.dial}`}
              >
                <Text variant="bodyMd" color="primary">{item.name}</Text>
                <Text variant="bodyMd" color="muted">{item.dial}</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 8,
  },
  countryChip: {
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 16,
  },
  modal: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
  },
  countryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
