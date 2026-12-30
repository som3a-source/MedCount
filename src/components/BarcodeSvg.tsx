import { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import bwipjs from 'bwip-js';
import type { LabelBarcodeFormat } from '../shared/types.ts';

interface BarcodeSvgProps {
  value: string;
  format?: LabelBarcodeFormat;
  height?: number;
  width?: number;
  displayValue?: boolean;
  fontSize?: number;
  className?: string;
}

const JSB_FORMAT_MAP: Partial<Record<LabelBarcodeFormat, string>> = {
  CODE128: 'CODE128',
  CODE128B: 'CODE128B',
  CODE39: 'CODE39',
  EAN13: 'EAN13',
  CODABAR: 'codabar',
  ITF: 'ITF',
};

const BWIP_BCID_MAP: Partial<Record<LabelBarcodeFormat, string>> = {
  CODE93: 'code93',
  PDF417: 'pdf417',
  QRCODE: 'qrcode',
  DATAMATRIX: 'datamatrix',
};

export function BarcodeSvg({
  value,
  format = 'CODE128',
  height = 28,
  width = 1.35,
  displayValue = true,
  fontSize = 10,
  className = '',
}: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallbackNote, setFallbackNote] = useState('');
  const clean = String(value || '').trim();

  const bwipBcid = BWIP_BCID_MAP[format];
  const is2D = format === 'QRCODE' || format === 'DATAMATRIX' || format === 'PDF417';

  useEffect(() => {
    setFallbackNote('');
    if (!clean) return;

    if (bwipBcid) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      try {
        const scale = Math.max(1, Math.min(4, Math.round(width * 1.6)));
        const opts: Parameters<typeof bwipjs.toCanvas>[1] = {
          bcid: bwipBcid,
          text: clean,
          scale,
          barcolor: '0f172a',
          textcolor: '0f172a',
          includetext: displayValue && format !== 'QRCODE' && format !== 'DATAMATRIX',
          textxalign: 'center',
          textsize: Math.max(7, Math.round(fontSize * 0.9)),
          paddingwidth: 1,
          paddingheight: 1,
        };
        if (format === 'PDF417') {
          opts.height = Math.max(6, Math.round(height / 2.2));
          opts.columns = 2;
          opts.eclevel = 2;
        } else if (format === 'CODE93') {
          opts.height = Math.max(6, Math.round(height / 2.5));
        } else if (format === 'QRCODE' || format === 'DATAMATRIX') {
          opts.scale = Math.max(2, Math.min(5, Math.round(height / 10)));
        }
        bwipjs.toCanvas(canvas, opts);
      } catch {
        setFallbackNote(clean);
      }
      return;
    }

    const svgEl = svgRef.current;
    if (!svgEl) return;
    const jsbFormat = JSB_FORMAT_MAP[format] || 'CODE128';
    try {
      let renderValue = clean;
      // Strict numeric formats gracefully fall back to CODE128 if value contains incompatible characters
      let effectiveFormat = jsbFormat;
      if (format === 'EAN13' && !/^\d{12,13}$/.test(clean)) {
        effectiveFormat = 'CODE128';
        setFallbackNote('تحويل تلقائي إلى CODE128');
      } else if (format === 'ITF' && !/^\d{2,}$/.test(clean)) {
        effectiveFormat = 'CODE128';
        setFallbackNote('تحويل تلقائي إلى CODE128');
      } else if (format === 'CODABAR' && !/^[A-Da-d]?[0-9\-$:/.+]+[A-Da-d]?$/.test(clean)) {
        effectiveFormat = 'CODE128';
        setFallbackNote('تحويل تلقائي إلى CODE128');
      }
      if (format === 'ITF' && effectiveFormat === 'ITF' && renderValue.length % 2 === 1) {
        renderValue = `0${renderValue}`;
      }

      JsBarcode(svgEl, renderValue, {
        format: effectiveFormat,
        width,
        height,
        displayValue,
        fontSize,
        font: 'monospace',
        fontOptions: 'bold',
        textMargin: 1,
        margin: 0,
        marginLeft: 2,
        marginRight: 2,
        lineColor: '#0f172a',
        background: 'transparent',
      });
    } catch {
      try {
        JsBarcode(svgEl, clean, {
          format: 'CODE128',
          width,
          height,
          displayValue,
          fontSize,
          font: 'monospace',
          fontOptions: 'bold',
          textMargin: 1,
          margin: 0,
          marginLeft: 2,
          marginRight: 2,
          lineColor: '#0f172a',
          background: 'transparent',
        });
      } catch {
        while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);
      }
    }
  }, [clean, format, bwipBcid, height, width, displayValue, fontSize]);

  if (!clean) return null;

  if (bwipBcid) {
    return (
      <div className={`inline-flex flex-col items-center max-w-full ${className}`}>
        <canvas
          ref={canvasRef}
          className="max-w-full h-auto block"
          style={is2D ? { maxHeight: `${Math.max(24, height + (format === 'PDF417' ? 16 : 22))}px` } : undefined}
          aria-label={`barcode ${format} ${clean}`}
        />
        {displayValue && (format === 'QRCODE' || format === 'DATAMATRIX' || fallbackNote) && (
          <span
            className="font-mono font-bold text-slate-900 leading-none mt-0.5 whitespace-nowrap"
            style={{ fontSize: `${fontSize}px` }}
          >
            {clean}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={`inline-flex flex-col items-center max-w-full ${className}`}>
      <svg
        ref={svgRef}
        className="max-w-full h-auto block"
        aria-label={`barcode ${format} ${clean}`}
      />
      {fallbackNote && (
        <span className="text-[7px] text-slate-400 leading-none mt-0.5 whitespace-nowrap">{fallbackNote}</span>
      )}
    </div>
  );
}
