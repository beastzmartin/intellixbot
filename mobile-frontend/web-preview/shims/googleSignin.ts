export const GoogleSignin = {
  configure: (): void => undefined,
  hasPlayServices: async (): Promise<boolean> => false,
  signIn: async (): Promise<never> => {
    throw new Error('Google Native Sign-In requires an Android/iOS native build.');
  },
  signOut: async (): Promise<void> => undefined,
  revokeAccess: async (): Promise<void> => undefined,
};

export default {GoogleSignin};
