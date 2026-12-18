export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export const BLOCKED_UPLOAD_EXTENSIONS = new Set<string>([
  '.exe', '.dll', '.sys', '.drv', '.ocx', '.cpl',
  '.bat', '.cmd', '.com', '.scr', '.pif', '.msi', '.msp', '.mst',
  '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.wsf', '.wsh', '.hta',
  '.jar', '.jnlp', '.reg', '.inf', '.lnk', '.scf', '.url',
  '.sh', '.bash', '.zsh', '.csh', '.ksh', '.fish',
  '.bin', '.run', '.appimage', '.deb', '.rpm', '.dmg', '.pkg', '.app',
  '.so', '.dylib', '.elf', '.out',
  '.html', '.htm', '.xhtml', '.shtml', '.mhtml', '.svg', '.svgz',
  '.xml', '.xsl', '.xslt', '.dtd', '.xsd',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
  '.php', '.php3', '.php4', '.php5', '.phtml', '.phar',
  '.asp', '.aspx', '.jsp', '.jspx', '.cfm', '.cgi', '.pl', '.py', '.rb',
  '.swf', '.wasm',
]);

export const PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS = new Set<string>([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.md', '.csv', '.json', '.png', '.jpg', '.jpeg',
  '.gif', '.webp', '.zip',
]);

export const SAFE_PREVIEW_IMAGE_MIME_TYPES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/x-icon',
]);

export function getFileExtension(fileName?: string | null): string {
  const base = String(fileName || '').trim().split(/[\\/]/).pop() || '';
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx).toLowerCase();
}

export function formatFileSize(bytes?: number | null): string {
  const value = Math.max(0, Number(bytes || 0));
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ClientUploadValidationResult {
  valid: boolean;
  code?: string;
  message?: string;
}

export function validateClientFileForUpload(
  file: Pick<File, 'name' | 'size' | 'type'>,
  opts?: {
    maxBytes?: number;
    allowedExtensions?: ReadonlySet<string>;
  },
): ClientUploadValidationResult {
  const cleanName = String(file?.name || '').trim();
  if (!cleanName) {
    return { valid: false, code: 'INVALID_FILE_NAME', message: 'Select a valid file.' };
  }
  const maxBytes = opts?.maxBytes ?? MAX_UPLOAD_BYTES;
  if (!file.size || file.size <= 0) {
    return { valid: false, code: 'EMPTY_UPLOAD_FILE', message: `"${cleanName}" is empty and cannot be uploaded.` };
  }
  if (file.size > maxBytes) {
    return {
      valid: false,
      code: 'ATTACHMENT_TOO_LARGE',
      message: `"${cleanName}" (${formatFileSize(file.size)}) exceeds the ${formatFileSize(maxBytes)} upload limit.`,
    };
  }

  const ext = getFileExtension(cleanName);
  const parts = cleanName.toLowerCase().split('.');
  const hasBlockedInnerExt =
    parts.length >= 3 && parts.slice(1, -1).some((p) => BLOCKED_UPLOAD_EXTENSIONS.has(`.${p}`));
  if ((ext && BLOCKED_UPLOAD_EXTENSIONS.has(ext)) || hasBlockedInnerExt) {
    return {
      valid: false,
      code: 'DISALLOWED_FILE_TYPE',
      message: `Security policy blocks uploading "${ext || cleanName}" executable or active markup files.`,
    };
  }

  const normMime = String(file.type || '').split(';')[0].trim().toLowerCase();
  if (
    normMime &&
    (normMime.includes('svg') ||
      normMime.includes('html') ||
      normMime === 'application/xml' ||
      normMime === 'text/xml' ||
      normMime.includes('javascript'))
  ) {
    return {
      valid: false,
      code: 'DISALLOWED_FILE_TYPE',
      message: `File content type "${normMime}" is blocked for security reasons.`,
    };
  }

  if (opts?.allowedExtensions && (!ext || !opts.allowedExtensions.has(ext))) {
    return {
      valid: false,
      code: 'UNSUPPORTED_FILE_TYPE',
      message: `Unsupported format "${ext || 'unknown'}". Allowed formats include PDF, Office docs, images (PNG/JPEG/GIF/WebP), CSV, TXT, and ZIP.`,
    };
  }

  return { valid: true };
}

export function formatFileUploadError(err: any, fallback = 'File upload failed.'): string {
  const code = String(err?.code || err?.data?.code || '').toUpperCase();
  const message = String(err?.message || '').trim();
  switch (code) {
    case 'PLAN_LIMIT_REACHED':
      return message || 'Workspace storage quota has been reached. Free up space or upgrade your plan to upload more files.';
    case 'ATTACHMENT_TOO_LARGE':
    case 'PAYLOAD_TOO_LARGE':
      return message || 'File exceeds the maximum allowed upload size (25 MB).';
    case 'DISALLOWED_FILE_TYPE':
    case 'UNSUPPORTED_FILE_TYPE':
      return message || 'This file format is blocked or unsupported.';
    case 'MIME_MISMATCH':
    case 'INVALID_IMAGE_FILE':
      return message || 'The file contents do not match its declared extension or format.';
    case 'EMPTY_UPLOAD_FILE':
      return message || 'Empty files cannot be uploaded.';
    case 'FILE_ASSET_EXPIRED':
      return 'The staged file upload reference expired. Please re-select the file and retry.';
    case 'STORAGE_KEY_FORBIDDEN':
      return 'You do not have permission to reference this workspace file.';
    default:
      return message || fallback;
  }
}

export function readFileAsBase64WithProgress(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0 && onProgress) {
        onProgress(Math.min(50, Math.round((ev.loaded / ev.total) * 50)));
      }
    };
    reader.onload = () => {
      const raw = String(reader.result || '');
      const base64 = raw.includes(',') ? raw.split(',')[1] : raw;
      if (onProgress) onProgress(55);
      resolve(base64);
    };
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}
