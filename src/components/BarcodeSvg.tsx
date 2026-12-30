import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeSvgProps {
  value: string;
  height?: number;
  width?: number;
  displayValue?: boolean;
  fontSize?: number;
  className?: string;
}

export function BarcodeSvg({
  value,
  height = 28,
  width = 1.35,
  displayValue = true,
  fontSize = 10,
  className = '',
}: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const clean = String(value || '').trim();

  useEffect(() => {
    if (!svgRef.current || !clean) return;
    try {
      JsBarcode(svgRef.current, clean, {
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
      // Fallback: leave SVG empty if unsupported character
      while (svgRef.current.firstChild) svgRef.current.removeChild(svgRef.current.firstChild);
    }
  }, [clean, height, width, displayValue, fontSize]);

  if (!clean) return null;

  return (
    <svg
      ref={svgRef}
      className={`max-w-full h-auto block ${className}`}
      aria-label={`barcode ${clean}`}
    />
  );
}
