/**
 * Countdown timer for OTP resend gating.
 *
 * Returns:
 *  - secondsRemaining: 0 when resend is allowed
 *  - canResend: true when secondsRemaining === 0
 *
 * Re-computes on every 1-second tick after the component mounts.
 * Cleans up the interval on unmount.
 */

import {useState, useEffect, useCallback} from 'react';
import {AppState} from 'react-native';

export function useResendTimer(resendAvailableAt: number | null): {
  secondsRemaining: number;
  canResend: boolean;
} {
  const computeRemaining = useCallback((): number => {
    if (resendAvailableAt == null) {
      return 0;
    }
    return Math.max(0, Math.ceil((resendAvailableAt - Date.now()) / 1000));
  }, [resendAvailableAt]);

  const [secondsRemaining, setSecondsRemaining] = useState(computeRemaining);

  useEffect(() => {
    setSecondsRemaining(computeRemaining());

    if (resendAvailableAt == null) {
      return;
    }

    const id = setInterval(() => {
      const remaining = computeRemaining();
      setSecondsRemaining(remaining);
      if (remaining === 0) {
        clearInterval(id);
      }
    }, 1000);

    // Recalculate immediately when app returns to foreground (clock may have drifted)
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setSecondsRemaining(computeRemaining());
      }
    });

    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [resendAvailableAt, computeRemaining]);

  return {secondsRemaining, canResend: secondsRemaining === 0};
}
