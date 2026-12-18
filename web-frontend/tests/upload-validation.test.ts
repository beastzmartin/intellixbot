import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCKED_UPLOAD_EXTENSIONS,
  MAX_UPLOAD_BYTES,
  PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS,
  formatFileUploadError,
  validateClientFileForUpload,
} from '../src/lib/files/uploadValidation.ts';

test('validateClientFileForUpload blocks dangerous executables, SVG, HTML, JS, empty, and oversized files', () => {
  const blockedSamples = [
    { name: 'payload.svg', size: 128, type: 'image/svg+xml' },
    { name: 'index.html', size: 128, type: 'text/html' },
    { name: 'run.exe', size: 512, type: 'application/octet-stream' },
    { name: 'script.js', size: 64, type: 'application/javascript' },
    { name: 'double.svg.png', size: 128, type: 'image/png' },
    { name: 'empty.pdf', size: 0, type: 'application/pdf' },
    { name: 'huge.pdf', size: MAX_UPLOAD_BYTES + 1, type: 'application/pdf' },
    { name: 'xml-spoof.txt', size: 100, type: 'text/html' },
  ];

  for (const sample of blockedSamples) {
    const res = validateClientFileForUpload(sample);
    assert.equal(res.valid, false, `Expected "${sample.name}" (${sample.type}) to be rejected`);
    assert.ok(res.code);
  }
});

test('validateClientFileForUpload accepts allowed project and portal documents and rejects SVG in portal allowlist', () => {
  assert.ok(BLOCKED_UPLOAD_EXTENSIONS.has('.svg'));
  assert.equal(PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS.has('.svg'), false);

  const okPdf = validateClientFileForUpload(
    { name: 'contract.pdf', size: 1024, type: 'application/pdf' },
    { allowedExtensions: PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS },
  );
  assert.equal(okPdf.valid, true);

  const badExt = validateClientFileForUpload(
    { name: 'archive.tar.gz', size: 1024, type: 'application/gzip' },
    { allowedExtensions: PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS },
  );
  assert.equal(badExt.valid, false);
  assert.equal(badExt.code, 'UNSUPPORTED_FILE_TYPE');
});

test('formatFileUploadError surfaces actionable messages for quota, MIME mismatch, and expired upload tokens', () => {
  assert.match(formatFileUploadError({ code: 'PLAN_LIMIT_REACHED' }), /storage quota/i);
  assert.match(formatFileUploadError({ code: 'MIME_MISMATCH' }), /do not match/i);
  assert.match(formatFileUploadError({ code: 'FILE_ASSET_EXPIRED' }), /expired/i);
  assert.match(formatFileUploadError({ code: 'STORAGE_KEY_FORBIDDEN' }), /permission/i);
});
