/**
 * one-owner.ts — owner check for ManiBot's shared ONE continuity.
 *
 * ManiBot has one shared gate password, so the server cannot tell Joe from
 * another visitor. An optional second password, MANIBOT_OWNER_PASSWORD, marks
 * a login as the owner. Only owner chats read or write one-continuity.
 * If the variable is missing, or equals GATE_PASSWORD, nobody is owner and
 * every chat stays local.
 */

export const AUTH_COOKIE = "manibot_auth";

/** The owner password, or null when it is missing or not distinct from the gate. */
export function ownerPassword(): string | null {
  const owner = process.env.MANIBOT_OWNER_PASSWORD?.trim();
  if (!owner) return null;
  if (process.env.GATE_PASSWORD && owner === process.env.GATE_PASSWORD) return null;
  return owner;
}

/** True only when the auth cookie holds the distinct owner password. */
export function isOwnerAuth(cookieValue: string | undefined | null): boolean {
  const owner = ownerPassword();
  return !!owner && !!cookieValue && cookieValue === owner;
}
