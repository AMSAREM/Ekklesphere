import { normalizeMemberStatus } from './memberStatus';

export type DuplicateMatchField = 'phone' | 'member_id' | 'email' | 'name';
export type DuplicateSeverity = 'exact' | 'possible';

export interface DuplicateCandidateRecord {
  id: string;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  preferredName?: string | null;
  fullName?: string | null;
  phoneE164?: string | null;
  phoneNumber?: string | null;
  phone?: string | null;
  email?: string | null;
  memberId?: string | null;
  groupName?: string | null;
  homeCellGroup?: string | null;
  status?: string | null;
}

export interface DuplicateCheckInput {
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  phone?: string | null;
  phoneE164?: string | null;
  phoneNumber?: string | null;
  email?: string | null;
  memberId?: string | null;
}

export interface DuplicateSummary {
  id: string;
  fullName: string;
  status: string;
  isVisitor: boolean;
  phone: string;
  email: string;
  memberId: string;
  groupName: string;
}

export interface DuplicateMatchResult {
  isDuplicate: boolean;
  severity: DuplicateSeverity | null;
  matchedBy: DuplicateMatchField | null;
  isVisitor: boolean;
  message: string;
  match: DuplicateSummary | null;
  rawRecord: DuplicateCandidateRecord | null;
}

const NO_MATCH: DuplicateMatchResult = {
  isDuplicate: false,
  severity: null,
  matchedBy: null,
  isVisitor: false,
  message: '',
  match: null,
  rawRecord: null,
};

export function normalizeComparablePhone(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00') && digits.length > 4) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0') && digits.length === 10) {
    return `+233${digits.slice(1)}`;
  }
  if (digits.startsWith('233') && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.length === 9) {
    return `+233${digits}`;
  }
  return `+${digits}`;
}

export function getPhoneMatchKey(raw?: string | null): string {
  const normalized = normalizeComparablePhone(raw);
  if (!normalized) return '';
  const digits = normalized.replace(/\D/g, '');
  if (digits.length < 7) return '';
  // Compare last 9 significant digits when full international/local numbers are provided
  // so 0241234567, 241234567, 233241234567, and +233241234567 match reliably.
  if (digits.length >= 9) {
    return digits.slice(-9);
  }
  return digits;
}

