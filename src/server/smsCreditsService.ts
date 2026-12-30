// src/server/smsCreditsService.ts
// Strict Arkesel API v2 single-recipient sender & server-side sandbox guard
// for prepaid SMS bundle reselling.

import { normalizeGhanaMobileNumber } from '../shared/smsCredits.ts';
import { isArkeselSenderUnregisteredError } from './communicationsService.ts';

export interface ResoldArkeselSendResult {
  outcome: 'sent' | 'failed' | 'unknown';
  arkeselMessageId?: string;
  senderId?: string;
  requestedSenderId?: string;
  usedFallbackSenderId?: boolean;
  errorCode?: string;
  errorMessage?: string;
  httpStatus?: number;
  providerResponse?: Record<string, unknown> | null;
  sandbox: boolean;
}

/**
 * Resolves Arkesel sandbox mode strictly on the server:
 * - Production ALWAYS forces `sandbox: false`.
 * - Non-production enables sandbox only when ARKESEL_SANDBOX === 'true'.
 */
export function resolveServerArkeselSandbox(env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.NODE_ENV || '').toLowerCase() === 'production') {
    return false;
  }
  return String(env.ARKESEL_SANDBOX || '').trim().toLowerCase() === 'true';
}

export function normalizeArkeselSenderId(raw?: string | null): string {
  const fallback = (process.env.ARKESEL_SENDER_ID || 'EKKLESPHERE').trim() || 'EKKLESPHERE';
  const candidate = (raw || fallback).trim().replace(/[^A-Za-z0-9 ]/g, '').trim();
  return (candidate || 'EKKLESPHERE').slice(0, 11);
}

function stripPhoneDigits(val: unknown): string {
  return String(val || '').replace(/\D/g, '');
}

/**
 * Sends exactly one SMS via Arkesel API v2 (`POST https://sms.arkesel.com/api/v2/sms/send`).
 * Outcome classification:
 * - 'sent': HTTP 2xx AND JSON status === 'success' AND matching recipient entry has non-empty id.
 * - 'failed': Missing API key, HTTP 401/402/403/422/429 (or other 4xx rejection), or response
 *   data missing a recipient id. Safe to refund once.
 * - 'unknown': Timeout, network failure, HTTP 5xx, or unclear/malformed response.
 *   MUST NOT refund and MUST NOT retry automatically.
 */
