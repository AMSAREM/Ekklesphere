import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, EyeOff, Mail, Phone, RefreshCw } from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import {
  formatPastoralStatusLabel,
  getTodayIsoLocal,
  type PastoralPrayerRequestItem,
  type PastoralPrayerStatus,
  type PrayerDevotional,
} from '../../shared/prayer';

export const PastoralPrayerQueuePanel: React.FC = () => {
  const { currentUser, showToast } = useEkklesphere();
  const [subView, setSubView] = useState<'requests' | 'devotionals'>('requests');
  const [statusFilter, setStatusFilter] = useState<'all' | PastoralPrayerStatus>('all');
  const [requests, setRequests] = useState<PastoralPrayerRequestItem[]>([]);
  const [devotionals, setDevotionals] = useState<PrayerDevotional[]>([]);
  const [loading, setLoading] = useState(false);

  // Pastoral update modal
  const [selectedReq, setSelectedReq] = useState<PastoralPrayerRequestItem | null>(null);
  const [draftStatus, setDraftStatus] = useState<PastoralPrayerStatus>('praying');
  const [draftNote, setDraftNote] = useState('');
  const [savingUpdate, setSavingUpdate] = useState(false);

  // Devotional composer
  const [devDate, setDevDate] = useState<string>(() => getTodayIsoLocal());
  const [devTitle, setDevTitle] = useState('');
  const [devRef, setDevRef] = useState('');
  const [devText, setDevText] = useState('');
  const [devReflection, setDevReflection] = useState('');
  const [devPrompt, setDevPrompt] = useState('');
  const [savingDev, setSavingDev] = useState(false);

  const apiJson = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.token) headers.Authorization = `Bearer ${currentUser.token}`;
      const orgId = currentUser?.organization_id || currentUser?.tenant_id;
      if (orgId) headers['X-Organization-Id'] = orgId;
      const res = await fetch(url, {
        ...init,
        headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.message || payload?.error || `Request failed (${res.status})`);
      }
      return payload as T;
    },
    [currentUser?.organization_id, currentUser?.tenant_id, currentUser?.token]
  );

  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const loadData = useCallback(async () => {
    if (!currentUser?.token) return;
    setLoading(true);
    try {
      const [reqRes, devRes] = await Promise.all([
        apiJson<{ requests: PastoralPrayerRequestItem[] }>(
          `/api/prayer/pastoral/requests?status=${encodeURIComponent(statusFilter)}`
        ),
        apiJson<{ devotionals: PrayerDevotional[] }>('/api/prayer/pastoral/devotionals'),
      ]);
      setRequests(reqRes.requests || []);
      setDevotionals(devRes.devotionals || []);
    } catch (err) {
      showToastRef.current(err instanceof Error ? err.message : 'Unable to load prayer requests.');
    } finally {
      setLoading(false);
    }
  }, [apiJson, currentUser?.token, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSavePastoralUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReq) return;
    setSavingUpdate(true);
    try {
      await apiJson(`/api/prayer/pastoral/requests/${encodeURIComponent(selectedReq.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          pastoralStatus: draftStatus,
          pastoralNote: draftNote.trim() || null,
        }),
      });
      showToast('Prayer request updated.');
      setSelectedReq(null);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update prayer request.');
    } finally {
      setSavingUpdate(false);
    }
  };

  const handlePublishDevotional = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devTitle.trim() || !devRef.trim() || !devText.trim()) return;
    setSavingDev(true);
    try {
      await apiJson('/api/prayer/pastoral/devotionals', {
        method: 'POST',
        body: JSON.stringify({
          devotionalDate: devDate,
          title: devTitle.trim(),
          scriptureRef: devRef.trim(),
          scriptureText: devText.trim(),
          reflection: devReflection.trim(),
          prayerPrompt: devPrompt.trim(),
        }),
      });
      showToast(`Devotional scheduled for ${devDate}.`);
      setDevTitle('');
      setDevRef('');
      setDevText('');
      setDevReflection('');
      setDevPrompt('');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save devotional.');
    } finally {
      setSavingDev(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
          <button
            type="button"
            onClick={() => setSubView('requests')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'requests'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            Prayer Requests ({requests.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('devotionals')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
              subView === 'devotionals'
                ? 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] font-semibold'
                : 'text-[#666A86] dark:text-[#A9ACC8]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Daily Devotionals ({devotionals.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {subView === 'requests' ? (
        <div className="space-y-3">
          <div className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] px-4 py-2.5 text-xs text-[#666A86] dark:text-[#A9ACC8] flex items-center gap-2">
            <EyeOff className="w-4 h-4 text-[#6D5CF2] dark:text-[#9D90FF] shrink-0" />
            <span>
              Private journals never appear here. Member names and contact details are hidden unless the member explicitly opted in.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'new', 'praying', 'follow_up', 'answered'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#EFEDFF] dark:bg-[#2A2A55] border-[#6D5CF2] text-[#6D5CF2] dark:text-[#F2F2FA] font-semibold'
                    : 'bg-white dark:bg-[#1D1D3D] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                }`}
              >
                {st === 'all' ? 'All' : formatPastoralStatusLabel(st)}
              </button>
            ))}
          </div>

          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Member · Privacy</th>
                    <th className="px-3 py-2.5 font-medium">Prayer Request</th>
                    <th className="px-3 py-2.5 font-medium">Category</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                  {requests.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-10 text-center text-[#666A86] dark:text-[#A9ACC8]"
                      >
                        No prayer requests in this view yet.
                      </td>
                    </tr>
                  ) : (
                    requests.map((r) => (
                      <tr key={r.id} className="hover:bg-[#F8F9FD] dark:hover:bg-[#181838]">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {r.displayAuthor}
                          </div>
                          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                            {r.visibility === 'pastors_only' ? 'Pastors Only' : 'Church Wall'}
                            {r.shareIdentity ? ' · Name Shared' : ' · Anonymous'}
                          </div>
                          {r.shareIdentity && (r.contactEmail || r.contactPhone) && (
                            <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-[#6D5CF2] dark:text-[#9D90FF]">
                              {r.contactEmail && (
                                <a href={`mailto:${r.contactEmail}`} className="inline-flex items-center gap-1 hover:underline">
                                  <Mail className="w-3 h-3" />
                                  {r.contactEmail}
                                </a>
                              )}
                              {r.contactPhone && (
                                <a href={`tel:${r.contactPhone}`} className="inline-flex items-center gap-1 hover:underline">
                                  <Phone className="w-3 h-3" />
                                  {r.contactPhone}
                                </a>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 max-w-md">
                          <div className="font-medium text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {r.title}
                            {r.isUrgent && (
                              <span className="ml-2 text-[10px] font-bold text-rose-700 dark:text-rose-400">
                                URGENT
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] line-clamp-2 mt-0.5">
                            {r.body}
                          </div>
                          {r.pastoralNote && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">
                              Note: {r.pastoralNote}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-[#666A86] dark:text-[#A9ACC8]">
                          {r.category}
                        </td>
                        <td className="px-3 py-3 font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] whitespace-nowrap">
                          {formatPastoralStatusLabel(r.pastoralStatus)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedReq(r);
                              setDraftStatus(r.pastoralStatus);
                              setDraftNote(r.pastoralNote || '');
                            }}
                            className="text-xs font-semibold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            Update
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={handlePublishDevotional}
            className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-3"
          >
            <div>
              <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Schedule Church Daily Devotional
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Any date without a custom church devotional automatically displays a calm daily scripture prompt.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="date"
                value={devDate}
                onChange={(e) => setDevDate(e.target.value)}
                className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
              <input
                type="text"
                value={devTitle}
                onChange={(e) => setDevTitle(e.target.value)}
                placeholder="Devotional Title"
                className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
              <input
                type="text"
                value={devRef}
                onChange={(e) => setDevRef(e.target.value)}
                placeholder="Scripture Reference (e.g. Psalm 23:1–3)"
                className="px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                required
              />
            </div>
            <textarea
              rows={2}
              value={devText}
              onChange={(e) => setDevText(e.target.value)}
              placeholder="Key verse summary or reading..."
              className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              required
            />
            <textarea
              rows={2}
              value={devReflection}
              onChange={(e) => setDevReflection(e.target.value)}
              placeholder="Short pastoral reflection..."
              className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              required
            />
            <textarea
              rows={2}
              value={devPrompt}
              onChange={(e) => setDevPrompt(e.target.value)}
              placeholder="Guided prayer prompt for members..."
              className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              required
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingDev}
                className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingDev ? 'Publishing...' : 'Publish Devotional'}
              </button>
            </div>
          </form>

          {devotionals.length > 0 && (
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
              {devotionals.map((d) => (
                <div key={d.id} className="p-4 flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {d.devotionalDate} · {d.title}
                    </div>
                    <div className="text-[11px] text-[#6D5CF2] dark:text-[#9D90FF] mt-0.5">
                      {d.scriptureRef}
                    </div>
                  </div>
                  <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    {d.publishedByName || 'Pastor'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {selectedReq && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSavePastoralUpdate}
            className="w-full max-w-md bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-5 space-y-3"
          >
            <div>
              <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                Update Prayer Request · {selectedReq.displayAuthor}
              </h3>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                {selectedReq.title}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Pastoral Status
              </label>
              <select
                value={draftStatus}
                onChange={(e) => setDraftStatus(e.target.value as PastoralPrayerStatus)}
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                <option value="new">New</option>
                <option value="praying">Praying</option>
                <option value="follow_up">Follow-Up Needed</option>
                <option value="answered">Answered</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                Internal Pastoral Note (leadership only)
              </label>
              <textarea
                rows={3}
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="Prayed during morning leadership watch..."
                className="w-full px-3 py-2 rounded-lg text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedReq(null)}
                className="px-4 py-2 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingUpdate}
                className="px-4 py-2 rounded-lg bg-[#6D5CF2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingUpdate ? 'Saving...' : 'Save Update'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