export function normalizeComparableEmail(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function normalizeComparableMemberId(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function normalizeComparableName(
  firstName?: string | null,
  lastName?: string | null,
  fullName?: string | null
): string {
  const combined =
    [firstName, lastName]
      .map((part) => (part || '').trim())
      .filter(Boolean)
      .join(' ') || (fullName || '').trim();
  return combined
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCandidateFullName(rec: DuplicateCandidateRecord): string {
  const parts = [rec.firstName, rec.lastName]
    .map((p) => (p || '').trim())
    .filter(Boolean);
  if (parts.length > 0) return parts.join(' ');
  return (rec.fullName || rec.preferredName || 'Existing Record').trim();
}

function buildSummary(rec: DuplicateCandidateRecord): DuplicateSummary {
  const status = normalizeMemberStatus(rec.status);
  const phone = (rec.phoneE164 || rec.phoneNumber || rec.phone || '').trim();
  return {
    id: String(rec.id),
    fullName: getCandidateFullName(rec),
    status,
    isVisitor: status === 'visitor',
    phone,
    email: (rec.email || '').trim(),
    memberId: (rec.memberId || '').trim(),
    groupName: (rec.groupName || rec.homeCellGroup || '').trim(),
  };
}

function buildMatchMessage(
  summary: DuplicateSummary,
  matchedBy: DuplicateMatchField,
  context: 'member' | 'visitor'
): string {
  const roleLabel = summary.isVisitor ? 'visitor' : 'member';
  const groupSuffix = summary.groupName && !summary.isVisitor ? ` (${summary.groupName})` : '';

  if (matchedBy === 'phone') {
    if (context === 'visitor' && !summary.isVisitor) {
      return `${summary.fullName}${groupSuffix} is already registered as a church member with phone number ${summary.phone}.`;
    }
    return `A ${roleLabel} with phone number ${summary.phone || 'entered'} already exists: ${summary.fullName}${groupSuffix}.`;
  }
  if (matchedBy === 'email') {
    if (context === 'visitor' && !summary.isVisitor) {
      return `${summary.fullName}${groupSuffix} is already registered as a church member with email ${summary.email}.`;
    }
    return `A ${roleLabel} with email ${summary.email} already exists: ${summary.fullName}${groupSuffix}.`;
  }
  if (matchedBy === 'member_id') {
    return `Membership ID ${summary.memberId} is already assigned to ${summary.fullName}${groupSuffix}.`;
  }
  return `A ${roleLabel} named ${summary.fullName}${groupSuffix} already exists in the directory.`;
}

export function findExistingMemberDuplicate(
  candidates: readonly DuplicateCandidateRecord[],
  input: DuplicateCheckInput,
  options?: {
    excludeId?: string | null;
    context?: 'member' | 'visitor';
  }
): DuplicateMatchResult {
  const excludeId = options?.excludeId ? String(options.excludeId).trim() : '';
  const context = options?.context || 'member';

  const inputPhoneRaw = input.phoneE164 || input.phoneNumber || input.phone || '';
  const inputPhoneKey = getPhoneMatchKey(inputPhoneRaw);
  const inputEmail = normalizeComparableEmail(input.email);
  const inputMemberId = normalizeComparableMemberId(input.memberId);
  const inputName = normalizeComparableName(input.firstName, input.lastName, input.fullName);
  const hasFullName = inputName.includes(' ') && inputName.length >= 5;

  let possibleNameMatch: { rec: DuplicateCandidateRecord; summary: DuplicateSummary } | null = null;

  for (const rec of candidates) {
    if (!rec || !rec.id) continue;
    if (excludeId && String(rec.id) === excludeId) continue;

    // 1. Phone match (highest priority exact duplicate)
    if (inputPhoneKey) {
      const candidatePhoneRaw = rec.phoneE164 || rec.phoneNumber || rec.phone || '';
      const candidatePhoneKey = getPhoneMatchKey(candidatePhoneRaw);
      if (candidatePhoneKey && candidatePhoneKey === inputPhoneKey) {
        const summary = buildSummary(rec);
        return {
          isDuplicate: true,
          severity: 'exact',
          matchedBy: 'phone',
          isVisitor: summary.isVisitor,
          message: buildMatchMessage(summary, 'phone', context),
          match: summary,
          rawRecord: rec,
        };
      }
    }

    // 2. Membership Card ID match
    if (inputMemberId) {
      const candidateMemberId = normalizeComparableMemberId(rec.memberId);
      if (candidateMemberId && candidateMemberId === inputMemberId) {
        const summary = buildSummary(rec);
        return {
          isDuplicate: true,
          severity: 'exact',
          matchedBy: 'member_id',
          isVisitor: summary.isVisitor,
          message: buildMatchMessage(summary, 'member_id', context),
          match: summary,
          rawRecord: rec,
        };
      }
    }

    // 3. Email match
    if (inputEmail) {
      const candidateEmail = normalizeComparableEmail(rec.email);
      if (candidateEmail && candidateEmail === inputEmail) {
        const summary = buildSummary(rec);
        return {
          isDuplicate: true,
          severity: 'exact',
          matchedBy: 'email',
          isVisitor: summary.isVisitor,
          message: buildMatchMessage(summary, 'email', context),
          match: summary,
          rawRecord: rec,
        };
      }
    }

    // 4. Full name match (soft warning for possible duplicate)
    if (hasFullName && !possibleNameMatch) {
      const candidateName = normalizeComparableName(
        rec.firstName,
        rec.lastName,
        rec.fullName || rec.preferredName
      );
      if (candidateName && candidateName === inputName) {
        possibleNameMatch = { rec, summary: buildSummary(rec) };
      }
    }
  }

  if (possibleNameMatch) {
    return {
      isDuplicate: true,
      severity: 'possible',
      matchedBy: 'name',
      isVisitor: possibleNameMatch.summary.isVisitor,
      message: buildMatchMessage(possibleNameMatch.summary, 'name', context),
      match: possibleNameMatch.summary,
      rawRecord: possibleNameMatch.rec,
    };
  }

  return NO_MATCH;
}
