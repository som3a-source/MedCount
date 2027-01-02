import type { LucideIcon } from 'lucide-react';
import { LayoutGrid } from 'lucide-react';

export interface MoreMenuItem {
  id: string;
  label: string;
  description?: string;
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
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="flex items-center gap-2.5">
        <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
          <LayoutGrid className="w-5 h-5" />
        </div>
        <h1 className="text-lg sm:text-xl font-bold text-slate-900">الأدوات والملفات</h1>
      </div>

      {items.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm font-bold text-slate-600">
          لا توجد أقسام متاحة
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={() => onOpen(item.id)}
                className="group bg-white border border-slate-200 hover:border-[#2E3A87]/45 hover:shadow-md rounded-2xl px-3 py-4 flex flex-col items-center justify-center gap-2.5 text-center cursor-pointer transition-all disabled:opacity-40 disabled:cursor-not-allowed min-h-[112px]"
              >
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${
                    item.accent || 'bg-[#E8EBF7] text-[#2E3A87]'
                  }`}
                >
                  <Icon className="w-6 h-6" />
                </div>
                <div className="text-xs sm:text-[13px] font-bold text-slate-900 leading-snug line-clamp-2">
                  {item.label}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
