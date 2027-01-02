import { useMemo } from 'react';
import QRCode from 'qrcode';

export interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
  className?: string;
}

/**
 * Renders a crisp, camera-scannable SVG QR code synchronously using Reed-Solomon error correction.
 * Always renders dark modules on a pure white quiet-zone so phone cameras scan reliably in Dark mode.
 */
export function QrCodeSvg({ value, size = 132, label, className }: QrCodeSvgProps) {
  const { viewBox, pathD } = useMemo(() => {
    try {
      const qr = QRCode.create(value || ' ', { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const margin = 2;
      const total = count + margin * 2;
      const parts: string[] = [];
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.modules.get(r, c)) {
            parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
          }
        }
      }
      return {
        viewBox: `0 0 ${total} ${total}`,
        pathD: parts.join(''),
      };
    } catch {
      return { viewBox: '0 0 21 21', pathD: '' };
    }
  }, [value]);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={label || `QR code for ${value}`}
      viewBox={viewBox}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width="100%" height="100%" fill="#ffffff" />
      <path d={pathD} fill="#0f172a" />
    </svg>
  );
}
