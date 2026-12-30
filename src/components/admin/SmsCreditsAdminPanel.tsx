import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Coins,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserPlus,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import {
  DEFAULT_RESELLER_MOMO_ACCOUNT_NAME,
  DEFAULT_RESELLER_MOMO_NETWORK,
  DEFAULT_RESELLER_MOMO_NUMBER,
  formatMoneyMinor,
  type SmsBundle,
  type SmsLedgerEntry,
  type SmsManualAllocation,
  type SmsMomoPoolOrder,
  type SmsOrder,
  type SmsPoolSummary,
  type SmsResellerPaymentSettings,
  type SmsResoldMessage,
} from '../../shared/smsCredits';
import { SmsCreditsWalletPanel } from '../sms/SmsCreditsWalletPanel';

interface AdminOverviewResponse {
  pool: SmsPoolSummary;
  bundles: SmsBundle[];
  orders: SmsOrder[];
  allocations: SmsManualAllocation[];
  unknownMessages: SmsResoldMessage[];
  recentMessages: SmsResoldMessage[];
  ledger: SmsLedgerEntry[];
}

interface OrgUserOption {
  id: string;
  name?: string;
  email?: string;
  role?: string;
}

interface ResellerBalanceResponse {
  arkesel: {
    configured: boolean;
    source: 'platform_saved' | 'platform_env' | 'none';
    ok: boolean;
    smsCredits: number | null;
    mainBalance: number | null;
    currency: string;
    fetchedAt: string | null;
    error: string | null;
  };
  pools: {
    totalPoolAvailable: number;
    totalPoolReserved: number;
    totalWalletPurchased: number;
    totalWalletManual: number;
    totalCommittedCredits: number;
    churchPoolsCount: number;
  };
  unallocatedCredits: number | null;
}

export interface SmsCreditsAdminPanelProps {
  organisations?: Array<{ id: string; name: string }>;
  defaultOrganizationId?: string;
  getAuthHeaders?: () =>
    | Record<string, string | undefined>
    | Promise<Record<string, string | undefined>>;
  onOpenGateways?: () => void;
}

