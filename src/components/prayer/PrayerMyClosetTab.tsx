import React, { useMemo, useState } from 'react';
import { CheckCircle2, EyeOff, Lock, Plus, Trash2 } from 'lucide-react';
import {
  formatPastoralStatusLabel,
  formatVisibilityLabel,
  type PrayerItemAuthorView,
} from '../../shared/prayer';

interface PrayerMyClosetTabProps {
  items: PrayerItemAuthorView[];
  loading: boolean;
  onOpenNewPrayer: () => void;
  onEditItem: (item: PrayerItemAuthorView) => void;
  onToggleShareIdentity: (item: PrayerItemAuthorView) => Promise<void>;
  onMarkAnswered: (
    itemId: string,
    payload: {
      testimonyText?: string | null;
      shareTestimony: boolean;
      shareTestimonyIdentity: boolean;
    }
  ) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onPrayWithItem: (item: PrayerItemAuthorView) => void;
}

export const PrayerMyClosetTab: React.FC<PrayerMyClosetTabProps> = ({
  items,
  loading,
  onOpenNewPrayer,
  onEditItem,
  onToggleShareIdentity,
  onMarkAnswered,
  onDeleteItem,
  onPrayWithItem,
}) => {
  const [filter, setFilter] = useState<'active' | 'answered' | 'pastors'>('active');
  const [answerModalItem, setAnswerModalItem] = useState<PrayerItemAuthorView | null>(null);
  const [testimonyText, setTestimonyText] = useState('');
  const [shareTestimony, setShareTestimony] = useState(false);
  const [shareTestimonyIdentity, setShareTestimonyIdentity] = useState(false);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'answered') return items.filter((i) => i.status === 'answered');
    if (filter === 'pastors') return items.filter((i) => i.visibility === 'pastors_only');
    return items.filter((i) => i.status === 'active');
  }, [filter, items]);

  const handleConfirmAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!answerModalItem) return;
    setSubmittingAnswer(true);
    try {
      await onMarkAnswered(answerModalItem.id, {
        testimonyText: testimonyText.trim() || null,
        shareTestimony: shareTestimony && Boolean(testimonyText.trim()),
        shareTestimonyIdentity:
          shareTestimony && shareTestimonyIdentity && Boolean(testimonyText.trim()),
      });
      setAnswerModalItem(null);
      setTestimonyText('');
      setShareTestimony(false);
      setShareTestimonyIdentity(false);
    } finally {
      setSubmittingAnswer(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          <button
            type="button"
            onClick={() => setFilter('active')}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              filter === 'active'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Active ({items.filter((i) => i.status === 'active').length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('answered')}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              filter === 'answered'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Answered ({items.filter((i) => i.status === 'answered').length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('pastors')}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              filter === 'pastors'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Sent to Pastors ({items.filter((i) => i.visibility === 'pastors_only').length})
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenNewPrayer}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          New Prayer
        </button>
      </div>

      {loading && items.length === 0 ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading prayers">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-28 rounded-2xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] opacity-70"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#1D1D3D] rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-8 text-center space-y-3">
          <Lock className="w-7 h-7 text-[#6D5CF2] dark:text-[#9D90FF] mx-auto" />
          <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
            {filter === 'answered'
              ? 'No answered prayers logged yet'
              : filter === 'pastors'
              ? 'No requests sent to pastors'
              : 'Your private Prayer Closet is quiet and ready'}
          </h3>
          <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-sm mx-auto leading-relaxed">
            Private prayers stay visible strictly to you. Shared or pastoral requests hide your name by default unless you approve sharing it.
          </p>
          {filter === 'active' && (
            <button
              type="button"
              onClick={onOpenNewPrayer}
              className="min-h-[44px] px-5 rounded-xl bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer"
            >
              Write Your First Prayer
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#6D5CF2] dark:text-[#9D90FF]">
                    {item.visibility === 'private' ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : !item.shareIdentity ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : null}
                    {formatVisibilityLabel(item.visibility, item.shareIdentity)}
                  </span>
                  <span className="text-[#666A86] dark:text-[#A9ACC8]">
                    {item.category}
                    {item.visibility === 'pastors_only'
                      ? ` · ${formatPastoralStatusLabel(item.pastoralStatus)}`
                      : ''}
                  </span>
                </div>

                <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  {item.title}
                </h3>
                <p className="text-xs leading-relaxed text-[#666A86] dark:text-[#A9ACC8] whitespace-pre-line">
                  {item.body}
                </p>

                {item.status === 'answered' && item.testimonyText && (
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                      Answered Testimony
                      {item.isTestimonyShared
                        ? item.shareTestimonyIdentity
                          ? ' · Shared with your name'
                          : ' · Shared anonymously'
                        : ' · Kept private'}
                    </div>
                    <p className="text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                      {item.testimonyText}
                    </p>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {item.status === 'active' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setAnswerModalItem(item)}
                        className="min-h-[36px] inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Mark Answered
                      </button>
                      <button
                        type="button"
                        onClick={() => onPrayWithItem(item)}
                        className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] cursor-pointer"
                      >
                        Focus
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onEditItem(item)}
                    className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-[#F2F2FA] cursor-pointer"
                  >
                    Edit
                  </button>
                  {item.visibility !== 'private' && item.shareIdentity && (
                    <button
                      type="button"
                      onClick={() => void onToggleShareIdentity(item)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Hide My Name
                    </button>
                  )}
                </div>

                {confirmDeleteId === item.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeleteItem(item.id);
                        setConfirmDeleteId(null);
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-[32px] px-2 text-[11px] text-[#666A86] dark:text-[#A9ACC8] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(item.id)}
                    aria-label="Delete prayer"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#666A86] dark:text-[#A9ACC8] hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Mark Answered & Optional Testimony Modal */}
      {answerModalItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleConfirmAnswer}
            className="w-full sm:max-w-md bg-white dark:bg-[#1D1D3D] rounded-t-3xl sm:rounded-3xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-4"
          >
            <div className="w-10 h-1.5 bg-[#E9EBF5] dark:bg-[#2D2D55] rounded-full mx-auto sm:hidden" />
            <div>
              <h3 className="text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Praise Report — Mark Answered
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                {answerModalItem.title}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                How did God answer? (optional testimony)
              </label>
              <textarea
                rows={3}
                value={testimonyText}
                onChange={(e) => setTestimonyText(e.target.value)}
                placeholder="Share a brief note of thanksgiving to remember later..."
                className="w-full px-3 py-2.5 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>

            {testimonyText.trim().length > 0 && (
              <div className="space-y-2.5 rounded-2xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5">
                <label className="flex items-start gap-2.5 text-xs text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shareTestimony}
                    onChange={(e) => {
                      setShareTestimony(e.target.checked);
                      if (!e.target.checked) setShareTestimonyIdentity(false);
                    }}
                    className="mt-0.5 accent-[#6D5CF2]"
                  />
                  <span>Share this testimony on the Church Prayer Wall</span>
                </label>

                {shareTestimony && (
                  <label className="flex items-start gap-2.5 text-xs text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer pl-6">
                    <input
                      type="checkbox"
                      checked={shareTestimonyIdentity}
                      onChange={(e) => setShareTestimonyIdentity(e.target.checked)}
                      className="mt-0.5 accent-[#6D5CF2]"
                    />
                    <span>
                      Show my name on this testimony
                      <span className="block text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                        Leave unchecked to post as Anonymous Member.
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAnswerModalItem(null)}
                className="min-h-[44px] px-4 rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingAnswer}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submittingAnswer ? 'Saving...' : 'Save Praise Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
