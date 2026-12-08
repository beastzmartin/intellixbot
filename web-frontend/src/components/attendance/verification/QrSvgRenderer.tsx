'use client';

import React, { useMemo } from 'react';
import { encodeQrMatrix } from '@/lib/qr/renderQrSvg';

export interface QrSvgRendererProps {
  value: string;
  sizePx?: number;
  quietZone?: number;
  className?: string;
  label?: string;
}

export function QrSvgRenderer({
  value,
  sizePx = 220,
  quietZone = 4,
  className,
  label = 'Rotating Office Attendance QR Code',
}: QrSvgRendererProps) {
  const { viewBoxSize, pathData, error } = useMemo(() => {
    try {
      const { size, modules } = encodeQrMatrix(value);
      const quiet = Math.max(2, quietZone);
      const vb = size + quiet * 2;
      let path = '';
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (modules[r][c]) {
            path += `M${c + quiet},${r + quiet}h1v1h-1z`;
          }
        }
      }
      return { viewBoxSize: vb, pathData: path, error: null as string | null };
    } catch (err: any) {
      return { viewBoxSize: 29, pathData: '', error: err?.message || 'Unable to encode QR payload' };
    }
  }, [value, quietZone]);

  if (error) {
    return (
      <div className="p-3 rounded border border-destructive/30 bg-destructive/10 text-destructive text-[11px]">
        {error}
      </div>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      width={sizePx}
      height={sizePx}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
      className={className}
    >
      <rect width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
      <path d={pathData} fill="#09090b" />
    </svg>
  );
}
