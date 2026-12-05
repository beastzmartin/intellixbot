import React from 'react';
import {Modal as RNModal, type ModalProps} from 'react-native';

import {useReducedMotion} from '../useReducedMotion';

/**
 * React Native's Modal with Reduce Motion respected: when it is on, sheets
 * and dialogs appear without the slide or fade. Same props as RN Modal.
 */
export function Modal({animationType, ...rest}: ModalProps): React.JSX.Element {
  const reduced = useReducedMotion();
  return <RNModal {...rest} animationType={reduced ? 'none' : animationType} />;
}
