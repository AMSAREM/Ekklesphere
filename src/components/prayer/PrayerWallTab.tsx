import React, { useState } from 'react';
import { Heart, Plus, Sparkles } from 'lucide-react';
import { PRAYER_CATEGORIES, type PrayerWallItem } from '../../shared/prayer';

interface PrayerWallTabProps {
  items: PrayerWallItem[];
  wallTab: 'prayers' | 'testimonies';
  selectedCategory: string;
  loading: boolean;
  onChangeTab: (tab: 'prayers' | 'testimonies') => void;
  onChangeCategory: (category: string) => void;
  onTogglePray: (itemId: string) => Promise<void>;
  onShareRequest: () => void;
}

export const PrayerWallTab: React.FC<PrayerWallTabProps> = ({
  items,
  wallTab,
  selectedCategory,
  loading,
  onChangeTab,
  onChangeCategory,
  onTogglePray,
  onShareRequest,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handlePrayClick = async (id: string) => {
    setBusyId(id);
    try {
      await onTogglePray(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          <button
            type="button"
            onClick={() => onChangeTab('prayers')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              wallTab === 'prayers'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Prayer Requests
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('testimonies')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              wallTab === 'testimonies'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Testimonies
          </button>
        </div>

        <button
          type="button"
          onClick={onShareRequest}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Share Request
        </button>
      </div>

      {/* Category strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {['all', ...PRAYER_CATEGORIES].map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => onChangeCategory(cat)}
            className={`min-h-[36px] px-3 rounded-xl text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0 ${
              selectedCategory === cat
                ? 'bg-[#EFEDFF] dark:bg-[#2A2A55] border-[#6D5CF2] text-[#6D5CF2] dark:text-[#F2F2FA] font-semibold'
                : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            {cat === 'all' ? 'All' : cat}
          </button>
        ))}
      </div>

      {loading && items.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5" aria-busy="true" aria-label="Loading prayer wall">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-32 rounded-2xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] opacity-70"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white dark:bg-[#1D1D3D] rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-8 text-center space-y-2">
          <Sparkles className="w-6 h-6 text-[#6D5CF2] dark:text-[#9D90FF] mx-auto" />
          <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
            {wallTab === 'testimonies'
              ? 'No shared testimonies yet'
              : 'No requests on the church wall right now'}
          </h3>
          <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-sm mx-auto">
            All shared requests stay anonymous by default — names are only displayed when a member explicitly approves it.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {items.map((item) => {
            const isTestimonyView = wallTab === 'testimonies';
            const authorLabel = isTestimonyView
              ? item.displayTestimonyAuthor
              : item.displayAuthor;
            return (
              <div
                key={item.id}
                className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {authorLabel}
                      {item.isMine ? ' (You)' : ''}
                    </span>
                    <span className="text-[#666A86] dark:text-[#A9ACC8]">
                      {item.category}
                      {item.isUrgent && !isTestimonyView ? ' · Urgent' : ''}
                    </span>
                  </div>

                  <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    {item.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-[#666A86] dark:text-[#A9ACC8] whitespace-pre-line">
                    {isTestimonyView && item.testimonyText ? item.testimonyText : item.body}
                  </p>
                </div>

                <div className="pt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                    {item.supportCount === 1
                      ? '1 member prayed'
                      : `${item.supportCount} members prayed`}
                  </span>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handlePrayClick(item.id)}
                    className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                      item.hasPrayed
                        ? 'bg-[#EFEDFF] dark:bg-[#2A2A55] border-[#6D5CF2] text-[#6D5CF2] dark:text-[#F2F2FA]'
                        : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]'
                    }`}
                  >
                    <Heart
                      className={`w-3.5 h-3.5 ${
                        item.hasPrayed ? 'fill-[#6D5CF2] text-[#6D5CF2] dark:fill-[#9D90FF] dark:text-[#9D90FF]' : ''
                      }`}
                    />
                    {item.hasPrayed ? 'Prayed' : 'I Prayed'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
