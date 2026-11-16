/**
 * TAPD — Sharing a room key with another Tapd account by @username
 *
 * PROTOTYPE: shares live on this device. Lookups are exact match only (no
 * browsing or partial search) and rate limited, so nobody can list accounts.
 * The real version moves to the backend: Users + Shares tables, same rules.
 * Only verified adults can send keys. Teens can receive them.
 */
import { findPublicProfile, type PublicProfile, type Session } from "./auth";
import { normalizeUsername, makeSalt, sha256Hex, validateUsername } from "./authRules";
import { getItem, removeItem, setItem } from "./storage";
import type { StoredRoomKey } from "./secureKeyStore";

export interface Share {
  id: string;
  fromUsername: string;
  fromName: string;
  toUsername: string;
  toName: string;
  toAgeGroup: "adult" | "teen";
  key: StoredRoomKey;
  sentAt: string;
}

export type ShareResult<T> = { ok: true; value: T } | { ok: false; error: string };

// ── Lookup rate limit: 10 lookups per minute ─────────────────────────────────
const lookups: number[] = [];
function lookupAllowed(): boolean {
  const now = Date.now();
  while (lookups.length && now - lookups[0] > 60_000) lookups.shift();
  if (lookups.length >= 10) return false;
  lookups.push(now);
  return true;
}

const inKey = (u: string) => "tapd_in_" + sha256Hex(normalizeUsername(u));
const outKey = (u: string) => "tapd_out_" + sha256Hex(normalizeUsername(u));
const shareKey = (id: string) => "tapd_share_" + id;

async function readIds(key: string): Promise<string[]> {
  const raw = await getItem(key);
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function loadShares(ids: string[]): Promise<Share[]> {
  const out: Share[] = [];
  for (const id of ids) {
    const raw = await getItem(shareKey(id));
    if (!raw) continue;
    try {
      out.push(JSON.parse(raw) as Share);
    } catch {}
  }
  return out;
}

function canShare(session: Session): string | null {
  if (!session.username || session.idStatus === "none") {
    return "Sharing needs a verified account with an @username. Sign out and create a new account.";
  }
  if (session.ageGroup !== "adult") {
    return "Only verified adults can share keys. Ask a parent or guardian to share theirs.";
  }
  return null;
}

export function sharingBlockedReason(session: Session): string | null {
  return canShare(session);
}

export async function lookupUser(session: Session, rawUsername: string): Promise<ShareResult<PublicProfile>> {
  const blocked = canShare(session);
  if (blocked) return { ok: false, error: blocked };
  const err = validateUsername(rawUsername);
  if (err) return { ok: false, error: err };
  if (!lookupAllowed()) return { ok: false, error: "Too many searches. Wait a minute and try again." };
  const username = normalizeUsername(rawUsername);
  if (username === normalizeUsername(session.username)) return { ok: false, error: "That's you. Search for someone else." };
  const profile = await findPublicProfile(username);
  if (!profile) return { ok: false, error: `No Tapd account found for @${username}.` };
  return { ok: true, value: profile };
}

function sameKey(a: StoredRoomKey, b: StoredRoomKey): boolean {
  return a.hotelName === b.hotelName && a.roomNumber === b.roomNumber && a.checkIn === b.checkIn;
}

export async function sendKey(session: Session, to: PublicProfile, key: StoredRoomKey): Promise<ShareResult<Share>> {
  const blocked = canShare(session);
  if (blocked) return { ok: false, error: blocked };
  if (normalizeUsername(to.username) === normalizeUsername(session.username)) {
    return { ok: false, error: "You can't share a key with yourself." };
  }
  const sent = await getSent(session.username);
  if (sent.some((s) => s.toUsername === to.username && sameKey(s.key, key))) {
    return { ok: false, error: `You already shared this key with @${to.username}.` };
  }
  const share: Share = {
    id: makeSalt().slice(0, 16),
    fromUsername: session.username,
    fromName: session.name,
    toUsername: to.username,
    toName: to.name,
    toAgeGroup: to.ageGroup,
    key,
    sentAt: new Date().toISOString(),
  };
  await setItem(shareKey(share.id), JSON.stringify(share));
  await setItem(inKey(to.username), JSON.stringify([...(await readIds(inKey(to.username))), share.id]));
  await setItem(outKey(session.username), JSON.stringify([...(await readIds(outKey(session.username))), share.id]));
  return { ok: true, value: share };
}

/** Keys other people shared with this user (expired ones are hidden). */
export async function getReceived(username: string): Promise<Share[]> {
  if (!username) return [];
  const all = await loadShares(await readIds(inKey(username)));
  const now = Date.now();
  return all.filter((s) => new Date(s.key.expiresAt).getTime() > now);
}

/** Keys this user shared with others. */
export async function getSent(username: string): Promise<Share[]> {
  if (!username) return [];
  return loadShares(await readIds(outKey(username)));
}

/** The sender can take a key back at any time. */
export async function removeShare(session: Session, id: string): Promise<boolean> {
  const raw = await getItem(shareKey(id));
  if (!raw) return false;
  let share: Share;
  try {
    share = JSON.parse(raw) as Share;
  } catch {
    return false;
  }
  if (normalizeUsername(share.fromUsername) !== normalizeUsername(session.username)) return false;
  await removeItem(shareKey(id));
  const inIds = (await readIds(inKey(share.toUsername))).filter((x) => x !== id);
  const outIds = (await readIds(outKey(session.username))).filter((x) => x !== id);
  await setItem(inKey(share.toUsername), JSON.stringify(inIds));
  await setItem(outKey(session.username), JSON.stringify(outIds));
  return true;
}
