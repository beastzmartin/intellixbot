/**
 * Web preview stand-in for expo-sqlite. The encrypted offline store never opens in the preview
 * (it keeps browser storage and says it is not encrypted); this refuses loudly if anything tries.
 * Preview only.
 */
export async function openDatabaseAsync(): Promise<never> {
  throw new Error('expo-sqlite is not available in the web preview.');
}

export async function deleteDatabaseAsync(): Promise<void> {
  return undefined;
}
