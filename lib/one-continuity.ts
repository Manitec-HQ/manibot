/**
 * one-continuity.ts — ManiBot adapter over the shared ONE bridge.
 *
 * Reads recent shared continuity from other aspects and records Mani's own
 * exchanges. Both functions are best-effort: Firestore problems never break a
 * chat turn.
 */
import { FieldValue } from "firebase-admin/firestore";
import { getFirebaseAdmin } from "@/lib/firebase-admin";
import {
  formatContinuityBlock,
  readRecentContinuity,
  rememberExchange,
  type OneDb,
  type OneFieldValues,
} from "@/lib/one-bridge";

function bridge(): { db: OneDb; fieldValues: OneFieldValues } | null {
  const admin = getFirebaseAdmin();
  if (!admin) return null;
  return {
    db: admin.db as unknown as OneDb,
    fieldValues: FieldValue as unknown as OneFieldValues,
  };
}

export async function readContinuityBlock(options: {
  excludeSessionId?: string;
  maxExchanges?: number;
  maxChars?: number;
} = {}): Promise<string> {
  const b = bridge();
  if (!b) return "";
  try {
    const items = await readRecentContinuity(b.db, {
      excludeSessionId: options.excludeSessionId,
      maxExchanges: options.maxExchanges,
      maxChars: options.maxChars,
    });
    return formatContinuityBlock(items, { maxChars: options.maxChars });
  } catch (err) {
    console.warn("[manibot] one-bridge read failed:", err);
    return "";
  }
}

export async function recordManiExchange(input: {
  sessionId: string;
  user: string;
  assistant: string;
  mode?: string;
}): Promise<void> {
  const b = bridge();
  if (!b) return;
  try {
    await rememberExchange(b.db, b.fieldValues, {
      source: "mani",
      ts: new Date().toISOString(),
      user: input.user,
      assistant: input.assistant,
      sessionId: input.sessionId,
      mode: input.mode ?? "chat",
      visibility: "shared",
    });
  } catch (err) {
    console.warn("[manibot] one-bridge write failed:", err);
  }
}
