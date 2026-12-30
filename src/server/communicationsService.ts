import { createHmac, timingSafeEqual } from 'crypto';
import type {
  ArkeselSentMessageLog,
  ResendDomainInfo,
  ResendSentEmailLog,
} from '../types/ekklesphere';

/**
 * Server-side Communication Gateways:
 * - Arkesel SMS API v2 (https://sms.arkesel.com/api/v2/sms/send)
 * - Resend Email API (https://api.resend.com/emails)
 *
 * API keys are strictly read from server environment variables (process.env)
 * or encrypted tenant settings and never sent to browser UI forms.
 */

export interface CommunicationGatewayStatus {
  arkeselConfigured: boolean;
  resendConfigured: boolean;
  defaultSmsSenderId: string;
  defaultFromEmail: string;
  defaultFromName: string;
}

export interface ArkeselSmsResult {
  ok: boolean;
  configured: boolean;
  provider: string;
  senderId: string;
  requestedSenderId?: string;
  usedFallbackSenderId?: boolean;
  sentCount: number;
  invalidCount: number;
  recipients: string[];
  message: string;
  providerResponse?: unknown;
  error?: string;
}

export interface ArkeselSenderIdRegistrationResult {
  ok: boolean;
  senderId: string;
  status: 'approved' | 'pending' | 'rejected' | 'not_registered' | 'requires_portal' | 'unknown';
  requiresPortal?: boolean;
  rawStatus?: string | null;
  message: string;
}

function normalizeSenderId(raw?: string | null, fallback = 'EKKLESPHERE'): string {
  const cleaned = String(raw || fallback)
    .trim()
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .toUpperCase()
    .slice(0, 11);
  return cleaned || fallback;
}

export function isArkeselSenderUnregisteredError(
  message?: unknown,
  responseData?: unknown
): boolean {
  const msg = typeof message === 'string' ? message : '';
  const dataObj = responseData && typeof responseData === 'object' ? (responseData as Record<string, any>) : null;
  const code = String(dataObj?.code || dataObj?.error || '').toUpperCase();
  if (
    code === 'SENDER_ID_NOT_REGISTERED' ||
    code === 'INVALID_SENDER_ID' ||
    code === 'UNREGISTERED_SENDER_ID'
  ) {
    return true;
  }
  return /sender\s*id\s+is\s+not\s+registered|not\s+registered\s+to\s+this\s+account|register\s+it\s+with\s+post\s+\/api\/v3\/sender-ids|sender\s*ids?\s+page\s+of\s+your\s+dashboard/i.test(
    msg
  );
}

function mapArkeselSenderStatus(
  raw: unknown
): 'approved' | 'pending' | 'rejected' | 'not_registered' | 'unknown' {
  const val = String(raw || '').trim().toLowerCase();
  if (!val) return 'unknown';
  if (/approved|active|verified|registered/.test(val)) return 'approved';
  if (/pending|review|submitted|processing|awaiting/.test(val)) return 'pending';
  if (/reject|declined|denied|blocked|suspended/.test(val)) return 'rejected';
  if (/not.?found|not.?registered|none|unregistered/.test(val)) return 'not_registered';
  return 'unknown';
}

export async function checkArkeselSenderIdStatus(params: {
  apiKey?: string;
  senderId: string;
  fetchImpl?: typeof fetch;
}): Promise<ArkeselSenderIdRegistrationResult> {
  const apiKey = String(params.apiKey ?? process.env.ARKESEL_API_KEY ?? '').trim();
  const cleanSenderId = normalizeSenderId(params.senderId);
  if (!apiKey) {
    return {
      ok: false,
      senderId: cleanSenderId,
      status: 'unknown',
      message: 'Arkesel API key is not configured on the server.',
    };
  }
  const doFetch = params.fetchImpl || fetch;
  try {
    const resp = await doFetch(
      `https://sms.arkesel.com/api/v3/sender-ids/${encodeURIComponent(cleanSenderId)}/status`,
      {
        method: 'GET',
        headers: {
          'api-key': apiKey,
          Accept: 'application/json',
        },
      }
    );
    const json: any = await resp.json().catch(() => ({}));
    if (resp.status === 404) {
      return {
        ok: true,
        senderId: cleanSenderId,
        status: 'not_registered',
        rawStatus: 'not_found',
        message: `${cleanSenderId} is not yet registered on this Arkesel account.`,
      };
    }
    const rawStatus =
      json?.data?.status ??
      json?.data?.state ??
      json?.data?.approval_status ??
      json?.status_text ??
      (typeof json?.status === 'string' && json.status.toLowerCase() !== 'success' && json.status.toLowerCase() !== 'error'
        ? json.status
        : null);
    const mapped = mapArkeselSenderStatus(rawStatus);
    if (!resp.ok) {
      return {
        ok: false,
        senderId: cleanSenderId,
        status: resp.status === 404 ? 'not_registered' : mapped,
        rawStatus: rawStatus ? String(rawStatus) : null,
        message:
          typeof json?.message === 'string' && json.message.trim()
            ? json.message.trim()
            : `Unable to verify ${cleanSenderId} on Arkesel (HTTP ${resp.status}).`,
      };
    }
    const statusLabel =
      mapped === 'approved'
        ? `${cleanSenderId} is approved and ready to send.`
        : mapped === 'pending'
        ? `${cleanSenderId} is pending Arkesel review. Messages will use the approved platform Sender ID until approved.`
        : mapped === 'rejected'
        ? `${cleanSenderId} was rejected by Arkesel. Choose another Sender ID or update it in the Arkesel dashboard.`
        : mapped === 'not_registered'
        ? `${cleanSenderId} is not yet registered on Arkesel.`
        : `${cleanSenderId} status: ${String(rawStatus || 'unknown')}.`;
    return {
      ok: true,
      senderId: cleanSenderId,
      status: mapped,
      rawStatus: rawStatus ? String(rawStatus) : null,
      message: statusLabel,
    };
  } catch (err: any) {
    return {
      ok: false,
      senderId: cleanSenderId,
      status: 'unknown',
      message: err?.message || 'Network error while checking Sender ID status on Arkesel.',
    };
  }
}

