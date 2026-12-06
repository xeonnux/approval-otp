#!/usr/bin/env node
// Make a one-time approval code and print it, for the Claude Discord bot to DM.
//
//   node issue.mjs --request "send me the approval otp for mycarwash#72"
//   node issue.mjs --repo xeonnux/mycarwash --pr 72
//   node issue.mjs                       # a code for any one PR
//   add --discord-user <id> to refuse anyone but the owner (see below)
//
// Prints one JSON line: {"code":"…","repo":…,"pr":…,"expiresAt":"…","message":"<DM text>"}
// or {"error":"…"} with exit 1. Only the hash is saved, in $APPROVAL_OTP_STORE
// (default ~/.approval-otp/codes.json). If $APPROVAL_OTP_SYNC_TO is set (an scp target
// such as codex@vm:.approval-otp/codes.json), the store is copied there afterwards.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_STORE, issueCode, otpMessage, parseOtpRequest } from './otp.mjs';

const { values } = parseArgs({
  options: {
    request: { type: 'string' },
    repo: { type: 'string' },
    pr: { type: 'string' },
    'discord-user': { type: 'string' },
  },
});

function fail(error) {
  console.log(JSON.stringify({ error }));
  process.exit(1);
}

// The owner's Discord user id: $APPROVAL_OTP_DISCORD_OWNER or ~/.approval-otp/discord-owner-id.
if (values['discord-user'] !== undefined) {
  let owner = process.env.APPROVAL_OTP_DISCORD_OWNER;
  try {
    owner ??= readFileSync(join(homedir(), '.approval-otp', 'discord-owner-id'), 'utf8').trim();
  } catch {}
  if (!owner) fail('No owner Discord id is set up, so no code was made.');
  if (values['discord-user'] !== owner) fail('Only the owner can ask for an approval code.');
}

let target = { repo: values.repo ?? null, pr: values.pr ? Number(values.pr) : null };
if (values.request !== undefined) {
  const parsed = parseOtpRequest(values.request);
  if (!parsed) fail('That is not a request for an approval code.');
  if (parsed.error) fail(parsed.error);
  target = parsed;
}
if (target.pr !== null && !Number.isInteger(target.pr)) fail('PR must be a number.');

let issued;
try {
  issued = issueCode(target);
} catch (e) {
  fail(e.message);
}

const syncTo = process.env.APPROVAL_OTP_SYNC_TO;
if (syncTo) {
  try {
    execFileSync('scp', ['-q', '-p', DEFAULT_STORE, syncTo], { stdio: 'pipe', timeout: 20_000 });
  } catch (e) {
    fail(`Code made but not copied to ${syncTo}: ${e.stderr?.toString().trim() || e.message}`);
  }
}

console.log(JSON.stringify({ ...issued, message: otpMessage(issued) }));