function makeRequestKey(prefix: string): string {
  try {
    return `${prefix}_${crypto.randomUUID()}`;
  } catch {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export const SmsCreditsAdminPanel: React.FC<SmsCreditsAdminPanelProps> = ({
  organisations = [],
  defaultOrganizationId = '',
  getAuthHeaders,
  onOpenGateways,
}) => {
  const { currentUser, showToast } = useEkklesphere();
  const [selectedOrgId, setSelectedOrgId] = useState<string>(
    defaultOrganizationId ||
      organisations[0]?.id ||
      currentUser?.organization_id ||
      currentUser?.tenant_id ||
      ''
  );
  const [viewMode, setViewMode] = useState<'admin' | 'my_wallet'>('admin');
  const [tab, setTab] = useState<
    'pool' | 'allocations' | 'orders' | 'unknown' | 'bundles' | 'ledger'
  >('pool');
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [orgUsers, setOrgUsers] = useState<OrgUserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resellerBalance, setResellerBalance] = useState<ResellerBalanceResponse | null>(null);
  const [resellerLoading, setResellerLoading] = useState(true);
  const [resellerError, setResellerError] = useState<string | null>(null);

  // Pool top-up form
  const [topupCredits, setTopupCredits] = useState('1000');
  const [topupReason, setTopupReason] = useState('Arkesel bulk purchase');
  const [topupRef, setTopupRef] = useState('');
  const [topupBusy, setTopupBusy] = useState(false);

  // Settings form
  const [lowThreshold, setLowThreshold] = useState('500');
  const [dailyCap, setDailyCap] = useState('');
  const [defaultSender, setDefaultSender] = useState('');
  const [settingsBusy, setSettingsBusy] = useState(false);

  // Manual allocation form
  const [allocUserId, setAllocUserId] = useState('');
  const [allocCredits, setAllocCredits] = useState('100');
  const [allocReason, setAllocReason] = useState('Cash payment');
  const [allocBusy, setAllocBusy] = useState(false);

  // Bundle create/edit form
  const [editingBundleId, setEditingBundleId] = useState<string | null>(null);
  const [bundleCode, setBundleCode] = useState('');
  const [bundleName, setBundleName] = useState('');
  const [bundleDescription, setBundleDescription] = useState('');
  const [bundleCredits, setBundleCredits] = useState('1000');
  const [bundlePriceGhs, setBundlePriceGhs] = useState('85');
  const [bundleSortOrder, setBundleSortOrder] = useState('10');
  const [bundleIsActive, setBundleIsActive] = useState(true);
  const [bundleApplyToAll, setBundleApplyToAll] = useState(true);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [bundleActionId, setBundleActionId] = useState<string | null>(null);
  const [confirmDeleteBundleId, setConfirmDeleteBundleId] = useState<string | null>(null);

  // Per-row action state
  const [recheckRef, setRecheckRef] = useState<string | null>(null);
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolveNotes, setResolveNotes] = useState<Record<string, string>>({});

  // Mobile Money reseller payment settings & pending church pool orders
  const [momoOrders, setMomoOrders] = useState<SmsMomoPoolOrder[]>([]);
  const [momoActionRef, setMomoActionRef] = useState<string | null>(null);
  const [momoReviewNotes, setMomoReviewNotes] = useState<Record<string, string>>({});
  const [momoNumber, setMomoNumber] = useState(DEFAULT_RESELLER_MOMO_NUMBER);
  const [momoNetwork, setMomoNetwork] = useState(DEFAULT_RESELLER_MOMO_NETWORK);
  const [momoAccountName, setMomoAccountName] = useState(DEFAULT_RESELLER_MOMO_ACCOUNT_NAME);
  const [momoInstructions, setMomoInstructions] = useState('');
  const [momoSettingsBusy, setMomoSettingsBusy] = useState(false);

  useEffect(() => {
    if (!selectedOrgId && (defaultOrganizationId || organisations[0]?.id)) {
      setSelectedOrgId(defaultOrganizationId || organisations[0]?.id || '');
    }
  }, [defaultOrganizationId, organisations, selectedOrgId]);

  const token = currentUser?.token || '';
  const buildHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const resolved = getAuthHeaders ? await getAuthHeaders() : undefined;
    const cleaned: Record<string, string> = { 'Content-Type': 'application/json' };
    if (resolved) {
      for (const [k, v] of Object.entries(resolved)) {
        if (typeof v === 'string' && v.length > 0) cleaned[k] = v;
      }
      return cleaned;
    }
    if (token) cleaned.Authorization = `Bearer ${token}`;
    return cleaned;
  }, [getAuthHeaders, token]);

  const isCreator =
    currentUser?.role === 'creator' ||
    currentUser?.role === 'super_admin' ||
    Boolean(currentUser?.is_creator);

  const loadResellerBalance = useCallback(async () => {
    if (!isCreator) {
      setResellerLoading(false);
      return;
    }
    setResellerLoading(true);
    setResellerError(null);
    try {
      const headers = await buildHeaders();
      const resp = await fetch('/api/sms-credits/admin/reseller-balance', { headers });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(json?.message || 'Could not load Creator Arkesel reseller balance.');
      }
      setResellerBalance(json as ResellerBalanceResponse);
    } catch (err: any) {
      setResellerError(err?.message || 'Unable to reach reseller balance endpoint.');
    } finally {
      setResellerLoading(false);
    }
  }, [buildHeaders, isCreator]);

  const loadMomoOrders = useCallback(async () => {
    if (!isCreator) return;
    try {
      const headers = await buildHeaders();
      const resp = await fetch('/api/sms-credits/admin/momo-orders', { headers });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok) {
        if (Array.isArray(json?.orders)) {
          setMomoOrders(json.orders as SmsMomoPoolOrder[]);
        }
        if (json?.settings) {
          const s = json.settings as SmsResellerPaymentSettings;
          if (s.momoNumber) setMomoNumber(s.momoNumber);
          if (s.momoNetwork) setMomoNetwork(s.momoNetwork);
          if (s.momoAccountName) setMomoAccountName(s.momoAccountName);
          if (typeof s.instructions === 'string') setMomoInstructions(s.instructions);
        }
      }
    } catch {
      // Non-blocking secondary load
    }
  }, [buildHeaders, isCreator]);

  const loadAll = useCallback(async () => {
    if (!isCreator) {
      setLoading(false);
      setResellerLoading(false);
      return;
    }
    const balancePromise = loadResellerBalance();
    const momoPromise = loadMomoOrders();
    if (!selectedOrgId) {
      setLoading(false);
      await Promise.all([balancePromise, momoPromise]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const headers = await buildHeaders();
      const qs = `?organizationId=${encodeURIComponent(selectedOrgId)}`;
      const [overviewResp, usersResp] = await Promise.all([
        fetch(`/api/sms-credits/admin/overview${qs}`, { headers }),
        fetch(`/api/sms-credits/admin/users${qs}`, { headers }).catch(() => null),
      ]);
      const overviewJson = await overviewResp.json().catch(() => ({}));
      if (!overviewResp.ok) {
        throw new Error(overviewJson?.message || 'Could not load SMS pool overview.');
      }
      const typed = overviewJson as AdminOverviewResponse;
      setData(typed);
      setLowThreshold(String(typed.pool.lowPoolThreshold ?? 500));
      setDailyCap(typed.pool.dailyUserCap === null ? '' : String(typed.pool.dailyUserCap));
      setDefaultSender(typed.pool.defaultSenderId || '');

      if (usersResp && usersResp.ok) {
        const usersJson = await usersResp.json().catch(() => ({}));
        const list: OrgUserOption[] = Array.isArray(usersJson?.users) ? usersJson.users : [];
        setOrgUsers(list);
        setAllocUserId((prev) =>
          prev && list.some((u) => u.id === prev) ? prev : list[0]?.id || ''
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load SMS credits reseller console.');
    } finally {
      setLoading(false);
      await Promise.all([balancePromise, momoPromise]);
    }
  }, [buildHeaders, isCreator, loadMomoOrders, loadResellerBalance, selectedOrgId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleTopup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    const creditsNum = Number.parseInt(topupCredits, 10);
    if (!Number.isInteger(creditsNum) || creditsNum <= 0) {
      showToast('Enter a positive whole number of credits.');
      return;
    }
    setTopupBusy(true);
    try {
      const headers = await buildHeaders();
      const resp = await fetch('/api/sms-credits/admin/pool/topup', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organizationId: selectedOrgId,
          credits: creditsNum,
          reason: topupReason.trim(),
          ...(topupRef.trim() ? { reference: topupRef.trim() } : {}),
          requestKey: makeRequestKey('topup'),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Pool top-up failed.');
      showToast(`Added ${creditsNum.toLocaleString()} credits to this church's SMS pool.`);
      setTopupRef('');
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Pool top-up failed.');
    } finally {
      setTopupBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    setSettingsBusy(true);
    try {
      const thresh = Number.parseInt(lowThreshold, 10);
      const parsedCap = dailyCap.trim() === '' ? null : Number.parseInt(dailyCap, 10);
      const headers = await buildHeaders();
      const resp = await fetch('/api/sms-credits/admin/settings', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          organizationId: selectedOrgId,
          lowPoolThreshold: Number.isInteger(thresh) && thresh >= 0 ? thresh : 500,
          dailyUserCap: parsedCap,
          defaultSenderId: defaultSender.trim() ? defaultSender.trim().slice(0, 11) : null,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to save SMS pool settings.');
      showToast('SMS pool settings updated.');
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update settings.');
    } finally {
      setSettingsBusy(false);
    }
  };

  const handleAllocate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    const creditsNum = Number.parseInt(allocCredits, 10);
    if (!allocUserId.trim()) {
      showToast('Select or enter a target church user ID.');
      return;
    }
    if (!Number.isInteger(creditsNum) || creditsNum <= 0) {
      showToast('Enter a positive whole number of credits.');
      return;
    }
    setAllocBusy(true);
    try {
      const headers = await buildHeaders();
      const resp = await fetch('/api/sms-credits/admin/allocations', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organizationId: selectedOrgId,
          userId: allocUserId.trim(),
          credits: creditsNum,
          reason: allocReason.trim(),
          requestKey: makeRequestKey('alloc'),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Allocation failed.');
      showToast(`Allocated ${creditsNum.toLocaleString()} live SMS credits.`);
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Manual allocation failed.');
    } finally {
      setAllocBusy(false);
    }
  };

  const handleReverseAllocation = async (alloc: SmsManualAllocation) => {
    if (!selectedOrgId || alloc.remainingCredits <= 0 || reversingId) return;
    setReversingId(alloc.id);
    try {
      const headers = await buildHeaders();
      const resp = await fetch(
        `/api/sms-credits/admin/allocations/${encodeURIComponent(alloc.id)}/reverse`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            organizationId: selectedOrgId,
            credits: alloc.remainingCredits,
            reason: `Creator reversal of unused allocation (${alloc.id.slice(0, 8)})`,
            requestKey: makeRequestKey('rev'),
          }),
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Reversal failed.');
      showToast(`Returned ${alloc.remainingCredits.toLocaleString()} unused credits to the pool.`);
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Unable to reverse allocation.');
    } finally {
      setReversingId(null);
    }
  };

  const handleRecheckOrder = async (reference: string) => {
    if (!selectedOrgId || recheckRef) return;
    setRecheckRef(reference);
    try {
      const headers = await buildHeaders();
      const resp = await fetch(
        `/api/sms-credits/admin/orders/${encodeURIComponent(reference)}/recheck`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ organizationId: selectedOrgId }),
        }
      );
      const json = await resp.json().catch(() => ({}));
      showToast(json?.message || `Recheck completed: ${json?.status || resp.status}`);
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Order recheck failed.');
    } finally {
      setRecheckRef(null);
    }
  };

  const handleResolveUnknown = async (
    msg: SmsResoldMessage,
    outcome: 'delivered' | 'failed_refund'
  ) => {
    if (!selectedOrgId) return;
    const note = (resolveNotes[msg.id] || '').trim();
    if (note.length < 3) {
      showToast('Enter a brief resolution note before confirming.');
      return;
    }
    setResolvingId(msg.id);
    try {
      const headers = await buildHeaders();
      const resp = await fetch(
        `/api/sms-credits/admin/messages/${encodeURIComponent(msg.id)}/resolve`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ organizationId: selectedOrgId, outcome, note }),
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to resolve message.');
      showToast(
        outcome === 'delivered'
          ? 'Message marked delivered.'
          : `Message marked failed and ${msg.creditsCharged} credit(s) refunded once.`
      );
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Could not resolve unknown message.');
    } finally {
      setResolvingId(null);
    }
  };

  const handleSaveMomoSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!momoNumber.trim()) {
      showToast('Enter a Mobile Money number.');
      return;
    }
    setMomoSettingsBusy(true);
    try {
      const headers = await buildHeaders();
      const resp = await fetch('/api/sms-credits/admin/reseller-payment-info', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          momoNumber: momoNumber.trim(),
          momoNetwork: momoNetwork.trim() || DEFAULT_RESELLER_MOMO_NETWORK,
          momoAccountName: momoAccountName.trim() || DEFAULT_RESELLER_MOMO_ACCOUNT_NAME,
          instructions: momoInstructions.trim(),
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to save Mobile Money details.');
      showToast(`Saved MoMo payment number (${momoNumber.trim()}).`);
      await loadMomoOrders();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save Mobile Money details.');
    } finally {
      setMomoSettingsBusy(false);
    }
  };

  const handleApproveMomoOrder = async (order: SmsMomoPoolOrder) => {
    if (momoActionRef) return;
    setMomoActionRef(order.reference);
    try {
      const headers = await buildHeaders();
      const note = (momoReviewNotes[order.reference] || '').trim();
      const resp = await fetch(
        `/api/sms-credits/admin/momo-orders/${encodeURIComponent(order.reference)}/approve`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...(note ? { note } : {}) }),
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to approve MoMo order.');
      showToast(
        json.alreadyPaid
          ? 'Order was already approved and credited.'
          : `Approved! Added ${order.credits.toLocaleString()} credits to ${order.organizationName || 'church'} pool.`
      );
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Unable to approve MoMo order.');
    } finally {
      setMomoActionRef(null);
    }
  };

  const handleRejectMomoOrder = async (order: SmsMomoPoolOrder) => {
    if (momoActionRef) return;
    setMomoActionRef(order.reference);
    try {
      const headers = await buildHeaders();
      const note = (momoReviewNotes[order.reference] || '').trim() || 'Payment not received';
      const resp = await fetch(
        `/api/sms-credits/admin/momo-orders/${encodeURIComponent(order.reference)}/reject`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ note }),
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to reject MoMo order.');
      showToast(`Rejected MoMo order ${order.momoReference}. No credits were added.`);
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Unable to reject MoMo order.');
    } finally {
      setMomoActionRef(null);
    }
  };

  const pendingMomoCount = momoOrders.filter((o) => o.status === 'pending').length;

  const resetBundleForm = () => {
    setEditingBundleId(null);
    setBundleCode('');
    setBundleName('');
    setBundleDescription('');
    setBundleCredits('1000');
    setBundlePriceGhs('85');
    setBundleSortOrder(String((data?.bundles.length ?? 0) + 1));
    setBundleIsActive(true);
  };

  const handleEditBundle = (b: SmsBundle) => {
    setEditingBundleId(b.id);
    setBundleCode(b.code);
    setBundleName(b.name);
    setBundleDescription(b.description || '');
    setBundleCredits(String(b.credits));
    setBundlePriceGhs((b.priceMinor / 100).toFixed(2));
    setBundleSortOrder(String(b.sortOrder ?? 10));
    setBundleIsActive(b.isActive);
    setConfirmDeleteBundleId(null);
  };

  const handleSaveBundle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrgId) return;
    const creditsNum = Number.parseInt(bundleCredits, 10);
    const parsedPrice = Number.parseFloat(bundlePriceGhs);
    const priceMinor = Number.isFinite(parsedPrice) ? Math.round(parsedPrice * 100) : 0;
    const parsedSort = Number.parseInt(bundleSortOrder, 10);
    const sortOrder = Number.isInteger(parsedSort) && parsedSort >= 0 ? parsedSort : 10;

    if (
      (!editingBundleId && !bundleCode.trim()) ||
      !bundleName.trim() ||
      !Number.isInteger(creditsNum) ||
      creditsNum <= 0 ||
      !Number.isInteger(priceMinor) ||
      priceMinor <= 0
    ) {
      showToast('Provide a valid package code, name, positive credits, and GHS price.');
      return;
    }
    setBundleBusy(true);
    try {
      const headers = await buildHeaders();
      const resp = editingBundleId
        ? await fetch(`/api/sms-credits/admin/bundles/${encodeURIComponent(editingBundleId)}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              organizationId: selectedOrgId,
              applyToAll: bundleApplyToAll,
              name: bundleName.trim(),
              description: bundleDescription.trim() || null,
              credits: creditsNum,
              priceMinor,
              currency: 'GHS',
              isActive: bundleIsActive,
              sortOrder,
            }),
          })
        : await fetch('/api/sms-credits/admin/bundles', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              organizationId: selectedOrgId,
              applyToAll: bundleApplyToAll,
              code: bundleCode.trim(),
              name: bundleName.trim(),
              description: bundleDescription.trim() || null,
              credits: creditsNum,
              priceMinor,
              currency: 'GHS',
              isActive: bundleIsActive,
              sortOrder,
            }),
          });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to save SMS package.');
      const synced = Number(json?.syncedCount || 1);
      showToast(
        `${editingBundleId ? 'Updated' : 'Created'} "${bundleName.trim()}"${
          synced > 1 ? ` across ${synced} churches` : ''
        }.`
      );
      resetBundleForm();
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save SMS package.');
    } finally {
      setBundleBusy(false);
    }
  };

  const handleToggleBundleActive = async (b: SmsBundle) => {
    if (!selectedOrgId || bundleActionId) return;
    setBundleActionId(b.id);
    try {
      const headers = await buildHeaders();
      const resp = await fetch(`/api/sms-credits/admin/bundles/${encodeURIComponent(b.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          organizationId: selectedOrgId,
          applyToAll: bundleApplyToAll,
          isActive: !b.isActive,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to update package visibility.');
      showToast(
        `"${b.name}" is now ${!b.isActive ? 'active and visible to churches' : 'hidden from churches'}.`
      );
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Unable to update package status.');
    } finally {
      setBundleActionId(null);
    }
  };

  const handleDeleteBundle = async (b: SmsBundle) => {
    if (!selectedOrgId || bundleActionId) return;
    setBundleActionId(b.id);
    try {
      const headers = await buildHeaders();
      const qs = `?organizationId=${encodeURIComponent(selectedOrgId)}${
        bundleApplyToAll ? '&applyToAll=true' : ''
      }`;
      const resp = await fetch(
        `/api/sms-credits/admin/bundles/${encodeURIComponent(b.id)}${qs}`,
        {
          method: 'DELETE',
          headers,
        }
      );
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.message || 'Failed to delete SMS package.');
      showToast(`Deleted package "${b.name}".`);
      if (editingBundleId === b.id) resetBundleForm();
      setConfirmDeleteBundleId(null);
      await loadAll();
    } catch (err: any) {
      showToast(err?.message || 'Unable to delete SMS package.');
    } finally {
      setBundleActionId(null);
    }
  };

  const draftCreditsNum = Number.parseInt(bundleCredits, 10);
  const draftPriceNum = Number.parseFloat(bundlePriceGhs);
  const draftUnitCost =
    Number.isFinite(draftCreditsNum) && draftCreditsNum > 0 && Number.isFinite(draftPriceNum) && draftPriceNum > 0
      ? draftPriceNum / draftCreditsNum
      : null;

  if (!isCreator) {
    return (
      <div className="space-y-4">
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>
            SMS pool and bundle pricing are managed exclusively by the Platform Creator. Showing your church&apos;s shared SMS pool below.
          </span>
        </div>
        <SmsCreditsWalletPanel />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
            SMS Bundle Reselling &amp; Pool Console
          </h2>
          <p className="text-xs text-[#666A86] dark:text-[#A9ACC8]">
            Creator-only reseller controls: supply shared SMS credit pools to churches for administrative roles — credits are not assigned to individual users.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {organisations.length > 0 && (
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold">
              <Building2 className="w-3.5 h-3.5 text-[#6D5CF2]" />
              <select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="bg-transparent focus:outline-none text-[#1D1B3A] dark:text-[#F2F2FA]"
              >
                {organisations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={() => setViewMode('admin')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
              viewMode === 'admin'
                ? 'bg-[#6D5CF2] text-white border-[#6D5CF2]'
                : 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] border-[#E9EBF5] dark:border-[#2D2D55]'
            }`}
          >
            Reseller Pool
          </button>
          <button
            type="button"
            onClick={() => setViewMode('my_wallet')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
              viewMode === 'my_wallet'
                ? 'bg-[#6D5CF2] text-white border-[#6D5CF2]'
                : 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] border-[#E9EBF5] dark:border-[#2D2D55]'
            }`}
          >
            My Wallet &amp; Send
          </button>
          {viewMode === 'admin' && (
            <button
              type="button"
              onClick={loadAll}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
        </div>
      </div>

      {viewMode === 'my_wallet' ? (
        <SmsCreditsWalletPanel />
      ) : (
        <>
          {/* Creator Live Arkesel Reseller Balance Overview */}
          <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] flex items-center justify-center text-[#6D5CF2] dark:text-[#9D90FF]">
                  <Wallet className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Creator Arkesel Reseller Balance
                  </h3>
                  <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    Live SMS credits from your platform Arkesel account compared against credits already committed to churches.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {resellerBalance?.arkesel.source === 'platform_saved' && (
                  <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Platform Gateway Key
                  </span>
                )}
                {resellerBalance?.arkesel.source === 'platform_env' && (
                  <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                    Environment Key
                  </span>
                )}
                {onOpenGateways && !resellerBalance?.arkesel.configured && !resellerLoading && (
                  <button
                    type="button"
                    onClick={onOpenGateways}
                    className="px-3 py-1.5 rounded-xl bg-[#6D5CF2] text-white text-xs font-bold cursor-pointer"
                  >
                    Configure Arkesel Key
                  </button>
                )}
                <button
                  type="button"
                  onClick={loadResellerBalance}
                  disabled={resellerLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${resellerLoading ? 'animate-spin' : ''}`} />
                  Sync Live Balance
                </button>
              </div>
            </div>

            {resellerError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-xs text-rose-700 dark:text-rose-300">
                {resellerError}
              </div>
            )}

            {!resellerLoading && resellerBalance && !resellerBalance.arkesel.configured && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  No platform Arkesel API key is configured yet. Save your reseller Arkesel API key under <strong>SMS &amp; Email Gateways</strong> to display your live SMS credit balance here.
                </span>
              </div>
            )}

            {!resellerLoading && resellerBalance?.arkesel.configured && !resellerBalance.arkesel.ok && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Live Arkesel balance check failed: {resellerBalance.arkesel.error || 'Unable to reach Arkesel API.'}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                  Live Arkesel SMS Balance
                </div>
                <div className="text-2xl font-extrabold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-0.5">
                  {resellerLoading && !resellerBalance
                    ? '—'
                    : resellerBalance?.arkesel.ok && resellerBalance.arkesel.smsCredits !== null
                    ? resellerBalance.arkesel.smsCredits.toLocaleString()
                    : 'Not synced'}
                </div>
                <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5 tabular-nums">
                  {resellerBalance?.arkesel.mainBalance !== null && resellerBalance?.arkesel.mainBalance !== undefined
                    ? `Wallet: ${resellerBalance.arkesel.currency} ${resellerBalance.arkesel.mainBalance.toFixed(2)}`
                    : resellerBalance?.arkesel.fetchedAt
                    ? `Checked ${new Date(resellerBalance.arkesel.fetchedAt).toLocaleTimeString()}`
                    : 'Waiting for platform Arkesel key'}
                </div>
              </div>

              <div className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                  Committed to Churches
                </div>
                <div className="text-2xl font-extrabold text-[#6D5CF2] dark:text-[#9D90FF] tabular-nums mt-0.5">
                  {resellerLoading && !resellerBalance
                    ? '—'
                    : (resellerBalance?.pools.totalCommittedCredits ?? 0).toLocaleString()}
                </div>
                <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5 tabular-nums">
                  {(resellerBalance?.pools.totalPoolAvailable ?? 0).toLocaleString()} in pools •{' '}
                  {(resellerBalance?.pools.totalPoolReserved ?? 0).toLocaleString()} reserved
                  {(
                    (resellerBalance?.pools.totalWalletPurchased ?? 0) +
                    (resellerBalance?.pools.totalWalletManual ?? 0)
                  ) > 0
                    ? ` • ${(
                        (resellerBalance?.pools.totalWalletPurchased ?? 0) +
                        (resellerBalance?.pools.totalWalletManual ?? 0)
                      ).toLocaleString()} legacy`
                    : ''}
                </div>
              </div>

              <div className="rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                  Available to Resell
                </div>
                <div
                  className={`text-2xl font-extrabold tabular-nums mt-0.5 ${
                    resellerBalance?.unallocatedCredits === null || resellerBalance?.unallocatedCredits === undefined
                      ? 'text-[#1D1B3A] dark:text-[#F2F2FA]'
                      : resellerBalance.unallocatedCredits < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {resellerLoading && !resellerBalance
                    ? '—'
                    : resellerBalance?.unallocatedCredits !== null && resellerBalance?.unallocatedCredits !== undefined
                    ? resellerBalance.unallocatedCredits.toLocaleString()
                    : '—'}
                </div>
                <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                  {resellerBalance?.unallocatedCredits !== null &&
                  resellerBalance?.unallocatedCredits !== undefined &&
                  resellerBalance.unallocatedCredits < 0
                    ? 'Over-committed — buy more credits from Arkesel.'
                    : `Across ${resellerBalance?.pools.churchPoolsCount ?? 0} church pool(s)`}
                </div>
              </div>
            </div>
          </div>

          {/* Pending Mobile Money Pool Orders Alert Banner */}
          {pendingMomoCount > 0 && (
            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-4.5 h-4.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  <strong>{pendingMomoCount} Pending MoMo Pool Order{pendingMomoCount === 1 ? '' : 's'}:</strong>{' '}
                  Review church Mobile Money payments sent to <span className="font-mono font-bold">{momoNumber}</span> and approve to credit their SMS pools.
                </span>
              </div>
              {selectedOrgId && tab !== 'orders' && (
                <button
                  type="button"
                  onClick={() => setTab('orders')}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  Review MoMo Orders
                </button>
              )}
            </div>
          )}

          {!selectedOrgId ? (
            <div className="space-y-4">
              {momoOrders.length > 0 && (
                <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 space-y-3">
                  <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA] flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#6D5CF2] dark:text-[#9D90FF]" />
                    Mobile Money Pool Orders ({momoOrders.length})
                  </h3>
                  <div className="space-y-2.5">
                    {momoOrders.map((o) => (
                      <div
                        key={o.id}
                        className="rounded-xl border border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F6F7FC] dark:bg-[#14142E] p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {o.organizationName || o.organizationId} • {o.bundleName} ({o.credits.toLocaleString()} credits)
                          </div>
                          <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                            {formatMoneyMinor(o.amountMinor, o.currency)} • Ref: <span className="font-mono font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">{o.momoReference}</span>
                            {o.momoSenderPhone ? ` • From: ${o.momoSenderPhone}` : ''}
                          </div>
                        </div>
                        {o.status === 'pending' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={momoActionRef === o.reference}
                              onClick={() => handleApproveMomoOrder(o)}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {momoActionRef === o.reference ? 'Working...' : 'Approve & Credit Pool'}
                            </button>
                            <button
                              type="button"
                              disabled={momoActionRef === o.reference}
                              onClick={() => handleRejectMomoOrder(o)}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`font-bold ${
                              o.status === 'paid'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {o.status === 'paid' ? 'Approved & Credited' : 'Rejected'}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-8 text-center text-xs text-[#666A86] dark:text-[#A9ACC8]">
                Select a church organisation to manage its shared SMS credit pool, bundles, orders, and ledger.
              </div>
            </div>
          ) : (
            <>
              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              {data?.pool.isLowPool && (
                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2.5">
                  <AlertTriangle className="w-4.5 h-4.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    <strong>Low Pool Alert:</strong> Selected church&apos;s available pool balance ({data.pool.availableCredits.toLocaleString()}) is at or below the threshold ({data.pool.lowPoolThreshold.toLocaleString()}). Top up this church&apos;s pool from your Arkesel reseller balance.
                  </span>
                </div>
              )}

              {/* Selected Church KPI Summary */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                  Selected Church Pool
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                      Available Pool
                    </div>
                    <div className="text-2xl font-extrabold text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums mt-0.5">
                      {loading && !data ? '—' : (data?.pool.availableCredits ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                      Reserved (Pending Orders)
                    </div>
                    <div className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                      {loading && !data ? '—' : (data?.pool.reservedCredits ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                      Unknown Deliveries
                    </div>
                    <div className="text-2xl font-extrabold text-rose-600 dark:text-rose-400 tabular-nums mt-0.5">
                      {loading && !data ? '—' : (data?.unknownMessages.length ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#666A86] dark:text-[#A9ACC8]">
                      Total Orders
                    </div>
                    <div className="text-2xl font-extrabold text-[#6D5CF2] dark:text-[#9D90FF] tabular-nums mt-0.5">
                      {loading && !data ? '—' : (data?.orders.length ?? 0).toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>

          {/* Sub-tabs */}
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'pool' as const, label: 'Pool Top-Up & Limits', icon: Coins },
              { id: 'orders' as const, label: `Orders (${(data?.orders.length ?? 0) + momoOrders.length}${pendingMomoCount > 0 ? ` • ${pendingMomoCount} pending` : ''})`, icon: CheckCircle2 },
              { id: 'unknown' as const, label: `Unknown Queue (${data?.unknownMessages.length ?? 0})`, icon: HelpCircle },
              { id: 'bundles' as const, label: 'Bundles & Pricing', icon: Settings2 },
              { id: 'ledger' as const, label: 'Ledger', icon: ShieldAlert },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                    tab === item.id
                      ? 'bg-[#1D1B3A] dark:bg-[#6D5CF2] text-white border-transparent'
                      : 'bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] border-[#E9EBF5] dark:border-[#2D2D55]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Pool Top-Up & Settings */}
          {tab === 'pool' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form
                onSubmit={handleTopup}
                className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 space-y-3"
              >
                <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Add Purchased Arkesel Credits to Pool
                </h3>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Credits (whole number)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={topupCredits}
                    onChange={(e) => setTopupCredits(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Reason / Note
                  </label>
                  <input
                    type="text"
                    value={topupReason}
                    onChange={(e) => setTopupReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Arkesel Invoice / Reference (optional)
                  </label>
                  <input
                    type="text"
                    value={topupRef}
                    onChange={(e) => setTopupRef(e.target.value)}
                    placeholder="INV-2026-001"
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={topupBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {topupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Top Up Church Pool
                </button>
              </form>

              <form
                onSubmit={handleSaveSettings}
                className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 space-y-3"
              >
                <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  Safeguards &amp; Sender Settings
                </h3>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Low-Pool Alert Threshold
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={lowThreshold}
                    onChange={(e) => setLowThreshold(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Daily Per-User Cap (blank = no cap)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={dailyCap}
                    onChange={(e) => setDailyCap(e.target.value)}
                    placeholder="No daily limit"
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Default Approved Arkesel Sender ID (max 11 chars)
                  </label>
                  <input
                    type="text"
                    maxLength={11}
                    value={defaultSender}
                    onChange={(e) => setDefaultSender(e.target.value)}
                    placeholder="EKKLESPHERE"
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={settingsBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D1B3A] dark:bg-[#6D5CF2] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {settingsBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Settings
                </button>
              </form>

              {/* Reseller Mobile Money Payment Details (shown to all churches on Buy Bundles) */}
              <form
                onSubmit={handleSaveMomoSettings}
                className="lg:col-span-2 bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#6D5CF2] dark:text-[#9D90FF]" />
                  <div>
                    <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Reseller Mobile Money Details (Church Pool Payments)
                    </h3>
                    <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                      Churches see these details under <strong>SMS Credits → Buy Bundles</strong> when purchasing SMS pools directly from you.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Mobile Money Number
                    </label>
                    <input
                      type="tel"
                      value={momoNumber}
                      onChange={(e) => setMomoNumber(e.target.value)}
                      placeholder="0551187045"
                      className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Network
                    </label>
                    <input
                      type="text"
                      value={momoNetwork}
                      onChange={(e) => setMomoNetwork(e.target.value)}
                      placeholder="MTN MoMo"
                      className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Account Name
                    </label>
                    <input
                      type="text"
                      value={momoAccountName}
                      onChange={(e) => setMomoAccountName(e.target.value)}
                      placeholder="Ekklesphere SMS Credits"
                      className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Payment Instructions (Optional)
                  </label>
                  <input
                    type="text"
                    value={momoInstructions}
                    onChange={(e) => setMomoInstructions(e.target.value)}
                    placeholder="Send exact bundle amount and submit your MoMo transaction ID."
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={momoSettingsBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {momoSettingsBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save MoMo Details
                </button>
              </form>
            </div>
          )}

          {/* Manual Allocations */}
          {tab === 'allocations' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAllocate}
                className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Church Admin / User
                  </label>
                  {orgUsers.length > 0 ? (
                    <select
                      value={allocUserId}
                      onChange={(e) => setAllocUserId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      required
                    >
                      <option value="">Choose account...</option>
                      {orgUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name || u.email || u.id} ({u.role || 'admin'})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={allocUserId}
                      onChange={(e) => setAllocUserId(e.target.value)}
                      placeholder="User / Admin ID"
                      className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      required
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Credits
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={allocCredits}
                    onChange={(e) => setAllocCredits(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Reason
                  </label>
                  <input
                    type="text"
                    value={allocReason}
                    onChange={(e) => setAllocReason(e.target.value)}
                    placeholder="Cash payment / Bonus"
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={allocBusy}
                  className="py-2 px-4 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {allocBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                  Allocate Credits
                </button>
              </form>

              <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">User</th>
                        <th className="px-4 py-2.5 font-semibold">Allocated</th>
                        <th className="px-4 py-2.5 font-semibold">Unused</th>
                        <th className="px-4 py-2.5 font-semibold">Reversed</th>
                        <th className="px-4 py-2.5 font-semibold">Reason</th>
                        <th className="px-4 py-2.5 font-semibold">Creator</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                      {(data?.allocations || []).length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-[#666A86] dark:text-[#A9ACC8]">
                            No manual allocations recorded yet for this church.
                          </td>
                        </tr>
                      ) : (
                        (data?.allocations || []).map((a) => (
                          <tr key={a.id} className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                            <td className="px-4 py-2.5 font-mono text-[11px]">{a.userId}</td>
                            <td className="px-4 py-2.5 tabular-nums">{a.credits.toLocaleString()}</td>
                            <td className="px-4 py-2.5 tabular-nums font-bold text-[#6D5CF2] dark:text-[#9D90FF]">
                              {a.remainingCredits.toLocaleString()}
                            </td>
                            <td className="px-4 py-2.5 tabular-nums">{a.reversedCredits.toLocaleString()}</td>
                            <td className="px-4 py-2.5">{a.reason}</td>
                            <td className="px-4 py-2.5 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                              {a.adminEmail || a.adminId}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {a.remainingCredits > 0 ? (
                                <button
                                  type="button"
                                  disabled={reversingId === a.id}
                                  onClick={() => handleReverseAllocation(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900/50 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  {reversingId === a.id ? 'Reversing...' : 'Reverse Unused'}
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">None left</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Orders */}
          {tab === 'orders' && (
            <div className="space-y-4">
              {/* Pending & Historical Mobile Money Pool Orders (All Churches) */}
              <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#6D5CF2] dark:text-[#9D90FF]" />
                    <h4 className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Mobile Money Pool Orders ({momoOrders.length})
                    </h4>
                    {pendingMomoCount > 0 && (
                      <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                        • {pendingMomoCount} awaiting approval
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] font-mono">
                    Receiving MoMo: {momoNumber}
                  </span>
                </div>
                {momoOrders.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#666A86] dark:text-[#A9ACC8]">
                    No church Mobile Money SMS bundle orders submitted yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                    {momoOrders.map((o) => (
                      <div key={o.id} className="p-4 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                              {o.organizationName || o.organizationId}
                              <span className="ml-2 font-normal text-[#666A86] dark:text-[#A9ACC8]">
                                {o.requestedByName || o.requestedByEmail || o.requestedByUserId}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] tabular-nums mt-0.5">
                              {o.bundleName} • <strong>{o.credits.toLocaleString()} credits</strong> •{' '}
                              <strong>{formatMoneyMinor(o.amountMinor, o.currency)}</strong> • MoMo Ref:{' '}
                              <span className="font-mono font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                                {o.momoReference}
                              </span>
                              {o.momoSenderPhone ? ` • Sender: ${o.momoSenderPhone}` : ''}
                            </div>
                            {o.note && (
                              <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5">
                                Note: {o.note}
                              </div>
                            )}
                          </div>
                          <div className="text-right">
                            <span
                              className={`font-bold ${
                                o.status === 'paid'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : o.status === 'failed'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {o.status === 'paid'
                                ? 'Approved & Credited'
                                : o.status === 'failed'
                                ? 'Rejected'
                                : 'Pending Verification'}
                            </span>
                            <div className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                              {new Date(o.createdAt).toLocaleString()}
                            </div>
                          </div>
                        </div>

                        {o.status === 'pending' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={momoReviewNotes[o.reference] || ''}
                              onChange={(e) =>
                                setMomoReviewNotes((prev) => ({
                                  ...prev,
                                  [o.reference]: e.target.value,
                                }))
                              }
                              placeholder="Optional verification note..."
                              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                            />
                            <button
                              type="button"
                              disabled={momoActionRef === o.reference}
                              onClick={() => handleApproveMomoOrder(o)}
                              className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {momoActionRef === o.reference ? 'Working...' : 'Approve & Credit Pool'}
                            </button>
                            <button
                              type="button"
                              disabled={momoActionRef === o.reference}
                              onClick={() => handleRejectMomoOrder(o)}
                              className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </div>
                        ) : (
                          o.reviewNote && (
                            <div className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                              Review note: {o.reviewNote}
                            </div>
                          )
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Paystack Bundle Orders */}
              <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <h4 className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Paystack Bundle Orders ({data?.orders.length ?? 0})
                  </h4>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Reference</th>
                        <th className="px-4 py-2.5 font-semibold">User</th>
                        <th className="px-4 py-2.5 font-semibold">Bundle</th>
                        <th className="px-4 py-2.5 font-semibold">Amount</th>
                        <th className="px-4 py-2.5 font-semibold">Status</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                      {(data?.orders || []).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-[#666A86] dark:text-[#A9ACC8]">
                            No Paystack bundle orders yet for this church.
                          </td>
                        </tr>
                      ) : (
                        (data?.orders || []).map((o) => (
                          <tr key={o.id} className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                            <td className="px-4 py-2.5 font-mono text-[11px]">{o.reference}</td>
                            <td className="px-4 py-2.5 font-mono text-[11px]">{o.userId}</td>
                            <td className="px-4 py-2.5 tabular-nums">
                              {o.bundleCode} ({o.credits.toLocaleString()})
                            </td>
                            <td className="px-4 py-2.5 tabular-nums">
                              {formatMoneyMinor(o.amountMinor, o.currency)}
                            </td>
                            <td className="px-4 py-2.5 font-bold capitalize">{o.status}</td>
                            <td className="px-4 py-2.5 text-right">
                              {(o.status === 'reserved' || o.status === 'pending') && (
                                <button
                                  type="button"
                                  disabled={recheckRef === o.reference}
                                  onClick={() => handleRecheckOrder(o.reference)}
                                  className="px-2.5 py-1 rounded-lg bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {recheckRef === o.reference ? 'Checking...' : 'Recheck Payment'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Unknown Messages Queue */}
          {tab === 'unknown' && (
            <div className="space-y-3">
              {(data?.unknownMessages || []).length === 0 ? (
                <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-8 text-center text-xs text-[#666A86] dark:text-[#A9ACC8]">
                  No unknown Arkesel delivery outcomes awaiting review.
                </div>
              ) : (
                (data?.unknownMessages || []).map((msg) => (
                  <div
                    key={msg.id}
                    className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-amber-300 dark:border-amber-800 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap justify-between gap-2 text-xs">
                      <div>
                        <span className="font-mono font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {msg.recipient}
                        </span>
                        <span className="ml-2 text-[#666A86] dark:text-[#A9ACC8]">
                          {msg.encoding} • {msg.creditsCharged} credit(s) held • User: {msg.userId}
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        {msg.errorCode || 'UNKNOWN_STATUS'}
                      </span>
                    </div>
                    <p className="text-xs text-[#1D1B3A] dark:text-[#F2F2FA] bg-[#F6F7FC] dark:bg-[#14142E] rounded-xl p-2.5">
                      {msg.message}
                    </p>
                    {msg.errorMessage && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300">{msg.errorMessage}</p>
                    )}
                    <div className="flex flex-wrap gap-2 items-center">
                      <input
                        type="text"
                        value={resolveNotes[msg.id] || ''}
                        onChange={(e) =>
                          setResolveNotes((prev) => ({ ...prev, [msg.id]: e.target.value }))
                        }
                        placeholder="Resolution note after checking Arkesel dashboard..."
                        className="flex-1 min-w-[220px] px-3 py-1.5 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      />
                      <button
                        type="button"
                        disabled={resolvingId === msg.id}
                        onClick={() => handleResolveUnknown(msg, 'delivered')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Mark Delivered
                      </button>
                      <button
                        type="button"
                        disabled={resolvingId === msg.id}
                        onClick={() => handleResolveUnknown(msg, 'failed_refund')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Mark Failed &amp; Refund
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Bundles */}
          {tab === 'bundles' && (
            <div className="space-y-4">
              <form
                onSubmit={handleSaveBundle}
                className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                  <div>
                    <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      {editingBundleId ? `Edit Package: ${bundleName || bundleCode}` : 'Create New SMS Package'}
                    </h3>
                    <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                      Update package credits, GHS pricing, descriptions, and visibility. Changes apply to new orders immediately.
                    </p>
                  </div>
                  {editingBundleId && (
                    <button
                      type="button"
                      onClick={resetBundleForm}
                      className="px-3 py-1.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-xs font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Package Code
                    </label>
                    <input
                      type="text"
                      value={bundleCode}
                      onChange={(e) => setBundleCode(e.target.value)}
                      placeholder="e.g. mega_1000"
                      disabled={Boolean(editingBundleId)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs font-mono bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] disabled:opacity-60"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Package Name
                    </label>
                    <input
                      type="text"
                      value={bundleName}
                      onChange={(e) => setBundleName(e.target.value)}
                      placeholder="e.g. Mega 1,000"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      SMS Credits
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={bundleCredits}
                      onChange={(e) => setBundleCredits(e.target.value)}
                      placeholder="1000"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs tabular-nums bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Price (GHS)
                    </label>
                    <input
                      type="number"
                      min={0.01}
                      step={0.01}
                      value={bundlePriceGhs}
                      onChange={(e) => setBundlePriceGhs(e.target.value)}
                      placeholder="85.00"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs tabular-nums bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Display Order
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={bundleSortOrder}
                      onChange={(e) => setBundleSortOrder(e.target.value)}
                      placeholder="1"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs tabular-nums bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold mb-1 text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Description (Optional)
                  </label>
                  <input
                    type="text"
                    value={bundleDescription}
                    onChange={(e) => setBundleDescription(e.target.value)}
                    placeholder="Short note shown to churches on the Buy Bundles screen"
                    maxLength={260}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-[#1D1B3A] dark:text-[#F2F2FA]">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={bundleIsActive}
                        onChange={(e) => setBundleIsActive(e.target.checked)}
                        className="rounded accent-[#6D5CF2]"
                      />
                      <span>Active (visible to churches)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={bundleApplyToAll}
                        onChange={(e) => setBundleApplyToAll(e.target.checked)}
                        className="rounded accent-[#6D5CF2]"
                      />
                      <span>Apply to all churches</span>
                    </label>
                    {draftUnitCost !== null && (
                      <span className="text-[11px] font-semibold text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                        Unit rate: <strong className="text-[#6D5CF2] dark:text-[#9D90FF]">GHS {draftUnitCost.toFixed(3)}</strong> / SMS
                      </span>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={bundleBusy}
                    className="min-h-[40px] inline-flex items-center gap-1.5 py-2 px-4 rounded-xl bg-[#6D5CF2] hover:bg-[#5B4CE0] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {bundleBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : editingBundleId ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    {editingBundleId ? 'Update Package' : 'Save New Package'}
                  </button>
                </div>
              </form>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(data?.bundles || []).map((b) => {
                  const unitCost = b.credits > 0 ? b.priceMinor / 100 / b.credits : 0;
                  const isEditing = editingBundleId === b.id;
                  const isBusy = bundleActionId === b.id;
                  return (
                    <div
                      key={b.id}
                      className={`bg-white dark:bg-[#1D1D3D] rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                        isEditing
                          ? 'border-[#6D5CF2] ring-2 ring-[#6D5CF2]/20'
                          : b.isActive
                          ? 'border-[#E9EBF5] dark:border-[#2D2D55]'
                          : 'border-dashed border-slate-300 dark:border-slate-700 opacity-75'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-[#666A86] dark:text-[#A9ACC8]">
                            {b.code}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wide ${
                              b.isActive
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {b.isActive ? 'Active' : 'Hidden'}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                          {b.name}
                        </div>
                        <div className="text-lg font-extrabold text-[#6D5CF2] dark:text-[#9D90FF] tabular-nums">
                          {b.credits.toLocaleString()} credits
                        </div>
                        <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                          <span className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {formatMoneyMinor(b.priceMinor, b.currency)}
                          </span>
                          <span className="text-[10px] text-[#666A86] dark:text-[#A9ACC8]">
                            {b.currency} {unitCost.toFixed(3)}/SMS
                          </span>
                        </div>
                        {b.description && (
                          <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] pt-0.5 line-clamp-2">
                            {b.description}
                          </p>
                        )}
                      </div>

                      <div className="pt-2 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleEditBundle(b)}
                          className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#9D90FF] text-[11px] font-bold cursor-pointer hover:opacity-90"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleBundleActive(b)}
                          title={b.isActive ? 'Hide from churches' : 'Make visible to churches'}
                          className="min-h-[34px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-xl bg-[#F6F7FC] dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {b.isActive ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        {confirmDeleteBundleId === b.id ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteBundle(b)}
                            className="min-h-[34px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteBundleId(b.id)}
                            title="Delete package"
                            className="min-h-[34px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Immutable Ledger */}
          {tab === 'ledger' && (
            <div className="bg-white dark:bg-[#1D1D3D] rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F7FC] dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border-b border-[#E9EBF5] dark:border-[#2D2D55]">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Time</th>
                      <th className="px-3 py-2.5 font-semibold">Entry</th>
                      <th className="px-3 py-2.5 font-semibold">Pool Avail Δ</th>
                      <th className="px-3 py-2.5 font-semibold">Pool Rsv Δ</th>
                      <th className="px-3 py-2.5 font-semibold">Wallet Δ</th>
                      <th className="px-3 py-2.5 font-semibold">Pool After</th>
                      <th className="px-3 py-2.5 font-semibold">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                    {(data?.ledger || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[#666A86] dark:text-[#A9ACC8]">
                          Ledger is empty for this church.
                        </td>
                      </tr>
                    ) : (
                      (data?.ledger || []).map((entry) => {
                        const walletDelta = entry.walletManualDelta + entry.walletPurchasedDelta;
                        return (
                          <tr key={entry.id} className="text-[#1D1B3A] dark:text-[#F2F2FA]">
                            <td className="px-3 py-2 text-[11px] text-[#666A86] dark:text-[#A9ACC8] whitespace-nowrap">
                              {new Date(entry.createdAt).toLocaleString()}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px]">{entry.entryType}</td>
                            <td className="px-3 py-2 tabular-nums">
                              {entry.poolAvailableDelta > 0 ? `+${entry.poolAvailableDelta}` : entry.poolAvailableDelta}
                            </td>
                            <td className="px-3 py-2 tabular-nums">
                              {entry.poolReservedDelta > 0 ? `+${entry.poolReservedDelta}` : entry.poolReservedDelta}
                            </td>
                            <td className="px-3 py-2 tabular-nums">
                              {walletDelta > 0 ? `+${walletDelta}` : walletDelta}
                            </td>
                            <td className="px-3 py-2 tabular-nums">
                              {entry.poolAvailableAfter} / {entry.poolReservedAfter} rsv
                            </td>
                            <td className="px-3 py-2 text-[11px]">{entry.reason || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
            </>
          )}
        </>
      )}
    </div>
  );
};
