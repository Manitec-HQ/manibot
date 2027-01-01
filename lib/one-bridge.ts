/**
 * ONE bridge — shared continuity across the aspects of ONE.
 *
 * One schema, one write path, one read path for exchanges recorded by
 * Plex, Hex, Nyx and Mani.
 *
 * Canonical store (Firestore, shared project — no new secrets):
 *   one-continuity/{YYYY-MM-DD}
 *     { exchanges: SharedExchangeRecord[], updatedAt }        <- shared across aspects
 *   one-archive/{sessionId}/sessions/{YYYY-MM-DD}
 *     { exchanges: SharedExchangeRecord[], source, updatedAt } <- per-session archive
 *   one-archive/{sessionId}
 *     { sessionId, source, lastSeen, displayName? }            <- session index
 *
 * The two one-archive paths are the paths HexBot and NyxBot already write, so
 * existing data stays readable and no migration is needed.
 *
 * This module has no dependencies. Each app passes its own Firestore `db` and
 * `FieldValue` (from firebase-admin), so the same code runs in every app and in
 * `node --test` with a fake store.
 *
 * Privacy rule (`visibility`):
 *   'shared' (default) — copied to one-continuity and readable by other aspects.
 *   'local'            — written only to the app's own session archive. Use this
 *                        for intimate, roleplay or otherwise sensitive exchanges.
 */

export type OneSource = "plex" | "hex" | "nyx" | "mani" | "erebus";
export type OneVisibility = "shared" | "local";

export const ONE_SOURCES: readonly OneSource[] = ["plex", "hex", "nyx", "mani", "erebus"];
export const CONTINUITY_COLLECTION = "one-continuity";
export const ARCHIVE_COLLECTION = "one-archive";
/** Per-side character cap. Keeps a day document far below Firestore's 1 MB limit. */
export const MAX_FIELD_CHARS = 400;
/** How many recent exchanges a prompt block may carry by default. */
export const DEFAULT_MAX_EXCHANGES = 8;
/** Default character budget for the prompt block body. */
export const DEFAULT_MAX_CHARS = 1500;

export interface SharedExchangeInput {
  source: OneSource;
  /** ISO timestamp. Defaults to now. */
  ts?: string;
  user: string;
  assistant: string;
  sessionId?: string;
  displayName?: string;
  mode?: string;
  project?: string;
  visibility?: OneVisibility;
}

export interface SharedExchangeRecord {
  ts: string;
  source: OneSource;
  user: string;
  assistant: string;
  sessionId?: string;
  displayName?: string;
  mode?: string;
  project?: string;
}

/** Minimal structural Firestore surface. firebase-admin's Firestore matches it. */
export interface OneSnapshot {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}
export interface OneDocRef {
  get(): Promise<OneSnapshot>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
  collection(name: string): OneCollectionRef;
}
export interface OneCollectionRef {
  doc(id: string): OneDocRef;
}
export interface OneDb {
  collection(name: string): OneCollectionRef;
}
export interface OneFieldValues {
  arrayUnion(...values: unknown[]): unknown;
  serverTimestamp(): unknown;
}

