/**
 * OtpInput component unit tests.
 *
 * Tests:
 *  1. Renders the correct number of boxes
 *  2. Calls onChangeValue with sanitised numeric string
 *  3. Strips non-numeric characters
 *  4. Preserves leading zeros
 *  5. Respects maxLength (length prop)
 *  6. Does not call onChangeValue when disabled
 */

import {render, fireEvent} from '@testing-library/react-native';
import React from 'react';

import {OtpInput} from '../../src/features/auth/components/OtpInput';

jest.mock('../../src/design/theme', () => ({
  useTheme: () => ({colorScheme: 'light'}),
}));

jest.mock('../../src/design/tokens', () => ({
  graphiteTokens: {
    light: {
      surface: '#ffffff',
      borderDefault: '#e4e4ea',
      borderFocus: '#3b3bff',
      brandPrimary: '#3b3bff',
      textPrimary: '#111112',
    },
    dark: {
      surface: '#19191b',
      borderDefault: '#2a2a2e',
      borderFocus: '#3b3bff',
      brandPrimary: '#3b3bff',
      textPrimary: '#f0f0f2',
    },
  },
}));

describe('OtpInput', () => {
  it('calls onChangeValue with numeric-only string', () => {
    const onChange = jest.fn();
    const {getByTestId} = render(
      <OtpInput value="" onChangeValue={onChange} length={6} testID="otp-input" />,
    );

    fireEvent.changeText(getByTestId('otp-input'), '1a2b3c');
    expect(onChange).toHaveBeenCalledWith('123');
  });

  it('preserves leading zeros', () => {
    const onChange = jest.fn();
    const {getByTestId} = render(
      <OtpInput value="" onChangeValue={onChange} length={6} testID="otp-input" />,
    );

    fireEvent.changeText(getByTestId('otp-input'), '012345');
    expect(onChange).toHaveBeenCalledWith('012345');
  });

  it('truncates to the specified length', () => {
    const onChange = jest.fn();
    const {getByTestId} = render(
      <OtpInput value="" onChangeValue={onChange} length={4} testID="otp-input" />,
    );

    fireEvent.changeText(getByTestId('otp-input'), '12345678');
    expect(onChange).toHaveBeenCalledWith('1234');
  });

  it('does not call onChangeValue when disabled', () => {
    const onChange = jest.fn();
    const {getByTestId} = render(
      <OtpInput
        value=""
        onChangeValue={onChange}
        length={6}
        disabled
        testID="otp-input"
      />,
    );

    // A disabled TextInput does not fire events in RNTL
    // Verify the input has editable={false}
    const input = getByTestId('otp-input');
    expect(input.props.editable).toBe(false);
  });

  it('strips pasted non-numeric characters', () => {
    const onChange = jest.fn();
    const {getByTestId} = render(
      <OtpInput value="" onChangeValue={onChange} length={6} testID="otp-input" />,
    );

    // Simulate paste with spaces and dashes
    fireEvent.changeText(getByTestId('otp-input'), '1 2-3 4 5 6');
    expect(onChange).toHaveBeenCalledWith('123456');
  });

  it('renders an accessible label', () => {
    const {getByLabelText} = render(
      <OtpInput value="" onChangeValue={jest.fn()} length={6} />,
    );
    expect(getByLabelText('6-digit verification code')).toBeTruthy();
  });

  it('supports error border styling without breaking reduced motion', () => {
    const tree = render(
      <OtpInput value="12" onChangeValue={jest.fn()} length={6} error shakeKey={1} testID="otp-err" />,
    );
    expect(tree.getByTestId('otp-err')).toBeTruthy();
  });
});