export async function registerArkeselSenderId(params: {
  apiKey?: string;
  senderId: string;
  fetchImpl?: typeof fetch;
}): Promise<ArkeselSenderIdRegistrationResult> {
  const apiKey = String(params.apiKey ?? process.env.ARKESEL_API_KEY ?? '').trim();
  const cleanSenderId = normalizeSenderId(params.senderId);
  if (!apiKey) {
    return {
      ok: false,
      senderId: cleanSenderId,
      status: 'unknown',
      message: 'Arkesel API key is not configured on the server.',
    };
  }
  const doFetch = params.fetchImpl || fetch;
  try {
    const resp = await doFetch('https://sms.arkesel.com/api/v3/sender-ids/registrations', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ sender_id: cleanSenderId }),
    });
    const json: any = await resp.json().catch(() => ({}));
    const rawMsg = typeof json?.message === 'string' ? json.message.trim() : '';
    const errCode = String(json?.code || json?.error || '').toUpperCase();

    if (resp.status === 403) {
      return {
        ok: false,
        senderId: cleanSenderId,
        status: 'requires_portal',
        requiresPortal: true,
        message:
          rawMsg ||
          `Arkesel requires your main API key to register ${cleanSenderId}, or register it directly on the Arkesel dashboard under Sender IDs. Until approved, messages will use the approved platform Sender ID.`,
      };
    }
    if (resp.status === 422 && (errCode === 'SENDER_ID_REGISTER_ON_PORTAL' || /dashboard|portal/i.test(rawMsg))) {
      return {
        ok: false,
        senderId: cleanSenderId,
        status: 'requires_portal',
        requiresPortal: true,
        message:
          rawMsg ||
          `Register ${cleanSenderId} directly on the Arkesel dashboard under Sender IDs. Until approved, messages will use the approved platform Sender ID.`,
      };
    }
    if (resp.status === 409 || /already.*exist|already.*register/i.test(rawMsg)) {
      return checkArkeselSenderIdStatus({
        apiKey,
        senderId: cleanSenderId,
        fetchImpl: doFetch,
      });
    }
    if (!resp.ok) {
      return {
        ok: false,
        senderId: cleanSenderId,
        status: 'not_registered',
        message:
          rawMsg ||
          `Could not submit ${cleanSenderId} to Arkesel (HTTP ${resp.status}). You can register it manually on the Arkesel dashboard.`,
      };
    }
    const rawStatus = json?.data?.status ?? json?.data?.state ?? 'pending';
    const mapped = mapArkeselSenderStatus(rawStatus);
    const finalStatus = mapped === 'unknown' ? 'pending' : mapped;
    return {
      ok: true,
      senderId: cleanSenderId,
      status: finalStatus,
      rawStatus: String(rawStatus),
      message:
        finalStatus === 'approved'
          ? `${cleanSenderId} is approved on Arkesel.`
          : `${cleanSenderId} was submitted to Arkesel for review. Messages will use the approved platform Sender ID until approved.`,
    };
  } catch (err: any) {
    return {
      ok: false,
      senderId: cleanSenderId,
      status: 'unknown',
      message: err?.message || 'Network error while submitting Sender ID to Arkesel.',
    };
  }
}

export interface ResendEmailResult {
  ok: boolean;
  configured: boolean;
  provider: string;
  from: string;
  sentCount: number;
  failedCount: number;
  emailIds: string[];
  message: string;
  error?: string;
}

