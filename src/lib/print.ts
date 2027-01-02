export interface PrintDocumentOptions {
  title: string;
  bodyHtml: string;
  orientation?: 'landscape' | 'portrait';
  paperSize?: 'A4' | 'A3' | 'Letter';
  marginMm?: number;
  extraCss?: string;
  selfContained?: boolean;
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

function buildSharedPrintRules(
  orientation: 'landscape' | 'portrait',
  paperSize: string,
  marginMm: number,
  extraCss = ''
): string {
  return `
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
      background: #ffffff !important;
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
    ${extraCss}
  `;
}

export function buildStandalonePrintHtml(opts: PrintDocumentOptions): string {
  const orientation = opts.orientation === 'portrait' ? 'portrait' : 'landscape';
  const paperSize = opts.paperSize || 'A4';
  const marginMm = Number.isFinite(opts.marginMm) ? Number(opts.marginMm) : 6;
  const stylesHtml = opts.selfContained ? '' : collectHeadStylesHtml();

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlAttr(opts.title)}</title>
  ${stylesHtml}
  <style>
    ${buildSharedPrintRules(orientation, paperSize, marginMm, opts.extraCss)}
  </style>
</head>
<body dir="rtl">
  ${opts.bodyHtml}
</body>
</html>`;
}

const DIRECT_ROOT_ID = '__almohader_active_print_root';
const DIRECT_STYLE_ID = '__almohader_active_print_style';
let activeCleanupTimer: number | null = null;
let activeAfterPrintHandler: (() => void) | null = null;

function cleanupDirectPrintMount() {
  if (activeCleanupTimer !== null) {
    window.clearTimeout(activeCleanupTimer);
    activeCleanupTimer = null;
  }
  if (activeAfterPrintHandler) {
    window.removeEventListener('afterprint', activeAfterPrintHandler);
    activeAfterPrintHandler = null;
  }
  const root = document.getElementById(DIRECT_ROOT_ID);
  if (root) root.remove();
  const style = document.getElementById(DIRECT_STYLE_ID);
  if (style) style.remove();
}

/**
 * Reliable universal print helper:
 * 1) Inside Al-Mohader Android APK, invokes native PrintManager bridge immediately.
 * 2) In Android Chrome, PC browsers, and iframes, mounts a dedicated print root directly on
 *    document.body and calls window.print() SYNCHRONOUSLY inside the click gesture so the
 *    system print / Save-as-PDF dialog opens automatically without popup or async blocks.
 */
export function printHtmlDocument(opts: PrintDocumentOptions): boolean {
  const orientation = opts.orientation === 'portrait' ? 'portrait' : 'landscape';
  const paperSize = opts.paperSize || 'A4';
  const marginMm = Number.isFinite(opts.marginMm) ? Number(opts.marginMm) : 6;

  // 1) Native Android APK PrintManager bridge (synchronous call within user click)
  if (hasNativeAndroidPrint()) {
    try {
      const fullHtml = buildStandalonePrintHtml({ ...opts, orientation, paperSize, marginMm });
      window.AlMohaderPrint!.printHtml!(fullHtml, opts.title || 'Al-Mohader', orientation === 'landscape');
      return true;
    } catch {
      // fall through to synchronous direct-DOM window.print()
    }
  }

  // 2) Synchronous direct-DOM print root + window.print() (preserves user gesture on Android & PC)
  try {
    cleanupDirectPrintMount();

    const styleEl = document.createElement('style');
    styleEl.id = DIRECT_STYLE_ID;
    styleEl.textContent = `
      #${DIRECT_ROOT_ID} {
        display: none;
      }
      @media print {
        @page {
          size: ${paperSize} ${orientation};
          margin: ${marginMm}mm;
        }
        html, body {
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          color: #000000 !important;
          height: auto !important;
          overflow: visible !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        body > *:not(#${DIRECT_ROOT_ID}) {
          display: none !important;
        }
        #${DIRECT_ROOT_ID} {
          display: block !important;
          position: static !important;
          width: 100% !important;
          max-width: 100% !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          overflow: visible !important;
        }
        #${DIRECT_ROOT_ID} .print-sheet {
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
          background: #ffffff !important;
        }
        #${DIRECT_ROOT_ID} .print-sheet:last-child {
          page-break-after: auto !important;
          break-after: auto !important;
        }
        #${DIRECT_ROOT_ID} .print-sheet table {
          width: 100% !important;
          border-collapse: collapse !important;
          table-layout: fixed !important;
        }
        #${DIRECT_ROOT_ID} .stock-shade-row {
          background-color: #e5e7eb !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        ${opts.extraCss || ''}
      }
    `;

    const rootEl = document.createElement('div');
    rootEl.id = DIRECT_ROOT_ID;
    rootEl.innerHTML = opts.bodyHtml;

    const prevTitle = document.title;
    if (opts.title) {
      document.title = opts.title;
    }

    document.head.appendChild(styleEl);
    document.body.appendChild(rootEl);

    const onAfterPrint = () => {
      document.title = prevTitle;
      cleanupDirectPrintMount();
    };
    activeAfterPrintHandler = onAfterPrint;
    window.addEventListener('afterprint', onAfterPrint, { once: true });

    // Trigger system print dialog synchronously inside the user click gesture!
    window.print();

    // Safety cleanup for browsers that do not fire afterprint reliably
    activeCleanupTimer = window.setTimeout(() => {
      document.title = prevTitle;
      cleanupDirectPrintMount();
    }, 30000);

    return true;
  } catch {
    cleanupDirectPrintMount();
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
