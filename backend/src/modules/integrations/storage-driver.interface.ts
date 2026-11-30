export interface StorageUploadInput {
  key: string;
  buffer: Buffer;
  contentType: string;
}

export interface StorageUploadResult {
  providerKey: string;
  bucketName: string | null;
  storageKey: string;
  sizeBytes: number;
  checksumSha256: string;
}

export interface StorageHeadResult {
  exists: boolean;
  sizeBytes?: number;
  contentType?: string;
}

export interface StorageDriver {
  readonly providerKey: string;
  putObject(input: StorageUploadInput): Promise<StorageUploadResult>;
  getObject(key: string, bucketName?: string | null): Promise<Buffer>;
  headObject(key: string, bucketName?: string | null): Promise<StorageHeadResult>;
  deleteObject(key: string, bucketName?: string | null): Promise<void>;
  getPresignedUrl(
    key: string,
    opts?: { expiresSeconds?: number; bucketName?: string | null },
  ): Promise<string | null>;
}
