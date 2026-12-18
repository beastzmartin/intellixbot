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

export interface StorageFileInput {
  key: string;
  filePath: string;
  contentType: string;
}

export interface StorageDriver {
  readonly providerKey: string;
  putObject(input: StorageUploadInput): Promise<StorageUploadResult>;
  /** Stores a file from local disk without holding it in memory where the provider allows it. */
  putFile(input: StorageFileInput): Promise<StorageUploadResult>;
  getStream(key: string, bucketName?: string | null): Promise<NodeJS.ReadableStream>;
  getObject(key: string, bucketName?: string | null): Promise<Buffer>;
  headObject(key: string, bucketName?: string | null): Promise<StorageHeadResult>;
  deleteObject(key: string, bucketName?: string | null): Promise<void>;
  getPresignedUrl(
    key: string,
    opts?: {
      expiresSeconds?: number;
      bucketName?: string | null;
      responseContentDisposition?: string;
      responseContentType?: string;
    },
  ): Promise<string | null>;
}
