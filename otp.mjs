// One-time approval codes.
//
// The Claude Discord bot runs issue.mjs (issueCode()): it makes a random code, stores only
// its SHA-256 hash in codes.json, and the bot DMs the code to Fabrice. Fabrice comments
// `Approve <code>` on the PR. The checker (Codex) runs verify.mjs (consumeCode()), which
// reads codes.json, checks the hash, expiry, repo and PR, and records the code as used in
// its own used.json. A code works once. Not tied to any one project.
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_STORE =
  process.env.APPROVAL_OTP_STORE ?? join(homedir(), '.approval-otp', 'codes.json');
export const DEFAULT_TTL_MINUTES = 15;
export const TIME_ZONE = process.env.APPROVAL_OTP_TIME_ZONE ?? 'Indian/Mauritius';
export const DEFAULT_GITHUB_OWNER = process.env.APPROVAL_OWNER_LOGIN ?? 'xeonnux';

const normRepo = (repo) => (repo ? String(repo).toLowerCase() : null);
const label = (repo, pr) => (repo ? `${repo}#${pr}` : `PR #${pr}`);

// No 0/O, 1/I/L: easy to read off a phone and retype.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

export function generateCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

const normalize = (code) =>
  String(code)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
export const hashCode = (code) => createHash('sha256').update(normalize(code)).digest('hex');

function sameHash(a, b) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

function readStore(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return { codes: [] };
    throw e;
  }
}

function writeStore(path, store) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, path);
}

/** Run fn with an exclusive lock on the store so the bot and Codex never race. */
function withLock(path, fn) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lock = `${path}.lock`;
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // A lock older than 30 s was left by a crashed process.
      try {
        if (Date.now() - statSync(lock).mtimeMs > 30_000) rmSync(lock, { force: true });
      } catch {}
      if (Date.now() > deadline) throw new Error(`store is locked: ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

const DAY = 24 * 60 * 60 * 1000;

/** Where the checker records used codes: next to the store unless set. */
export const usedPathFor = (store) =>
  process.env.APPROVAL_OTP_USED ?? join(dirname(store), 'used.json');

/**
 * Make a new code. `repo` ("owner/name") and `pr` (a number) tie it to one PR; leaving
 * both null lets it approve any one PR. Asking again for the same PR (or again with no
 * PR) replaces the earlier code. Only the issuer writes the store.
 */
export function issueCode({
  repo = null,
  pr = null,
  ttlMinutes = DEFAULT_TTL_MINUTES,
  now = new Date(),
  store = DEFAULT_STORE,
} = {}) {
  repo = normRepo(repo);
  if ((repo === null) !== (pr === null)) throw new Error('give both repo and pr, or neither');
  const code = generateCode();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();
  withLock(store, () => {
    const data = readStore(store);
    data.codes = data.codes.filter(
      (c) => now.getTime() - Date.parse(c.createdAt) < DAY && !(c.repo === repo && c.pr === pr),
    );
    data.codes.push({ hash: hashCode(code), repo, pr, createdAt, expiresAt });
    writeStore(store, data);
  });
  return { code, repo, pr, expiresAt };
}

/**
 * Check a code for a PR. The store is only read; the checker keeps its own record of
 * used codes (usedPathFor(store)), so the store can be copied over from another machine
 * at any time without bringing a used code back to life.
 * Returns { ok: true } or { ok: false, reason }.
 */
export function consumeCode({
  code,
  repo,
  pr,
  now = new Date(),
  store = DEFAULT_STORE,
  used = usedPathFor(store),
}) {
  repo = normRepo(repo);
  if (!code) return { ok: false, reason: 'no code' };
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    return { ok: false, reason: 'no repo (owner/name)' };
  }
  if (!Number.isInteger(pr)) return { ok: false, reason: 'no PR number' };
  const hash = hashCode(code);
  const entry = readStore(store).codes.find((c) => sameHash(c.hash, hash));
  if (!entry) return { ok: false, reason: 'unknown code' };
  if (now.getTime() > Date.parse(entry.expiresAt)) return { ok: false, reason: 'expired' };
  if (entry.pr !== null && (entry.repo !== repo || entry.pr !== pr)) {
    return { ok: false, reason: `issued for ${label(entry.repo, entry.pr)}` };
  }
  return withLock(used, () => {
    const ledger = readStore(used);
    const prior = ledger.codes.find((c) => sameHash(c.hash, hash));
    if (prior) return { ok: false, reason: `already used on ${prior.usedOn}` };
    ledger.codes = ledger.codes.filter((c) => now.getTime() - Date.parse(c.usedAt) < 2 * DAY);
    ledger.codes.push({ hash, usedAt: now.toISOString(), usedOn: label(repo, pr) });
    writeStore(used, ledger);
    return { ok: true };
  });
}

const TRIGGER = /^\s*(?:claude[\s,:!]+)?send\s+me\s+(?:the\s+|an?\s+)?approval\s+otp\b(.*)$/is;
const TARGET =
  /(?:github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+))|(?:\b(?:([\w.-]+)\/)?([\w.-]+)\s*#\s*(\d+))/i;

/**
 * Parse "[Claude] send me the approval otp", optionally followed by a PR:
 * "for xeonnux/mycarwash#72", "for mycarwash#72" (owner defaults to DEFAULT_GITHUB_OWNER)
 * or a GitHub PR link. Returns null when the message is not a request, else { repo, pr }
 * (both null for a code that works on any one PR), or { error } for an unreadable PR.
 */
export function parseOtpRequest(content, defaultOwner = DEFAULT_GITHUB_OWNER) {
  const m = TRIGGER.exec(content ?? '');
  if (!m) return null;
  const rest = m[1];
  const t = TARGET.exec(rest);
  if (t) {
    const [, uOwner, uName, uPr, owner, name, pr] = t;
    if (uOwner) return { repo: normRepo(`${uOwner}/${uName}`), pr: Number(uPr) };
    if (name.toLowerCase() !== 'pr')
      return { repo: normRepo(`${owner ?? defaultOwner}/${name}`), pr: Number(pr) };
  }
  if (/#\s*\d+|\bpr\b/i.test(rest))
    return { error: 'Name the repo too, like `for mycarwash#72` or `for owner/repo#72`.' };
  return { repo: null, pr: null };
}

/** The code from a PR comment such as "Approve K7QM-2XPA". */
export function parseApproval(comment) {
  const m = /^\s*approve\s+([A-Za-z0-9-]{6,})\s*$/im.exec(comment ?? '');
  return m ? normalize(m[1]) : null;
}

export function otpMessage({ code, repo, pr, expiresAt }) {
  const until = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(expiresAt));
  return (
    `Approval code${pr ? ` for ${label(repo, pr)}` : ''}: **${code}**\n` +
    `Comment on the PR: \`Approve ${code}\`\n` +
    `Works once${pr ? ', on that PR only' : ', on any one PR'}, until ${until} (${TIME_ZONE}).`
  );
}