export interface ResendConnectionTestResult {
  ok: boolean;
  configured: boolean;
  permissionScope?: 'full_access' | 'sending_only' | 'unknown';
  domainsCount: number;
  verifiedDomains: string[];
  domains?: ResendDomainInfo[];
  message: string;
  error?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildHtmlFromPlainText(subject: string, text: string, orgName?: string): string {
  const safeOrg = escapeHtml((orgName || 'Ekklesphere Church').trim());
  const safeSubject = escapeHtml(subject.trim());
  const paragraphs = text
    .split(/\n{2,}/)
    .map((block) => `<p style="margin:0 0 12px 0;line-height:1.6;">${escapeHtml(block).replace(/\n/g, '<br/>')}</p>`)
    .join('');

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#F6F7FC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1D1B3A;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E9EBF5;border-radius:16px;padding:24px;">
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#6D5CF2;margin-bottom:8px;">${safeOrg}</div>
    <h2 style="margin:0 0 16px 0;font-size:18px;line-height:1.3;color:#1D1B3A;">${safeSubject}</h2>
    <div style="font-size:14px;color:#3E4259;">${paragraphs}</div>
    <hr style="border:none;border-top:1px solid #E9EBF5;margin:20px 0 12px 0;" />
    <div style="font-size:11px;color:#666A86;">Sent via ${safeOrg} pastoral &amp; congregational communications.</div>
  </div>
</body>
</html>`;
}

/**
 * Normalizes phone numbers into Arkesel international MSISDN digits (e.g. 233240000000).
 */
export function normalizeArkeselPhone(raw?: string | null): string | null {
  const value = String(raw || '').trim();
  if (!value) return null;
  let digits = value.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Convert Ghana national 10-digit numbers (024xxxxxxx, 050xxxxxxx, 020xxxxxxx)
  if (digits.startsWith('0') && digits.length === 10) {
    digits = `233${digits.slice(1)}`;
  }
  if (digits.length < 9 || digits.length > 15) {
    return null;
  }
  return digits;
}

export function getCommunicationGatewayStatus(): CommunicationGatewayStatus {
  const arkeselKey = (process.env.ARKESEL_API_KEY || '').trim();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const defaultSmsSenderId = ((process.env.ARKESEL_SENDER_ID || 'EKKLESPHERE').trim() || 'EKKLESPHERE')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .toUpperCase()
    .slice(0, 11);
  const defaultFromEmail =
    (process.env.RESEND_FROM_EMAIL || 'contact@ekklesphere.xyz').trim() || 'contact@ekklesphere.xyz';
  const defaultFromName =
    (process.env.RESEND_FROM_NAME || 'Ekklesphere Church').trim() || 'Ekklesphere Church';

  return {
    arkeselConfigured: Boolean(arkeselKey),
    resendConfigured: Boolean(resendKey),
    defaultSmsSenderId,
    defaultFromEmail,
    defaultFromName,
  };
}

export async function sendArkeselSms(params: {
  senderId?: string;
  fallbackSenderId?: string;
  recipients: string[];
  message: string;
  sandbox?: boolean;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<ArkeselSmsResult> {
  const status = getCommunicationGatewayStatus();
  const apiKey = (params.apiKey ?? process.env.ARKESEL_API_KEY ?? '').trim();
  const cleanSenderId = ((params.senderId || status.defaultSmsSenderId || 'EKKLESPHERE').trim())
    .replace(/[^A-Za-z0-9 ]/g, '')
    .toUpperCase()
    .slice(0, 11);

  const uniqueRecipients = new Set<string>();
  let invalidCount = 0;
  for (const raw of params.recipients) {
    const normalized = normalizeArkeselPhone(raw);
    if (normalized) {
      uniqueRecipients.add(normalized);
    } else if (String(raw || '').trim()) {
      invalidCount++;
    }
  }
  const recipients = Array.from(uniqueRecipients);

  if (recipients.length === 0) {
    return {
      ok: false,
      configured: Boolean(apiKey),
      provider: 'Arkesel SMS',
      senderId: cleanSenderId,
      sentCount: 0,
      invalidCount,
      recipients: [],
      message: 'No valid recipient phone numbers were found to send SMS.',
      error: 'NO_VALID_RECIPIENTS',
    };
  }

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      provider: 'Arkesel SMS',
      senderId: cleanSenderId,
      sentCount: 0,
      invalidCount,
      recipients,
      message:
        'Arkesel API key is not configured on the server (set ARKESEL_API_KEY in environment secrets).',
      error: 'ARKESEL_NOT_CONFIGURED',
    };
  }

  const cleanFallbackSenderId = params.fallbackSenderId
    ? normalizeSenderId(params.fallbackSenderId)
    : '';

  const doFetch = params.fetchImpl || fetch;
  const bodyPayload: Record<string, unknown> = {
    sender: cleanSenderId,
    message: params.message,
    recipients,
  };
  if (params.sandbox) {
    bodyPayload.sandbox = true;
  }

  try {
    const resp = await doFetch('https://sms.arkesel.com/api/v2/sms/send', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    });

    const data: any = await resp.json().catch(() => ({}));
    const apiOk =
      resp.ok &&
      (data?.status === 'success' || data?.code === '200' || data?.data !== undefined || !data?.status);

    if (!apiOk) {
      const errMsg =
        data?.message || data?.error || `Arkesel SMS request failed with HTTP ${resp.status}.`;
      // Safe single fallback: only when Arkesel explicitly rejects the custom Sender ID as unregistered
      if (
        cleanFallbackSenderId &&
        cleanFallbackSenderId !== cleanSenderId &&
        isArkeselSenderUnregisteredError(errMsg, data)
      ) {
        const retryResp = await doFetch('https://sms.arkesel.com/api/v2/sms/send', {
          method: 'POST',
          headers: {
            'api-key': apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            ...bodyPayload,
            sender: cleanFallbackSenderId,
          }),
        });
        const retryData: any = await retryResp.json().catch(() => ({}));
        const retryOk =
          retryResp.ok &&
          (retryData?.status === 'success' ||
            retryData?.code === '200' ||
            retryData?.data !== undefined ||
            !retryData?.status);
        if (retryOk) {
          return {
            ok: true,
            configured: true,
            provider: 'Arkesel SMS',
            senderId: cleanFallbackSenderId,
            requestedSenderId: cleanSenderId,
            usedFallbackSenderId: true,
            sentCount: recipients.length,
            invalidCount,
            recipients,
            message: `Sent to ${recipients.length} recipient${recipients.length === 1 ? '' : 's'} using approved Sender ID ${cleanFallbackSenderId} (${cleanSenderId} is not yet approved on Arkesel).`,
            providerResponse: retryData,
          };
        }
      }
      return {
        ok: false,
        configured: true,
        provider: 'Arkesel SMS',
        senderId: cleanSenderId,
        sentCount: 0,
        invalidCount,
        recipients,
        message: errMsg,
        providerResponse: data,
        error: isArkeselSenderUnregisteredError(errMsg, data)
          ? 'ARKESEL_SENDER_UNREGISTERED'
          : 'ARKESEL_API_ERROR',
      };
    }

    return {
      ok: true,
      configured: true,
      provider: 'Arkesel SMS',
      senderId: cleanSenderId,
      sentCount: recipients.length,
      invalidCount,
      recipients,
      message: `SMS delivered via Arkesel to ${recipients.length} recipient${
        recipients.length === 1 ? '' : 's'
      } (Sender ID: ${cleanSenderId}).`,
      providerResponse: data,
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: true,
      provider: 'Arkesel SMS',
      senderId: cleanSenderId,
      sentCount: 0,
      invalidCount,
      recipients,
      message: err?.message || 'Network error reaching Arkesel SMS API.',
      error: 'ARKESEL_NETWORK_ERROR',
    };
  }
}

export function estimateSmsCredits(message: string, recipientCount = 1): number {
  const count = Math.max(0, Number(recipientCount) || 0);
  if (count === 0) return 0;
  const len = String(message || '').length;
  const segments = Math.max(1, Math.ceil(len / 160));
  return segments * count;
}

function parseArkeselMonetaryValue(
  raw: unknown,
  fallbackCurrency = 'GHS'
): { amount: number | null; currency: string } {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { amount: raw, currency: fallbackCurrency };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { amount: null, currency: fallbackCurrency };
    const currencyMatch = trimmed.match(/([A-Za-z]{3})/);
    const numMatch = trimmed.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return {
      amount: numMatch ? Number(numMatch[0]) : null,
      currency: currencyMatch ? currencyMatch[1].toUpperCase() : fallbackCurrency,
    };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const amt = obj.amount ?? obj.value ?? obj.balance;
    const cur = typeof obj.currency === 'string' && obj.currency.trim() ? obj.currency.trim().toUpperCase() : fallbackCurrency;
    const num = typeof amt === 'number' ? amt : Number(String(amt ?? '').replace(/,/g, ''));
    return {
      amount: Number.isFinite(num) ? num : null,
      currency: cur,
    };
  }
  return { amount: null, currency: fallbackCurrency };
}

function parseArkeselCreditsValue(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const match = raw.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    if (match) {
      const parsed = Number(match[0]);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

export interface ArkeselBalanceFetchResult {
  ok: boolean;
  configured: boolean;
  smsCredits: number | null;
  mainBalance: number | null;
  currency: string;
  fetchedAt: string | null;
  error?: string | null;
}

export async function fetchArkeselBalanceDetails(params: {
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<ArkeselBalanceFetchResult> {
  const apiKey = String(params.apiKey ?? process.env.ARKESEL_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      smsCredits: null,
      mainBalance: null,
      currency: 'GHS',
      fetchedAt: null,
      error: null,
    };
  }

  const doFetch = params.fetchImpl || fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await doFetch('https://sms.arkesel.com/api/v2/clients/balance-details', {
      method: 'GET',
      headers: {
        'api-key': apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const payload: any = await resp.json().catch(() => ({}));
    if (!resp.ok || (payload?.status && String(payload.status).toLowerCase() === 'error')) {
      return {
        ok: false,
        configured: true,
        smsCredits: null,
        mainBalance: null,
        currency: 'GHS',
        fetchedAt: new Date().toISOString(),
        error: payload?.message || payload?.error || `Arkesel balance check returned HTTP ${resp.status}.`,
      };
    }

    const inner = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
    const smsCredits = parseArkeselCreditsValue(
      inner?.sms_balance ?? inner?.sms_credits ?? inner?.credits ?? inner?.balance
    );
    const defaultCur =
      typeof inner?.currency === 'string' && inner.currency.trim()
        ? inner.currency.trim().toUpperCase()
        : 'GHS';
    const parsedMain = parseArkeselMonetaryValue(inner?.main_balance ?? inner?.wallet_balance, defaultCur);

    return {
      ok: true,
      configured: true,
      smsCredits,
      mainBalance: parsedMain.amount,
      currency: parsedMain.currency || defaultCur,
      fetchedAt: new Date().toISOString(),
      error: null,
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: true,
      smsCredits: null,
      mainBalance: null,
      currency: 'GHS',
      fetchedAt: new Date().toISOString(),
      error:
        err?.name === 'AbortError'
          ? 'Arkesel balance request timed out.'
          : err?.message || 'Unable to reach Arkesel balance API.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchArkeselSmsHistory(params: {
  apiKey?: string | null;
  limit?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; logs: ArkeselSentMessageLog[]; error?: string | null }> {
  const apiKey = String(params.apiKey ?? process.env.ARKESEL_API_KEY ?? '').trim();
  if (!apiKey) {
    return { ok: false, logs: [], error: null };
  }

  const doFetch = params.fetchImpl || fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await doFetch('https://sms.arkesel.com/api/v2/sms', {
      method: 'GET',
      headers: {
        'api-key': apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const payload: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return {
        ok: false,
        logs: [],
        error: payload?.message || payload?.error || `Arkesel SMS history returned HTTP ${resp.status}.`,
      };
    }

    const rawList: any[] = Array.isArray(payload?.data?.data)
      ? payload.data.data
      : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.sms)
      ? payload.sms
      : Array.isArray(payload)
      ? payload
      : [];

    const maxItems = Math.max(1, Math.min(params.limit || 40, 100));
    const logs: ArkeselSentMessageLog[] = rawList.slice(0, maxItems).map((item, idx) => {
      const msgText = String(item?.message || item?.body || item?.content || '').trim();
      const recipientRaw = item?.recipient || item?.to || item?.recipients || item?.msisdn || 'Recipient';
      const recipientLabel = Array.isArray(recipientRaw)
        ? `${recipientRaw.length} recipient${recipientRaw.length === 1 ? '' : 's'}`
        : String(recipientRaw);
      const rawStatus = String(item?.status || 'delivered').toLowerCase();
      const status: ArkeselSentMessageLog['status'] =
        rawStatus.includes('fail') || rawStatus.includes('reject') || rawStatus.includes('error')
          ? 'failed'
          : rawStatus.includes('pend') || rawStatus.includes('queue')
          ? 'pending'
          : rawStatus.includes('deliv')
          ? 'delivered'
          : 'sent';
      const creditsVal = parseArkeselCreditsValue(item?.sms_count ?? item?.credits ?? item?.units);
      const sentAtRaw = item?.sent_at || item?.created_at || item?.date || new Date().toISOString();
      return {
        id: `ark-${String(item?.id || item?.sms_id || idx)}`,
        source: 'arkesel_api',
        senderId: String(item?.sender || item?.sender_id || 'ARKESEL').toUpperCase(),
        recipientLabel,
        recipientCount: Array.isArray(recipientRaw) ? recipientRaw.length : 1,
        creditsUsed: creditsVal !== null ? creditsVal : estimateSmsCredits(msgText, 1),
        status,
        messagePreview: msgText.slice(0, 140),
        sentAt: String(sentAtRaw),
        provider: 'Arkesel SMS',
        providerMessageId: item?.id ? String(item.id) : undefined,
      };
    });

    return { ok: true, logs, error: null };
  } catch (err: any) {
    return {
      ok: false,
      logs: [],
      error:
        err?.name === 'AbortError'
          ? 'Arkesel SMS log request timed out.'
          : err?.message || 'Unable to reach Arkesel SMS history API.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

const EMAIL_ADDRESS_REGEX = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function sanitizeEmailDisplayName(name?: string | null): string {
  return String(name || '')
    .replace(/[\r\n\0<>"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

export function sanitizeEmailHeaderText(text?: string | null, maxLen = 200): string {
  return String(text || '')
    .replace(/[\r\n\0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatResendApiError(statusCode: number, data: any, fallbackEmail: string): string {
  const rawMsg = String(data?.message || data?.error || '').trim();
  const domainPart = fallbackEmail.includes('@') ? fallbackEmail.split('@')[1] : 'sender domain';
  if (/domain.*not verified|verify.*domain|not verified/i.test(rawMsg)) {
    return `${rawMsg} Verify "${domainPart}" in Resend Domains or use onboarding@resend.dev for test sends.`;
  }
  if (statusCode === 401 || statusCode === 403) {
    return rawMsg || `Resend rejected the request (HTTP ${statusCode}). Check your Resend API key and sender domain verification.`;
  }
  if (statusCode === 429) {
    return rawMsg || 'Resend API rate limit reached (HTTP 429). Please retry shortly.';
  }
  return rawMsg || `Resend Email failed with HTTP ${statusCode}.`;
}

async function fetchWithTimeout(
  doFetch: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await doFetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function sendResendEmail(params: {
  fromEmail?: string;
  fromName?: string;
  organizationName?: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<ResendEmailResult> {
  const status = getCommunicationGatewayStatus();
  const apiKey = (params.apiKey ?? process.env.RESEND_API_KEY ?? '').trim();
  const cleanFromEmail = sanitizeEmailHeaderText(
    params.fromEmail || status.defaultFromEmail || 'contact@ekklesphere.xyz',
    160
  ).toLowerCase();
  const cleanFromName = sanitizeEmailDisplayName(
    params.fromName || params.organizationName || status.defaultFromName
  );
  const fromHeader = cleanFromName ? `${cleanFromName} <${cleanFromEmail}>` : cleanFromEmail;
  const cleanSubject = sanitizeEmailHeaderText(params.subject, 200);
  const cleanReplyTo = sanitizeEmailHeaderText(params.replyTo || '', 160).toLowerCase();

  if (!EMAIL_ADDRESS_REGEX.test(cleanFromEmail)) {
    return {
      ok: false,
      configured: Boolean(apiKey),
      provider: 'Resend Email',
      from: cleanFromEmail,
      sentCount: 0,
      failedCount: 0,
      emailIds: [],
      message: 'Valid From email address is required (e.g. contact@ekklesphere.xyz or noreply@yourchurch.org).',
      error: 'INVALID_FROM_EMAIL',
    };
  }

  if (!cleanSubject) {
    return {
      ok: false,
      configured: Boolean(apiKey),
      provider: 'Resend Email',
      from: fromHeader,
      sentCount: 0,
      failedCount: 0,
      emailIds: [],
      message: 'Email subject cannot be empty.',
      error: 'NO_EMAIL_SUBJECT',
    };
  }

  const recipients = Array.from(
    new Set(
      params.to
        .map((e) => sanitizeEmailHeaderText(String(e || ''), 160).toLowerCase())
        .filter((e) => EMAIL_ADDRESS_REGEX.test(e))
    )
  );

  if (recipients.length === 0) {
    return {
      ok: false,
      configured: Boolean(apiKey),
      provider: 'Resend Email',
      from: fromHeader,
      sentCount: 0,
      failedCount: 0,
      emailIds: [],
      message: 'No valid recipient email addresses were found.',
      error: 'NO_VALID_EMAIL_RECIPIENTS',
    };
  }

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      provider: 'Resend Email',
      from: fromHeader,
      sentCount: 0,
      failedCount: recipients.length,
      emailIds: [],
      message:
        'Resend API key is not configured yet. Save your Resend API key in System Settings → Gateways or set RESEND_API_KEY in server environment secrets.',
      error: 'RESEND_NOT_CONFIGURED',
    };
  }

  const doFetch = params.fetchImpl || fetch;
  const htmlBody =
    params.html || buildHtmlFromPlainText(cleanSubject, params.text, params.organizationName);
  const validReplyTo = EMAIL_ADDRESS_REGEX.test(cleanReplyTo) ? cleanReplyTo : undefined;
  const cleanTags = Array.isArray(params.tags)
    ? params.tags
        .map((t) => ({
          name: String(t?.name || '')
            .replace(/[^A-Za-z0-9_-]/g, '_')
            .slice(0, 64),
          value: String(t?.value || '')
            .replace(/[^A-Za-z0-9_-]/g, '_')
            .slice(0, 128),
        }))
        .filter((t) => t.name && t.value)
    : undefined;

  const baseHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (params.idempotencyKey) {
    baseHeaders['Idempotency-Key'] = sanitizeEmailHeaderText(params.idempotencyKey, 128);
  }

  const emailIds: string[] = [];
  let failedCount = 0;
  let lastError = '';

  const postWithRateRetry = async (url: string, payload: unknown): Promise<Response> => {
    let resp = await fetchWithTimeout(
      doFetch,
      url,
      {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify(payload),
      },
      15000
    );
    if (resp.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      resp = await fetchWithTimeout(
        doFetch,
        url,
        {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify(payload),
        },
        15000
      );
    }
    return resp;
  };

  try {
    if (recipients.length === 1) {
      const resp = await postWithRateRetry('https://api.resend.com/emails', {
        from: fromHeader,
        to: [recipients[0]],
        subject: cleanSubject,
        text: params.text,
        html: htmlBody,
        ...(validReplyTo ? { reply_to: validReplyTo } : {}),
        ...(cleanTags && cleanTags.length > 0 ? { tags: cleanTags } : {}),
      });
      const data: any = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return {
          ok: false,
          configured: true,
          provider: 'Resend Email',
          from: fromHeader,
          sentCount: 0,
          failedCount: 1,
          emailIds: [],
          message: formatResendApiError(resp.status, data, cleanFromEmail),
          error: 'RESEND_API_ERROR',
        };
      }
      if (data?.id) emailIds.push(String(data.id));
      return {
        ok: true,
        configured: true,
        provider: 'Resend Email',
        from: fromHeader,
        sentCount: 1,
        failedCount: 0,
        emailIds,
        message: `Email sent via Resend to ${recipients[0]}.`,
      };
    }

    // Batch individual emails in chunks of 50 to keep each member's email private
    const chunkSize = 50;
    for (let i = 0; i < recipients.length; i += chunkSize) {
      const batch = recipients.slice(i, i + chunkSize).map((addr) => ({
        from: fromHeader,
        to: [addr],
        subject: cleanSubject,
        text: params.text,
        html: htmlBody,
        ...(validReplyTo ? { reply_to: validReplyTo } : {}),
        ...(cleanTags && cleanTags.length > 0 ? { tags: cleanTags } : {}),
      }));
      const resp = await postWithRateRetry('https://api.resend.com/emails/batch', batch);
      const data: any = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        failedCount += batch.length;
        lastError = formatResendApiError(resp.status, data, cleanFromEmail);
      } else if (Array.isArray(data?.data)) {
        for (const item of data.data) {
          if (item?.id) emailIds.push(String(item.id));
        }
      }
    }

    const sentCount = recipients.length - failedCount;
    if (sentCount <= 0) {
      return {
        ok: false,
        configured: true,
        provider: 'Resend Email',
        from: fromHeader,
        sentCount: 0,
        failedCount,
        emailIds,
        message: lastError || 'Resend could not deliver the broadcast emails.',
        error: 'RESEND_API_ERROR',
      };
    }

    return {
      ok: true,
      configured: true,
      provider: 'Resend Email',
      from: fromHeader,
      sentCount,
      failedCount,
      emailIds,
      message: `Email dispatched via Resend to ${sentCount} recipient${sentCount === 1 ? '' : 's'}${
        failedCount > 0 ? ` (${failedCount} failed)` : ''
      }.`,
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: true,
      provider: 'Resend Email',
      from: fromHeader,
      sentCount: 0,
      failedCount: recipients.length,
      emailIds: [],
      message:
        err?.name === 'AbortError'
          ? 'Resend Email API request timed out.'
          : err?.message || 'Network error reaching Resend Email API.',
      error: 'RESEND_NETWORK_ERROR',
    };
  }
}

export async function testResendConnection(params: {
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<ResendConnectionTestResult> {
  const apiKey = (params.apiKey ?? process.env.RESEND_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      permissionScope: 'unknown',
      domainsCount: 0,
      verifiedDomains: [],
      domains: [],
      message: 'No Resend API key is configured for this church tenant yet.',
      error: 'RESEND_NOT_CONFIGURED',
    };
  }

  const doFetch = params.fetchImpl || fetch;
  try {
    const resp = await fetchWithTimeout(
      doFetch,
      'https://api.resend.com/domains',
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
      },
      12000
    );
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = String(data?.message || data?.error || '');
      const isRestrictedSendingKey =
        (resp.status === 401 || resp.status === 403) &&
        (data?.name === 'restricted_api_key' || /restricted.*only send/i.test(msg));

      if (isRestrictedSendingKey) {
        return {
          ok: true,
          configured: true,
          permissionScope: 'sending_only',
          domainsCount: 0,
          verifiedDomains: [],
          domains: [],
          message:
            'Resend Sending-Only API key verified and ready to send emails (domain listing requires a Full-Access Resend API key).',
        };
      }

      return {
        ok: false,
        configured: true,
        permissionScope: 'unknown',
        domainsCount: 0,
        verifiedDomains: [],
        domains: [],
        message:
          msg ||
          `Resend rejected the API key (HTTP ${resp.status}). Verify your key in the Resend Dashboard.`,
        error: 'RESEND_AUTH_FAILED',
      };
    }

    const rawDomains = Array.isArray(data?.data) ? data.data : [];
    const domains: ResendDomainInfo[] = rawDomains
      .filter((d: any) => d?.name)
      .map((d: any) => ({
        id: String(d?.id || d?.name),
        name: String(d.name),
        status: String(d?.status || 'pending').toLowerCase(),
        region: d?.region ? String(d.region) : undefined,
        createdAt: d?.created_at ? String(d.created_at) : undefined,
      }));
    const verifiedDomains = domains
      .filter((d) => d.status === 'verified')
      .map((d) => d.name);

    return {
      ok: true,
      configured: true,
      permissionScope: 'full_access',
      domainsCount: domains.length,
      verifiedDomains,
      domains,
      message:
        verifiedDomains.length > 0
          ? `Resend API key verified (${verifiedDomains.length} verified domain${verifiedDomains.length === 1 ? '' : 's'}: ${verifiedDomains.join(', ')}).`
          : domains.length > 0
          ? `Resend API key verified (${domains.length} domain${domains.length === 1 ? '' : 's'} registered; verify DNS or use onboarding@resend.dev for test sends).`
          : 'Resend API key verified and ready (use onboarding@resend.dev or verify a custom sending domain in Resend).',
    };
  } catch (err: any) {
    return {
      ok: false,
      configured: true,
      permissionScope: 'unknown',
      domainsCount: 0,
      verifiedDomains: [],
      domains: [],
      message:
        err?.name === 'AbortError'
          ? 'Resend API verification request timed out.'
          : err?.message || 'Network error verifying Resend API connection.',
      error: 'RESEND_NETWORK_ERROR',
    };
  }
}

export async function fetchResendRecentEmails(params: {
  apiKey?: string | null;
  limit?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  restrictedSendingOnly?: boolean;
  emails: ResendSentEmailLog[];
  error: string | null;
}> {
  const apiKey = (params.apiKey ?? process.env.RESEND_API_KEY ?? '').trim();
  if (!apiKey) {
    return { ok: false, emails: [], error: 'Resend API key not configured.' };
  }

  const limit = Math.min(50, Math.max(1, Math.round(Number(params.limit) || 20)));
  const doFetch = params.fetchImpl || fetch;
  try {
    const resp = await fetchWithTimeout(
      doFetch,
      `https://api.resend.com/emails?limit=${limit}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
      },
      10000
    );
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = String(data?.message || data?.error || '');
      const isRestricted =
        (resp.status === 401 || resp.status === 403) &&
        (data?.name === 'restricted_api_key' || /restricted.*only send/i.test(msg));
      if (isRestricted) {
        return { ok: true, restrictedSendingOnly: true, emails: [], error: null };
      }
      return {
        ok: false,
        emails: [],
        error: msg || `Resend email history returned HTTP ${resp.status}.`,
      };
    }

    const rawList = Array.isArray(data?.data) ? data.data : [];
    const emails: ResendSentEmailLog[] = rawList.map((item: any, idx: number) => {
      const toList = Array.isArray(item?.to)
        ? item.to.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : item?.to
        ? [String(item.to).trim()]
        : [];
      const recipientLabel =
        toList.length === 0
          ? 'Recipient'
          : toList.length === 1
          ? toList[0]
          : `${toList[0]} +${toList.length - 1}`;
      const rawStatus = String(item?.last_event || 'sent').toLowerCase();
      const status: ResendSentEmailLog['status'] =
        rawStatus === 'delivered' ||
        rawStatus === 'bounced' ||
        rawStatus === 'complained' ||
        rawStatus === 'delivery_delayed' ||
        rawStatus === 'failed' ||
        rawStatus === 'scheduled'
          ? rawStatus
          : 'sent';
      return {
        id: `resend-api-${String(item?.id || idx)}`,
        source: 'resend_api',
        from: String(item?.from || 'contact@ekklesphere.xyz'),
        recipientLabel,
        recipientCount: Math.max(1, toList.length || 1),
        subject: String(item?.subject || 'Resend Email'),
        status,
        sentAt: String(item?.created_at || new Date().toISOString()),
        provider: 'Resend Email',
        providerMessageId: item?.id ? String(item.id) : undefined,
      };
    });

    return { ok: true, emails, error: null };
  } catch (err: any) {
    return {
      ok: false,
      emails: [],
      error:
        err?.name === 'AbortError'
          ? 'Resend email history request timed out.'
          : err?.message || 'Unable to reach Resend email history API.',
    };
  }
}

