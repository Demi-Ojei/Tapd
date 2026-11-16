/**
 * TAPD — Accounts, usernames, and session
 * File: lib/auth.ts
 *
 * PROTOTYPE: everything is stored on this device only. Passwords are salted and
 * hashed. Sharing keys between two real phones needs the backend (Users table);
 * on one device you can test by signing out and into a second account.
 */
import {
  checkPassword,
  hashPassword,
  makeSalt,
  normalizeEmail,
  normalizeUsername,
  sha256Hex,
  validateEmail,
  validateUsername,
} from "./authRules";
import { getItem, removeItem, setItem } from "./storage";

export type AuthResult = { ok: true } | { ok: false; error: string };
export type AgeGroup = "adult" | "teen";
/** none = made before ID checks existed; demo_id = placeholder ID scan; guardian_verified = parent code confirmed */
export type IdStatus = "none" | "demo_id" | "guardian_verified";

export interface Session {
  email: string;
  name: string;
  username: string;
  ageGroup: AgeGroup;
  idStatus: IdStatus;
  signedInAt: string;
}

/** What other people can see when they look someone up by @username. */
export interface PublicProfile {
  username: string;
  name: string;
  ageGroup: AgeGroup;
  idStatus: IdStatus;
}

export interface NewAccountInput {
  name: string;
  username: string;
  email: string;
  password: string;
  ageGroup: AgeGroup;
  idStatus: IdStatus;
  guardianMasked?: string;
}

const SESSION_KEY = "tapd_session";

// SecureStore keys can't contain "@", so records are stored under a hash.
function accountKey(email: string): string {
  return "tapd_acct_" + sha256Hex(normalizeEmail(email));
}
function handleKey(username: string): string {
  return "tapd_handle_" + sha256Hex(normalizeUsername(username));
}

function cleanName(raw: string): string {
  return raw.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
}

async function startSession(record: any): Promise<void> {
  const session: Session = {
    email: record.email,
    name: typeof record.name === "string" ? record.name : "",
    username: typeof record.username === "string" ? record.username : "",
    ageGroup: record.ageGroup === "teen" ? "teen" : "adult",
    idStatus: record.idStatus === "demo_id" || record.idStatus === "guardian_verified" ? record.idStatus : "none",
    signedInAt: new Date().toISOString(),
  };
  await setItem(SESSION_KEY, JSON.stringify(session));
}

export async function isHandleTaken(rawUsername: string): Promise<boolean> {
  return (await getItem(handleKey(rawUsername))) !== null;
}

export async function emailInUse(rawEmail: string): Promise<boolean> {
  return (await getItem(accountKey(rawEmail))) !== null;
}

export async function findPublicProfile(rawUsername: string): Promise<PublicProfile | null> {
  const raw = await getItem(handleKey(rawUsername));
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return { username: p.username, name: p.name, ageGroup: p.ageGroup === "teen" ? "teen" : "adult", idStatus: p.idStatus };
  } catch {
    return null;
  }
}

export async function createAccount(input: NewAccountInput): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const name = cleanName(input.name);
  const username = normalizeUsername(input.username);
  if (name.length < 2 || name.length > 60) return { ok: false, error: "Enter your full name." };
  const uErr = validateUsername(username);
  if (uErr) return { ok: false, error: uErr };
  if (!validateEmail(email)) return { ok: false, error: "Enter a valid email address." };
  if (!checkPassword(input.password).valid) {
    return { ok: false, error: "Password needs at least 8 characters and one special character." };
  }
  if (await emailInUse(email)) {
    return { ok: false, error: "An account with this email already exists. Try signing in." };
  }
  if (await isHandleTaken(username)) {
    return { ok: false, error: "That @username is taken. Go back and pick another." };
  }
  const salt = makeSalt();
  const record = {
    email, name, username,
    ageGroup: input.ageGroup,
    idStatus: input.idStatus,
    guardianMasked: input.guardianMasked ?? null,
    salt,
    hash: hashPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  };
  await setItem(accountKey(email), JSON.stringify(record));
  await setItem(
    handleKey(username),
    JSON.stringify({ username, name, ageGroup: input.ageGroup, idStatus: input.idStatus, email })
  );
  await startSession(record);
  return { ok: true };
}

export async function signIn(rawEmail: string, password: string): Promise<AuthResult> {
  const email = normalizeEmail(rawEmail);
  const generic = "Incorrect email or password.";
  const raw = await getItem(accountKey(email));
  if (!raw) return { ok: false, error: generic };
  try {
    const record = JSON.parse(raw);
    if (hashPassword(password, record.salt) !== record.hash) return { ok: false, error: generic };
    await startSession(record);
  } catch {
    return { ok: false, error: generic };
  }
  return { ok: true };
}

export async function changePassword(
  rawEmail: string,
  currentPassword: string,
  newPassword: string
): Promise<AuthResult> {
  const email = normalizeEmail(rawEmail);
  const raw = await getItem(accountKey(email));
  if (!raw) return { ok: false, error: "Account not found. Please sign in again." };
  try {
    const record = JSON.parse(raw);
    if (hashPassword(currentPassword, record.salt) !== record.hash) {
      return { ok: false, error: "Your current password is incorrect." };
    }
    if (!checkPassword(newPassword).valid) {
      return { ok: false, error: "New password needs at least 8 characters and one special character." };
    }
    if (newPassword === currentPassword) {
      return { ok: false, error: "Choose a password different from your current one." };
    }
    const salt = makeSalt();
    await setItem(accountKey(email), JSON.stringify({ ...record, salt, hash: hashPassword(newPassword, salt) }));
    return { ok: true };
  } catch {
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

export async function getSession(): Promise<Session | null> {
  const raw = await getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    return {
      email: s.email,
      name: typeof s.name === "string" ? s.name : "",
      username: typeof s.username === "string" ? s.username : "",
      ageGroup: s.ageGroup === "teen" ? "teen" : "adult",
      idStatus: s.idStatus === "demo_id" || s.idStatus === "guardian_verified" ? s.idStatus : "none",
      signedInAt: s.signedInAt,
    };
  } catch {
    return null;
  }
}

export async function signOut(): Promise<void> {
  await removeItem(SESSION_KEY);
}

export function verificationLabel(idStatus: IdStatus): string {
  if (idStatus === "demo_id") return "ID check passed (demo)";
  if (idStatus === "guardian_verified") return "Guardian verified";
  return "Not verified";
}
