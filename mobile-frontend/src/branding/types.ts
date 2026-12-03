export interface PublicBranding {
  appName: string;
  logoUrl: string | null;
  tagline: string | null;
  primaryColor: string | null;
}

export type BrandingLoadState =
  | {status: 'loading'}
  | {status: 'loaded'; branding: PublicBranding}
  | {status: 'error'; lastKnown: PublicBranding | null};