export function verifyResendWebhookSignature(params: {
  webhookSecret?: string | null;
  rawBody: Buffer | string;
  svixId?: string | null;
  svixTimestamp?: string | null;
  svixSignature?: string | null;
  toleranceSeconds?: number;
  nowMs?: number;
}): boolean {
  const secret = String(params.webhookSecret || '').trim();
  const svixId = String(params.svixId || '').trim();
  const svixTimestamp = String(params.svixTimestamp || '').trim();
  const svixSignature = String(params.svixSignature || '').trim();
  if (!secret || !svixId || !svixTimestamp || !svixSignature) {
    return false;
  }

  const tsNum = Number(svixTimestamp);
  const tolerance = params.toleranceSeconds ?? 300;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > tolerance) {
    return false;
  }

  const rawText = Buffer.isBuffer(params.rawBody)
    ? params.rawBody.toString('utf8')
    : String(params.rawBody || '');
  const base64Secret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  const keyBytes = Buffer.from(base64Secret, 'base64');
  if (keyBytes.length === 0) return false;

  const expectedSig = createHmac('sha256', keyBytes)
    .update(`${svixId}.${svixTimestamp}.${rawText}`)
    .digest('base64');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  const candidates = svixSignature.split(' ').map((part) => part.trim()).filter(Boolean);
  for (const part of candidates) {
    const [version, sigVal] = part.split(',', 2);
    if (version !== 'v1' || !sigVal) continue;
    const candidateBuf = Buffer.from(sigVal, 'utf8');
    if (
      candidateBuf.length === expectedBuf.length &&
      timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return true;
    }
  }
  return false;
}
