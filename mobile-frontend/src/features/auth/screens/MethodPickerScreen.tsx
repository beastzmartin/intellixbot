/**
 * Backwards-compatible MethodPickerScreen export.
 *
 * Sign-in has been consolidated into the unified single-screen Graphite 2.0
 * LoginScreen experience. Re-exporting keeps navigation & existing test imports
 * intact without duplicate screen code.
 */

export {LoginScreen as MethodPickerScreen} from './LoginScreen';
