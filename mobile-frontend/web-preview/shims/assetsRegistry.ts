const assets: Array<Record<string, unknown>> = [];

export function registerAsset(asset: Record<string, unknown>): number {
  return assets.push(asset);
}

export function getAssetByID(assetId: number): Record<string, unknown> | undefined {
  return assets[assetId - 1];
}