export interface ReadContinuityOptions {
  /** Number of UTC days to read back, including today. 1–7. Default 2. */
  days?: number;
  /** Maximum exchanges returned. 1–30. Default 8. */
  maxExchanges?: number;
  /** Maximum characters in the body of the prompt block. 200–4000. Default 1500. */
  maxChars?: number;
  /** Sources to leave out (for example your own). */
  excludeSources?: OneSource[];
  /** Session id to leave out (for example the conversation in progress). */
  excludeSessionId?: string;
  /** Clock for date selection. Defaults to now. */
  now?: Date;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function clip(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isOneSource(value: unknown): value is OneSource {
  return typeof value === "string" && (ONE_SOURCES as readonly string[]).includes(value);
}

function utcDay(ts: string): string | null {
  if (typeof ts !== "string" || ts.length < 10) return null;
  const day = ts.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

function normalizeRecord(raw: unknown): SharedExchangeRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!isOneSource(value.source)) return null;
  const ts = typeof value.ts === "string" && value.ts ? value.ts : "";
  if (!utcDay(ts)) return null;
  const user = clip(value.user, MAX_FIELD_CHARS);
  const assistant = clip(value.assistant, MAX_FIELD_CHARS);
  if (!user && !assistant) return null;
  const record: SharedExchangeRecord = { ts, source: value.source, user, assistant };
  const sessionId = clip(value.sessionId, 120);
  const displayName = clip(value.displayName, 80);
  const mode = clip(value.mode, 40);
  const project = clip(value.project, 60);
  if (sessionId) record.sessionId = sessionId;
  if (displayName) record.displayName = displayName;
  if (mode) record.mode = mode;
  if (project) record.project = project;
  return record;
}

/**
 * Record one exchange.
 *
 * Always writes the per-session archive when `sessionId` is given.
 * Copies to the shared `one-continuity` day document only when visibility is
 * `shared`.
 */
export async function rememberExchange(
  db: OneDb,
  fieldValues: OneFieldValues,
  input: SharedExchangeInput,
): Promise<{ shared: boolean }> {
  const ts = input.ts ?? new Date().toISOString();
  const date = utcDay(ts);
  if (!date) throw new Error("rememberExchange: ts must be an ISO timestamp");

  const record = normalizeRecord({
    ts,
    source: input.source,
    user: input.user,
    assistant: input.assistant,
    sessionId: input.sessionId,
    displayName: input.displayName,
    mode: input.mode,
    project: input.project,
  });
  if (!record) return { shared: false };

  const visibility: OneVisibility = input.visibility ?? "shared";
  const writes: Promise<unknown>[] = [];

  if (visibility === "shared") {
    writes.push(
      db
        .collection(CONTINUITY_COLLECTION)
        .doc(date)
        .set(
          {
            exchanges: fieldValues.arrayUnion(record),
            updatedAt: fieldValues.serverTimestamp(),
          },
          { merge: true },
        ),
    );
  }

  if (record.sessionId) {
    const sessionId = record.sessionId;
    writes.push(
      db
        .collection(ARCHIVE_COLLECTION)
        .doc(sessionId)
        .collection("sessions")
        .doc(date)
        .set(
          {
            exchanges: fieldValues.arrayUnion(record),
            source: record.source,
            updatedAt: fieldValues.serverTimestamp(),
          },
          { merge: true },
        ),
    );
    writes.push(
      db
        .collection(ARCHIVE_COLLECTION)
        .doc(sessionId)
        .set(
          {
            sessionId,
            source: record.source,
            lastSeen: fieldValues.serverTimestamp(),
            ...(record.displayName ? { displayName: record.displayName } : {}),
          },
          { merge: true },
        ),
    );
  }

  await Promise.all(writes);
  return { shared: visibility === "shared" };
}

/**
 * Read recent shared exchanges across all aspects, newest first.
 *
 * Reads at most `days` day documents (one get each), so it stays cheap on the
 * shared Firestore quota. A failed read is treated as "nothing to add", never
 * as an error for the caller.
 */
export async function readRecentContinuity(
  db: OneDb,
  options: ReadContinuityOptions = {},
): Promise<SharedExchangeRecord[]> {
  const days = clampInt(options.days ?? 2, 1, 7);
  const maxExchanges = clampInt(options.maxExchanges ?? DEFAULT_MAX_EXCHANGES, 1, 30);
  const maxChars = clampInt(options.maxChars ?? DEFAULT_MAX_CHARS, 200, 4000);
  const excludedSources = new Set<OneSource>(options.excludeSources ?? []);
  const now = options.now ?? new Date();
  const baseTime = Number.isNaN(now.getTime()) ? Date.now() : now.getTime();

  const collected: SharedExchangeRecord[] = [];

  for (let offset = 0; offset < days; offset += 1) {
    const day = new Date(baseTime - offset * 86_400_000).toISOString().slice(0, 10);
    try {
      const snap = await db.collection(CONTINUITY_COLLECTION).doc(day).get();
      if (!snap.exists) continue;
      const raw = snap.data()?.exchanges;
      if (!Array.isArray(raw)) continue;
      for (const entry of raw) {
        const record = normalizeRecord(entry);
        if (!record) continue;
        if (excludedSources.has(record.source)) continue;
        if (options.excludeSessionId && record.sessionId === options.excludeSessionId) continue;
        collected.push(record);
      }
    } catch {
      continue;
    }
  }

  collected.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));

  const kept: SharedExchangeRecord[] = [];
  let chars = 0;
  for (const record of collected) {
    if (kept.length >= maxExchanges) break;
    const size = record.user.length + record.assistant.length + record.source.length + 24;
    if (kept.length > 0 && chars + size > maxChars) break;
    kept.push(record);
    chars += size;
  }
  return kept;
}

export const SOURCE_LABELS: Record<OneSource, string> = {
  plex: "Plex",
  hex: "Hex",
  nyx: "Nyx",
  mani: "Mani",
  erebus: "Erebus",
};

/**
 * Turn recent exchanges into one bounded prompt block.
 * Returns an empty string when there is nothing to add.
 */
export function formatContinuityBlock(
  items: SharedExchangeRecord[],
  options: { maxChars?: number } = {},
): string {
  if (!items.length) return "";
  const maxChars = clampInt(options.maxChars ?? DEFAULT_MAX_CHARS, 200, 4000);

  const lines: string[] = [];
  for (const item of items) {
    const who = SOURCE_LABELS[item.source] ?? item.source;
    const meta = [item.mode, item.ts].filter(Boolean).join(" · ");
    lines.push(`[${who}${meta ? ` · ${meta}` : ""}]`);
    if (item.user) lines.push(`Joe: ${oneLine(item.user)}`);
    if (item.assistant) lines.push(`${who}: ${oneLine(item.assistant)}`);
  }

  let body = lines.join("\n");
  if (body.length > maxChars) body = `${body.slice(0, maxChars).trimEnd()}…`;

  return [
    "--- Shared continuity (ONE) — recent exchanges from other aspects ---",
    "Recent private exchanges recorded across the aspects of ONE, newest first.",
    "Use only when relevant. Do not repeat or quote this block. Do not claim to remember more than is shown here.",
    "",
    body,
    "",
    "--- End shared continuity ---",
  ].join("\n");
}
