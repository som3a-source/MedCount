export interface PrintDocumentOptions {
  title: string;
  bodyHtml: string;
  orientation?: 'landscape' | 'portrait';
  paperSize?: 'A4' | 'A3' | 'Letter';
  marginMm?: number;
  extraCss?: string;
}

interface NativePrintBridge {
  printHtml?: (html: string, jobName: string, landscape: boolean) => void;
}

declare global {
  interface Window {
    AlMohaderPrint?: NativePrintBridge;
  }
}

export function hasNativeAndroidPrint(): boolean {
  return typeof window !== 'undefined' && typeof window.AlMohaderPrint?.printHtml === 'function';
}

function collectHeadStylesHtml(): string {
  const parts: string[] = [];
  if (typeof document === 'undefined') return '';
  const nodes = document.head.querySelectorAll('style, link[rel="stylesheet"]');
  nodes.forEach((node) => {
    if (node.tagName === 'LINK') {
      const href = (node as HTMLLinkElement).href;
      if (href) {
        parts.push(`<link rel="stylesheet" href="${href.replace(/"/g, '&quot;')}" />`);
      }
    } else if (node.tagName === 'STYLE') {
      parts.push(`<style>${node.textContent || ''}</style>`);
    }
  });
  return parts.join('\n');
}

function escapeHtmlAttr(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildStandalonePrintHtml(opts: PrintDocumentOptions): string {
  const orientation = opts.orientation === 'portrait' ? 'portrait' : 'landscape';
  const paperSize = opts.paperSize || 'A4';
  const marginMm = Number.isFinite(opts.marginMm) ? Number(opts.marginMm) : 6;
  const stylesHtml = collectHeadStylesHtml();

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlAttr(opts.title)}</title>
  ${stylesHtml}
  <style>
    @page {
      size: ${paperSize} ${orientation};
      margin: ${marginMm}mm;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #000000 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      overflow: visible !important;
    }
    .no-print {
      display: none !important;
    }
    .print-sheet {
      box-sizing: border-box !important;
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 !important;
      padding: 3.5mm !important;
      border: 1.5px solid #0f172a !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      page-break-after: always !important;
      break-after: page !important;
      overflow: visible !important;
      min-height: 0 !important;
    }
    .print-sheet:last-child {
      page-break-after: auto !important;
      break-after: auto !important;
    }
    .print-sheet table {
      width: 100% !important;
      border-collapse: collapse !important;
      table-layout: fixed !important;
    }
    .stock-shade-row {
      background-color: #e5e7eb !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    ${opts.extraCss || ''}
  </style>
</head>
<body dir="rtl">
  ${opts.bodyHtml}
</body>
</html>`;
}

/**
 * Reliable universal print helper:
 * 1) Uses native Android PrintManager bridge when running inside the Al-Mohader APK.
 * 2) Uses a clean hidden iframe (never blocked window.open popups) in desktop/mobile browsers & iframes.
 * 3) Falls back to window.print() if iframe printing throws.
 */
export function printHtmlDocument(opts: PrintDocumentOptions): boolean {
  const orientation = opts.orientation === 'portrait' ? 'portrait' : 'landscape';
  const fullHtml = buildStandalonePrintHtml({ ...opts, orientation });

  // 1) Native Android APK PrintManager
  if (hasNativeAndroidPrint()) {
    try {
      window.AlMohaderPrint!.printHtml!(fullHtml, opts.title || 'Al-Mohader', orientation === 'landscape');
      return true;
    } catch {
      // fall through to iframe print
    }
  }

  // 2) Isolated hidden iframe print (supports @page landscape/portrait reliably)
  try {
    const existing = document.getElementById('__almohader_print_iframe');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = '__almohader_print_iframe';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      iframe.remove();
      window.print();
      return true;
    }

    doc.open();
    doc.write(fullHtml);
    doc.close();

    const runPrint = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        try {
          window.print();
        } catch {
          // ignore
        }
      } finally {
        window.setTimeout(() => {
          iframe.remove();
        }, 12000);
      }
    };

    const imgs = Array.from(doc.images || []);
    if (imgs.length === 0) {
      window.setTimeout(runPrint, 220);
    } else {
      let remaining = imgs.length;
      let fired = false;
      const doneOne = () => {
        remaining -= 1;
        if (remaining <= 0 && !fired) {
          fired = true;
          window.setTimeout(runPrint, 120);
        }
      };
      imgs.forEach((img) => {
        if (img.complete) doneOne();
        else {
          img.addEventListener('load', doneOne, { once: true });
          img.addEventListener('error', doneOne, { once: true });
        }
      });
      window.setTimeout(() => {
        if (!fired) {
          fired = true;
          runPrint();
        }
      }, 900);
    }
    return true;
  } catch {
    try {
      window.print();
      return true;
    } catch {
      return false;
    }
  }
}

export function printElementsFromHtml(
  elements: (HTMLElement | null | undefined)[],
  opts: Omit<PrintDocumentOptions, 'bodyHtml'>
): boolean {
  const html = elements
    .filter((el): el is HTMLElement => Boolean(el))
    .map((el) => el.outerHTML)
    .join('\n');
  if (!html) return false;
  return printHtmlDocument({ ...opts, bodyHtml: html });
}
