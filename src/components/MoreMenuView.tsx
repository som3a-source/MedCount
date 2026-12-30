import type { LucideIcon } from 'lucide-react';
import { ChevronLeft, LayoutGrid } from 'lucide-react';

export interface MoreMenuItem {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  disabled?: boolean;
  accent?: string;
}

interface MoreMenuViewProps {
  items: MoreMenuItem[];
  onOpen: (id: string) => void;
}

export function MoreMenuView({ items, onOpen }: MoreMenuViewProps) {
  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex items-center gap-2.5">
        <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
          <LayoutGrid className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">المزيد من الأدوات والملفات</h1>
          <p className="text-xs text-slate-600">
            وصول سريع لجميع الصفحات والأدوات الإضافية بدون التمرير في القائمة الجانبية
          </p>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm font-bold text-slate-600">
          لا توجد أقسام إضافية متاحة لصلاحياتك الحالية
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={() => onOpen(item.id)}
                className="group bg-white border border-slate-200 hover:border-[#2E3A87]/45 hover:shadow-sm rounded-2xl p-4 flex items-center justify-between gap-3 text-right cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                      item.accent || 'bg-[#E8EBF7] text-[#2E3A87]'
                    }`}
                  >
                    <Icon className="w-6 h-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 truncate">{item.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{item.description}</div>
                  </div>
                </div>
                <ChevronLeft className="w-4 h-4 text-slate-400 group-hover:text-[#2E3A87] shrink-0 transition-transform group-hover:-translate-x-0.5" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
