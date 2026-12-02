'use client';

import React, { useEffect, useState } from 'react';
import { apiDownloadBlob } from '@/lib/api/client';

const PRIVATE = /^\/api\/v1(\/files\/assets\/.+)$/;

/**
 * Uploaded images are private files: an <img> cannot send the access token, so they are fetched with it.
 * Any other address is used as it is. While loading or on failure the fallback is shown.
 */
export function AssetImage({
  src,
  alt,
  className,
  fallback = null,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
}) {
  const path = src?.match(PRIVATE)?.[1];
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    setBlobUrl(null);
    if (!path) return;
    let live = true;
    let url: string | null = null;
    apiDownloadBlob(path)
      .then(({ blob }) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, src]);

  const shown = path ? blobUrl : src;
  if (!shown || failed) return <>{fallback}</>;
  return <img src={shown} alt={alt} className={className} onError={() => setFailed(true)} />;
}
