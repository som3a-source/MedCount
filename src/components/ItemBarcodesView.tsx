import { useCallback, useEffect, useRef, useState } from 'react';
import {
  QrCode,
  ScanBarcode,
  Search,
  Plus,
  Trash2,
  Download,
  Upload,
  History,
  AlertTriangle,
  CheckCircle2,
  X,
  MapPin,
} from 'lucide-react';
import type {
  AuthUser,
  CatalogItem,
  CycleInfo,
  ItemHistoryEntry,
  UploadResponse,
} from '../shared/types.ts';
import { apiFetch, apiPost, apiUpload, ApiError, downloadWithAuth, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface ItemBarcodesViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo | null;
  onNotice: (n: Notice) => void;
}

interface LocationItemPreview {
  item_code: string;
  name: string;
  location: string;
  price: string;
  qty: string;
  barcodes: { id: number; barcode: string; code_type: string; added_by: string; created: string }[];
}

export function ItemBarcodesView({ user, cycleInfo, onNotice }: ItemBarcodesViewProps) {
  const canManage = ['owner', 'admin', 'supervisor'].includes(user.role);

  // Fast Location -> Scan Barcode Workflow (used by both Preparer & Admin)
  const [locScan, setLocScan] = useState('');
  const [locItems, setLocItems] = useState<LocationItemPreview[]>([]);
  const [selectedItemCode, setSelectedItemCode] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [codeType, setCodeType] = useState<'barcode' | 'qr'>('barcode');
  const [linking, setLinking] = useState(false);
  const [conflictInfo, setConflictInfo] = useState<{
    barcode: string;
    existingItemCode: string;
    existingItemName: string;
    targetItemCode: string;
  } | null>(null);

  // Permanent Catalog Browser
  const [searchQ, setSearchQ] = useState('');
  const [page, setPage] = useState(1);
  const [catalog, setCatalog] = useState<{ items: CatalogItem[]; total: number; pages: number }>({
    items: [],
    total: 0,
    pages: 1,
  });
  const [loadingList, setLoadingList] = useState(false);

  // History modal
  const [historyCode, setHistoryCode] = useState<string | null>(null);
  const [historyEntries, setHistoryEntries] = useState<ItemHistoryEntry[]>([]);

  // Import Excel state
  const fileRef = useRef<HTMLInputElement>(null);
  const [impFile, setImpFile] = useState<UploadResponse | null>(null);
  const [impCodeCol, setImpCodeCol] = useState(-1);
  const [impNameCol, setImpNameCol] = useState(-1);
  const [impLocCol, setImpLocCol] = useState(-1);
  const [impPriceCol, setImpPriceCol] = useState(-1);
  const [impBcCol, setImpBcCol] = useState(-1);

  const bcInputRef = useRef<HTMLInputElement>(null);

  const loadCatalog = useCallback(async (qVal: string, pVal: number) => {
    setLoadingList(true);
    try {
      const res = await apiFetch<{ items: CatalogItem[]; total: number; pages: number }>(
        `/api/catalog/items?q=${encodeURIComponent(qVal)}&page=${pVal}&limit=30`
      );
      setCatalog({ items: res.items, total: res.total, pages: res.pages });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل قاعدة الأصناف' });
    } finally {
      setLoadingList(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadCatalog(searchQ, page);
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  async function findByLocation() {
    const loc = locScan.trim();
    if (!loc) return;
    try {
      const res = await apiPost<{ items: LocationItemPreview[] }>('/api/catalog/item-by-location', {
        cycle: cycleInfo?.cycle.id || 0,
        location: loc,
      });
      setLocItems(res.items);
      if (res.items.length > 0) {
        setSelectedItemCode(res.items[0].item_code);
        setTimeout(() => bcInputRef.current?.focus(), 60);
      } else {
        setSelectedItemCode('');
        onNotice({ type: 'warn', text: `لا يوجد صنف مسجل في الموقع (${loc})` });
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر البحث بالموقع' });
    }
  }

  async function linkBarcode(itemCode: string, barcode: string, force = false) {
    const cleanCode = itemCode.trim();
    const cleanBc = barcode.trim();
    if (!cleanCode || !cleanBc) return;
    setLinking(true);
    setConflictInfo(null);
    try {
      const res = await apiPost<{
        ok: boolean;
        alreadyLinked?: boolean;
        barcodes?: LocationItemPreview['barcodes'];
      }>('/api/catalog/barcode', {
        item_code: cleanCode,
        barcode: cleanBc,
        code_type: codeType,
        force,
      });
      if (res.alreadyLinked) {
        onNotice({ type: 'ok', text: 'هذا الباركود مرتبط بالفعل بنفس الصنف' });
      } else {
        onNotice({ type: 'ok', text: `تم حفظ ${codeType === 'qr' ? 'QR' : 'الباركود'} للصنف ${cleanCode}` });
      }
      setNewBarcode('');
      if (res.barcodes) {
        setLocItems((prev) =>
          prev.map((it) => (it.item_code === cleanCode ? { ...it, barcodes: res.barcodes! } : it))
        );
      }
      void loadCatalog(searchQ, page);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictInfo({
          barcode: cleanBc,
          existingItemCode: String(err.data.existingItemCode || ''),
          existingItemName: String(err.data.existingItemName || ''),
          targetItemCode: cleanCode,
        });
      } else {
        onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر ربط الباركود' });
      }
    } finally {
      setLinking(false);
    }
  }

  async function deleteBarcode(id: number) {
    try {
      const res = await fetch(`/api/catalog/barcode/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${localStorage.getItem('mc_token') || ''}` },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر حذف الباركود');
      }
      onNotice({ type: 'ok', text: 'تم حذف الباركود' });
      setLocItems((prev) =>
        prev.map((it) => ({ ...it, barcodes: it.barcodes.filter((b) => b.id !== id) }))
      );
      void loadCatalog(searchQ, page);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الحذف' });
    }
  }

  async function openHistory(code: string) {
    setHistoryCode(code);
    try {
      const rows = await apiFetch<ItemHistoryEntry[]>(
        `/api/catalog/history?item_code=${encodeURIComponent(code)}`
      );
      setHistoryEntries(rows);
    } catch {
      setHistoryEntries([]);
    }
  }

  async function handleExportCatalog() {
    try {
      await downloadWithAuth('/api/catalog/export', 'MedCount_Items_Barcodes.xlsx');
      onNotice({ type: 'ok', text: 'تم تصدير قاعدة الأصناف والباركود' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التصدير' });
    }
  }

  async function handlePickImportFile(file: File | undefined) {
    if (!file) return;
    try {
      const res = await apiUpload<UploadResponse>('/api/upload', file);
      setImpFile(res);
      const sheet = res.sheets[0];
      setImpCodeCol(sheet.guess.code);
      setImpNameCol(sheet.guess.name);
      setImpLocCol(sheet.guess.location);
      setImpPriceCol(sheet.guess.price);
      const bcIdx = sheet.head.findIndex((h) => /barcode|باركود|ean|qr/i.test(h));
      setImpBcCol(bcIdx);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر قراءة الملف' });
    }
  }

  async function applyCatalogImport() {
    if (!impFile) return;
    try {
      const res = await apiPost<{ itemsUpserted: number; barcodesAdded: number; conflicts: number }>(
        '/api/catalog/import',
        {
          file: impFile.file,
          sheet: impFile.sheets[0].sheet,
          codeCol: impCodeCol,
          nameCol: impNameCol,
          locCol: impLocCol,
          priceCol: impPriceCol,
          barcodeCol: impBcCol,
        }
      );
      onNotice({
        type: 'ok',
        text: `تم تحديث ${res.itemsUpserted} صنف · إضافة ${res.barcodesAdded} باركود (تعارضات: ${res.conflicts})`,
      });
      setImpFile(null);
      void loadCatalog(searchQ, 1);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الاستيراد' });
    }
  }

  const activeLocItem = locItems.find((i) => i.item_code === selectedItemCode) || locItems[0] || null;

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Header */}
      <section className="bg-white border border-slate-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-brand-soft text-brand-deep flex items-center justify-center">
            <QrCode className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900">إدارة باركود الأصناف</h1>
            <p className="text-xs text-slate-500">
              ربط دائم بين <span className="ltr-code font-mono">ITEM_CODE</span> والباركود / QR عبر جميع الدورات
            </p>
          </div>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCatalog}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير</span>
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>استيراد</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xlsm,.xlsb,.xls,.ods,.csv,.tsv"
              className="hidden"
              onChange={(e) => {
                void handlePickImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        )}
      </section>

      {/* Excel Import Mapper (Admin/Owner only) */}
      {impFile && canManage && (
        <section className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-amber-950">استيراد: {impFile.originalName}</h3>
            <button type="button" onClick={() => setImpFile(null)} className="text-slate-500">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            {[
              { label: 'ITEM_CODE *', val: impCodeCol, set: setImpCodeCol },
              { label: 'الاسم', val: impNameCol, set: setImpNameCol },
              { label: 'الموقع', val: impLocCol, set: setImpLocCol },
              { label: 'السعر', val: impPriceCol, set: setImpPriceCol },
              { label: 'الباركود', val: impBcCol, set: setImpBcCol },
            ].map((f) => (
              <label key={f.label} className="block">
                <span className="block font-bold text-slate-700 mb-1">{f.label}</span>
                <select
                  value={f.val}
                  onChange={(e) => f.set(Number(e.target.value))}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value={-1}>—</option>
                  {impFile.sheets[0].head.map((h, i) => (
                    <option key={i} value={i}>{h || `عمود ${i + 1}`}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void applyCatalogImport()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand text-white text-xs font-bold cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>حفظ وتحديث القاعدة الدائمة</span>
          </button>
        </section>
      )}

      {/* Fast Field Workflow: Scan Location -> Reveal Item -> Scan Barcode/QR */}
      <section className="bg-white border-2 border-brand rounded-xl p-4 space-y-3">
        <div className="text-xs font-bold text-brand-deep flex items-center gap-1.5">
          <MapPin className="w-4 h-4" />
          <span>ربط سريع من الموقع</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void findByLocation();
          }}
          className="flex gap-2"
        >
          <input
            value={locScan}
            onChange={(e) => setLocScan(e.target.value)}
            placeholder="امسح أو اكتب اللوكيشن (مثال: 03-11D1-10)..."
            className="ltr-code flex-1 h-11 px-3 rounded-lg border-2 border-slate-300 focus:border-brand text-sm font-mono font-bold focus:outline-none"
          />
          <button
            type="submit"
            className="h-11 px-4 rounded-lg bg-brand text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ScanBarcode className="w-4 h-4" />
            <span>جلب الصنف</span>
          </button>
        </form>

        {activeLocItem && (
          <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 space-y-3">
            {locItems.length > 1 && (
              <select
                value={selectedItemCode}
                onChange={(e) => setSelectedItemCode(e.target.value)}
                className="w-full h-9 px-2 rounded-lg border border-teal-300 bg-white text-xs font-bold"
              >
                {locItems.map((it) => (
                  <option key={it.item_code} value={it.item_code}>
                    {it.item_code} — {it.name}
                  </option>
                ))}
              </select>
            )}

            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">{activeLocItem.name}</div>
                <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap gap-3">
                  <span>
                    ITEM: <strong className="ltr-code font-mono text-slate-900">{activeLocItem.item_code}</strong>
                  </span>
                  <span>
                    الموقع: <strong className="ltr-code font-mono text-teal-900">{activeLocItem.location}</strong>
                  </span>
                  {activeLocItem.price && (
                    <span>
                      السعر: <strong className="ltr-code font-mono">{formatNum(Number(activeLocItem.price))}</strong>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Linked barcodes chips */}
            {activeLocItem.barcodes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {activeLocItem.barcodes.map((b) => (
                  <span
                    key={b.id}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white border border-teal-300 text-xs font-mono font-bold text-slate-900"
                  >
                    <span className="text-[10px] text-teal-700 uppercase">{b.code_type}</span>
                    <span className="ltr-code">{b.barcode}</span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => void deleteBarcode(b.id)}
                        className="text-rose-500 hover:text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            {/* Add Barcode / QR Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void linkBarcode(activeLocItem.item_code, newBarcode, false);
              }}
              className="flex flex-wrap gap-2"
            >
              <select
                value={codeType}
                onChange={(e) => setCodeType(e.target.value as 'barcode' | 'qr')}
                className="h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
              >
                <option value="barcode">Barcode</option>
                <option value="qr">QR</option>
              </select>
              <input
                ref={bcInputRef}
                value={newBarcode}
                onChange={(e) => setNewBarcode(e.target.value)}
                placeholder="امسح باركود العلبة أو QR لربطه دائماً..."
                className="ltr-code flex-1 min-w-[180px] h-10 px-3 rounded-lg border-2 border-brand bg-white text-sm font-mono font-bold focus:outline-none"
              />
              <button
                type="submit"
                disabled={linking || !newBarcode.trim()}
                className="h-10 px-4 rounded-lg bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>حفظ الربط</span>
              </button>
            </form>
          </div>
        )}

        {/* Duplicate Barcode Conflict Alert */}
        {conflictInfo && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>
                الباركود <strong className="ltr-code font-mono">{conflictInfo.barcode}</strong> مرتبط بصنف آخر (
                <strong className="ltr-code font-mono">{conflictInfo.existingItemCode}</strong>
                {conflictInfo.existingItemName ? ` - ${conflictInfo.existingItemName}` : ''})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void linkBarcode(conflictInfo.targetItemCode, conflictInfo.barcode, true)}
                className="px-3 py-1 rounded-lg bg-rose-700 text-white font-bold cursor-pointer"
              >
                نقل للصنف الجديد
              </button>
              <button
                type="button"
                onClick={() => setConflictInfo(null)}
                className="px-2 py-1 rounded-lg border border-rose-300 bg-white font-bold cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Permanent Catalog Search Table */}
      <section className="bg-white border border-slate-300 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              void loadCatalog(searchQ, 1);
            }}
            className="flex gap-2 flex-1 min-w-[220px] max-w-md"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="بحث بالاسم أو ITEM_CODE أو الباركود..."
                className="w-full h-9 pr-9 pl-3 rounded-lg border border-slate-300 bg-slate-50 focus:bg-white text-xs focus:outline-none focus:border-brand"
              />
            </div>
            <button
              type="submit"
              className="h-9 px-3 rounded-lg bg-brand text-white text-xs font-bold cursor-pointer"
            >
              بحث
            </button>
          </form>
          <span className="text-xs text-slate-500 font-bold tabular-nums">
            إجمالي القاعدة: <span className="ltr-code font-mono text-slate-900">{formatNum(catalog.total, 0)}</span>
          </span>
        </div>

        {loadingList ? (
          <div className="py-8 text-center text-xs text-slate-500">جارٍ التحميل...</div>
        ) : catalog.items.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">لا توجد أصناف مطابقة</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {catalog.items.map((it) => (
              <div key={it.item_code} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs sm:text-sm font-bold text-slate-900 break-words">{it.name}</div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 mt-0.5">
                    <span>
                      ITEM: <strong className="ltr-code font-mono text-slate-800">{it.item_code}</strong>
                    </span>
                    <span>
                      الموقع: <strong className="ltr-code font-mono text-teal-800">{it.default_location || '—'}</strong>
                    </span>
                    {it.last_price && (
                      <span>
                        السعر: <strong className="ltr-code font-mono">{formatNum(Number(it.last_price))}</strong>
                      </span>
                    )}
                  </div>
                  {it.barcodes.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {it.barcodes.map((b) => (
                        <span
                          key={b.id}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono font-bold text-slate-800"
                        >
                          <span className="ltr-code">{b.barcode}</span>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => void deleteBarcode(b.id)}
                              className="text-rose-500 hover:text-rose-700 cursor-pointer"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedItemCode(it.item_code);
                      setLocItems([
                        {
                          item_code: it.item_code,
                          name: it.name,
                          location: it.default_location,
                          price: it.last_price,
                          qty: it.last_qty,
                          barcodes: it.barcodes,
                        },
                      ]);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      setTimeout(() => bcInputRef.current?.focus(), 200);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-brand/40 bg-brand-soft text-brand-deep text-[11px] font-bold cursor-pointer"
                  >
                    ربط باركود
                  </button>
                  <button
                    type="button"
                    onClick={() => void openHistory(it.item_code)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
                    title="سجل التغييرات"
                  >
                    <History className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {catalog.pages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-2 border-t border-slate-100 text-xs">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1 rounded-lg border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
            >
              السابق
            </button>
            <span className="ltr-code font-mono font-bold text-slate-700">
              {page} / {catalog.pages}
            </span>
            <button
              type="button"
              disabled={page >= catalog.pages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 rounded-lg border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
            >
              التالي
            </button>
          </div>
        )}
      </section>

      {/* Item History Modal */}
      {historyCode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xl max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-bold text-slate-900">
                سجل الصنف <span className="ltr-code font-mono text-brand">{historyCode}</span>
              </h3>
              <button type="button" onClick={() => setHistoryCode(null)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            {historyEntries.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">لا توجد تغييرات مسجلة بعد</div>
            ) : (
              <div className="space-y-2 text-xs">
                {historyEntries.map((h) => (
                  <div key={h.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="flex justify-between font-bold text-slate-800">
                      <span>{h.action}</span>
                      <span className="ltr-code font-mono text-[10px] text-slate-500">{h.created.slice(0, 16)}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 font-mono">
                      {h.old_value ? `${h.old_value} → ` : ''}{h.new_value}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">بواسطة: {h.changed_by}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
