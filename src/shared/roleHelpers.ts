// src/shared/roleHelpers.ts
// Pure, browser-safe role and designation helpers shared by server and client code.
// Never import Node-only modules (jsonwebtoken, crypto, etc.) here.

/**
 * Matches an explicit Senior Pastor church portfolio / designation.
 * Excludes regular 'Pastor', 'Associate Pastor', 'Youth Pastor', etc.
 */
export function isSeniorPastorDesignation(designation?: string | null): boolean {
  const clean = String(designation || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!clean) return false;
  return /\bsenior pastor\b/i.test(clean);
}

/**
 * True only when the verified account has the 'pastor' base role AND
 * carries the 'Senior Pastor' portfolio designation.
 */
export function isSeniorPastorUser(
  user?: { role?: string | null; designation?: string | null; is_creator?: boolean } | null
): boolean {
  if (!user) return false;
  return user.role === 'pastor' && isSeniorPastorDesignation(user.designation);
}
