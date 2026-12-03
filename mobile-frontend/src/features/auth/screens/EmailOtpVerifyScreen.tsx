/**
 * Email OTP verification screen.
 *
 * Re-uses the OtpVerifyScreen composition with email-specific labels.
 * The coordinator handles the submit delegation (OTP vs email OTP).
 *
 * BLOCKED: endpoint schema unknown.
 * DEPENDENCY: contracts/api/openapi.json
 */

import React from 'react';

import {OtpVerifyScreen} from './OtpVerifyScreen';

/** Thin re-export — rendering is handled by OtpVerifyScreen which reads
 *  otpChannel from coordinator state. */
export function EmailOtpVerifyScreen(): React.JSX.Element {
  return <OtpVerifyScreen />;
}
