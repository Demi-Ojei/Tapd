/**
 * TAPD — Sign up in progress (kept in memory only, never saved to the device)
 *
 * Step 1 (account screen) stores the details here. Step 2 (verify screen)
 * checks age, then creates the account. The password is never put in a URL.
 *
 * DEMO NOTE: the guardian code is not actually sent anywhere yet. The verify
 * screen shows it on screen so you can test. Replace startGuardianCheck with
 * a backend call that texts or emails the code (e.g. Twilio / SendGrid).
 */
import { makeCode, type GuardianContact } from "./authRules";

export interface PendingSignup {
  name: string;
  username: string;
  email: string;
  password: string;
}

let pending: PendingSignup | null = null;

export function setPending(p: PendingSignup): void {
  pending = p;
}
export function getPending(): PendingSignup | null {
  return pending;
}
export function clearPending(): void {
  pending = null;
}

// ── Guardian code check ───────────────────────────────────────────────────────

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;

interface GuardianCheck {
  contact: GuardianContact;
  code: string;
  expiresAt: number;
  attempts: number;
}
let check: GuardianCheck | null = null;

/** Starts (or restarts) a check. Returns the code so the demo can display it. */
export function startGuardianCheck(contact: GuardianContact): string {
  const code = makeCode();
  check = { contact, code, expiresAt: Date.now() + CODE_MINUTES * 60_000, attempts: 0 };
  return code;
}

export type CodeResult = "ok" | "wrong" | "expired" | "locked" | "none";

export function confirmGuardianCode(input: string): CodeResult {
  if (!check) return "none";
  if (Date.now() > check.expiresAt) return "expired";
  if (check.attempts >= MAX_ATTEMPTS) return "locked";
  check.attempts += 1;
  return input.trim() === check.code ? "ok" : "wrong";
}

export function getGuardianContact(): GuardianContact | null {
  return check ? check.contact : null;
}

export function clearGuardianCheck(): void {
  check = null;
}
