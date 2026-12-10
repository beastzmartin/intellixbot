export const errorCodes = {
  OPERATION_CANCELED: 'OPERATION_CANCELED',
  IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS',
  UNABLE_TO_OPEN_FILE_TYPE: 'UNABLE_TO_OPEN_FILE_TYPE',
} as const;

export const types = {
  allFiles: '*/*',
  images: 'image/*',
  pdf: 'application/pdf',
  csv: 'text/csv',
} as const;

export function isErrorWithCode(error: unknown): error is {code: string} {
  return typeof error === 'object' && error !== null && typeof (error as {code?: unknown}).code === 'string';
}

export async function pick(options?: {type?: ReadonlyArray<string>}): Promise<
  Array<{
    uri: string;
    name: string | null;
    error: string | null;
    type: string | null;
    nativeType: string | null;
    size: number | null;
    isVirtual: boolean | null;
    convertibleToMimeTypes: null;
    hasRequestedType: boolean;
  }>
> {
  if (typeof document === 'undefined') {
    return [];
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (options?.type != null && options.type.length > 0 && !options.type.includes('*/*')) {
      input.accept = options.type.join(',');
    }
    let settled = false;
    const cleanup = (): void => {
      input.remove();
    };
    input.onchange = (): void => {
      settled = true;
      const file = input.files?.[0];
      cleanup();
      if (file == null) {
        reject(Object.assign(new Error('Document picking canceled'), {code: errorCodes.OPERATION_CANCELED}));
        return;
      }
      const uri = URL.createObjectURL(file);
      resolve([
        {
          uri,
          name: file.name,
          error: null,
          type: file.type || 'application/octet-stream',
          nativeType: file.type || 'application/octet-stream',
          size: file.size,
          isVirtual: false,
          convertibleToMimeTypes: null,
          hasRequestedType: true,
        },
      ]);
    };
    input.oncancel = (): void => {
      settled = true;
      cleanup();
      reject(Object.assign(new Error('Document picking canceled'), {code: errorCodes.OPERATION_CANCELED}));
    };
    window.addEventListener(
      'focus',
      () => {
        setTimeout(() => {
          if (!settled && (input.files?.length ?? 0) === 0) {
            settled = true;
            cleanup();
            reject(Object.assign(new Error('Document picking canceled'), {code: errorCodes.OPERATION_CANCELED}));
          }
        }, 400);
      },
      {once: true},
    );
    input.click();
  });
}