export async function sendResoldArkeselSms(params: {
  recipient: string;
  message: string;
  senderId?: string;
  fallbackSenderId?: string;
  apiKey?: string;
  sandbox?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<ResoldArkeselSendResult> {
  const normalizedRecipient = normalizeGhanaMobileNumber(params.recipient);
  const sandbox =
    (process.env.NODE_ENV || '').toLowerCase() === 'production'
      ? false
      : typeof params.sandbox === 'boolean'
      ? params.sandbox
      : resolveServerArkeselSandbox();

  if (!normalizedRecipient) {
    return {
      outcome: 'failed',
      errorCode: 'INVALID_GHANA_NUMBER',
      errorMessage: 'Recipient must be a valid Ghana mobile number.',
      sandbox,
    };
  }

  const apiKey = String(params.apiKey ?? process.env.ARKESEL_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      outcome: 'failed',
      errorCode: 'ARKESEL_NOT_CONFIGURED',
      errorMessage: 'Arkesel API key is not configured on the server.',
      sandbox,
    };
  }

  const sender = normalizeArkeselSenderId(params.senderId);
  const doFetch = params.fetchImpl || fetch;
  const timeoutMs = Math.max(1000, Number(params.timeoutMs) || 15000);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await doFetch('https://sms.arkesel.com/api/v2/sms/send', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender,
        message: params.message,
        recipients: [normalizedRecipient],
        sandbox,
      }),
      signal: controller.signal,
    });

    const rawText = await resp.text().catch(() => '');
    let parsed: Record<string, any> | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, any>) : null;
    } catch {
      parsed = null;
    }

    const fallbackSender = params.fallbackSenderId
      ? normalizeArkeselSenderId(params.fallbackSenderId)
      : '';
    const isUnregisteredError =
      isArkeselSenderUnregisteredError(parsed?.message, parsed);

    // Safe single retry when a custom church Sender ID is not yet registered on Arkesel
    if (
      isUnregisteredError &&
      fallbackSender &&
      fallbackSender !== sender &&
      resp.status >= 400 &&
      resp.status < 500
    ) {
      const retryResult = await sendResoldArkeselSms({
        ...params,
        senderId: fallbackSender,
        fallbackSenderId: undefined,
      });
      if (retryResult.outcome === 'sent') {
        return {
          ...retryResult,
          senderId: fallbackSender,
          requestedSenderId: sender,
          usedFallbackSenderId: true,
        };
      }
      return retryResult;
    }

    // Definite rejections: auth, balance, forbidden, validation, rate limit
    if (
      resp.status === 401 ||
      resp.status === 402 ||
      resp.status === 403 ||
      resp.status === 422 ||
      resp.status === 429
    ) {
      return {
        outcome: 'failed',
        httpStatus: resp.status,
        errorCode: isUnregisteredError
          ? 'ARKESEL_SENDER_UNREGISTERED'
          : `ARKESEL_HTTP_${resp.status}`,
        errorMessage:
          typeof parsed?.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : `Arkesel rejected the SMS request (HTTP ${resp.status}).`,
        providerResponse: parsed,
        sandbox,
      };
    }

    // Server errors or unexpected gateway statuses -> ambiguous (do not refund or retry)
    if (resp.status >= 500) {
      return {
        outcome: 'unknown',
        httpStatus: resp.status,
        errorCode: `ARKESEL_HTTP_${resp.status}`,
        errorMessage:
          typeof parsed?.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : `Arkesel returned HTTP ${resp.status}. Delivery status is unknown.`,
        providerResponse: parsed,
        sandbox,
      };
    }

    // Other 4xx responses are treated as definite client rejections
    if (resp.status >= 400 && resp.status < 500) {
      return {
        outcome: 'failed',
        httpStatus: resp.status,
        errorCode: `ARKESEL_HTTP_${resp.status}`,
        errorMessage:
          typeof parsed?.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : `Arkesel rejected the SMS request (HTTP ${resp.status}).`,
        providerResponse: parsed,
        sandbox,
      };
    }

    // Malformed or unclear 2xx response -> unknown (never assume sent or failed)
    if (!parsed || typeof parsed !== 'object') {
      return {
        outcome: 'unknown',
        httpStatus: resp.status,
        errorCode: 'ARKESEL_INVALID_RESPONSE',
        errorMessage: 'Arkesel returned an unreadable response. Delivery status is unknown.',
        providerResponse: null,
        sandbox,
      };
    }

    const statusStr = String(parsed.status || '').trim().toLowerCase();
    if (statusStr === 'error' || statusStr === 'failed') {
      return {
        outcome: 'failed',
        httpStatus: resp.status,
        errorCode: 'ARKESEL_REJECTED',
        errorMessage:
          typeof parsed.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : 'Arkesel rejected the message.',
        providerResponse: parsed,
        sandbox,
      };
    }

    if (statusStr !== 'success' || !Array.isArray(parsed.data)) {
      return {
        outcome: 'unknown',
        httpStatus: resp.status,
        errorCode: 'ARKESEL_UNCLEAR_RESPONSE',
        errorMessage: 'Arkesel returned an unclear status payload. Delivery status is unknown.',
        providerResponse: parsed,
        sandbox,
      };
    }

    // Locate the recipient entry — a rejected number has no id -> treat as failed
    const targetDigits = stripPhoneDigits(normalizedRecipient);
    const matching = parsed.data.find((entry: any) => {
      if (!entry || typeof entry !== 'object') return false;
      const entryDigits = stripPhoneDigits(entry.recipient);
      return entryDigits === targetDigits || entryDigits.endsWith(targetDigits.slice(-9));
    });

    const messageId =
      matching && typeof matching.id === 'string'
        ? matching.id.trim()
        : matching && typeof matching.id === 'number'
        ? String(matching.id)
        : '';

    if (!matching || !messageId) {
      return {
        outcome: 'failed',
        httpStatus: resp.status,
        errorCode: 'ARKESEL_RECIPIENT_REJECTED',
        errorMessage: 'Arkesel did not return a message ID for the recipient.',
        providerResponse: parsed,
        sandbox,
      };
    }

    return {
      outcome: 'sent',
      arkeselMessageId: messageId,
      httpStatus: resp.status,
      providerResponse: parsed,
      sandbox,
    };
  } catch (err: any) {
    const isAbort = err?.name === 'AbortError';
    return {
      outcome: 'unknown',
      errorCode: isAbort ? 'ARKESEL_TIMEOUT' : 'ARKESEL_NETWORK_ERROR',
      errorMessage: isAbort
        ? 'Arkesel request timed out. Delivery status is unknown — awaiting admin check.'
        : err?.message || 'Network error reaching Arkesel. Delivery status is unknown.',
      providerResponse: null,
      sandbox,
    };
  } finally {
    clearTimeout(timer);
  }
}
