import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  consumeCode,
  generateCode,
  issueCode,
  otpMessage,
  parseApproval,
  parseOtpRequest,
} from './otp.mjs';

const freshStore = () => join(mkdtempSync(join(tmpdir(), 'otp-')), 'codes.json');
const t0 = new Date('2026-12-06T15:40:00Z');
const later = (min) => new Date(t0.getTime() + min * 60_000);
const CW = 'xeonnux/mycarwash';

test('codes are 8 readable characters and differ each time', () => {
  const codes = new Set(Array.from({ length: 200 }, generateCode));
  assert.equal(codes.size, 200);
  for (const c of codes) assert.match(c, /^[A-HJKMNP-Z2-9]{8}$/);
});

test('the store holds only the hash, never the code, and is private', () => {
  const store = freshStore();
  const { code } = issueCode({ store, now: t0 });
  assert.ok(!readFileSync(store, 'utf8').includes(code));
  assert.equal(statSync(store).mode & 0o777, 0o600);
});

test('a code works once', () => {
  const store = freshStore();
  const { code } = issueCode({ store, repo: CW, pr: 72, now: t0 });
  assert.deepEqual(consumeCode({ store, code, repo: CW, pr: 72, now: later(1) }), { ok: true });
  assert.deepEqual(consumeCode({ store, code, repo: CW, pr: 72, now: later(2) }), {
    ok: false,
    reason: 'already used on xeonnux/mycarwash#72',
  });
});

test('a code expires after 15 minutes', () => {
  const store = freshStore();
  const { code } = issueCode({ store, repo: CW, pr: 72, now: t0 });
  assert.equal(consumeCode({ store, code, repo: CW, pr: 72, now: later(16) }).reason, 'expired');
});

test('a code is tied to its repo and PR; repo names ignore case', () => {
  const store = freshStore();
  const { code } = issueCode({ store, repo: 'XeonNux/MyCarWash', pr: 72, now: t0 });
  const wrongPr = consumeCode({ store, code, repo: CW, pr: 70, now: later(1) });
  assert.equal(wrongPr.reason, 'issued for xeonnux/mycarwash#72');
  const wrongRepo = consumeCode({ store, code, repo: 'xeonnux/other', pr: 72, now: later(1) });
  assert.equal(wrongRepo.reason, 'issued for xeonnux/mycarwash#72');
  assert.ok(consumeCode({ store, code, repo: 'XEONNUX/mycarwash', pr: 72, now: later(1) }).ok);
});

test('a code with no PR works on any one PR', () => {
  const store = freshStore();
  const { code } = issueCode({ store, now: t0 });
  assert.ok(consumeCode({ store, code, repo: 'xeonnux/other', pr: 3, now: later(1) }).ok);
  assert.match(
    consumeCode({ store, code, repo: CW, pr: 72, now: later(1) }).reason,
    /already used/,
  );
});

test('asking again replaces the unused code for the same PR only', () => {
  const store = freshStore();
  const first = issueCode({ store, repo: CW, pr: 72, now: t0 });
  const other = issueCode({ store, repo: 'xeonnux/other', pr: 72, now: t0 });
  const second = issueCode({ store, repo: CW, pr: 72, now: later(1) });
  const at = later(2);
  assert.equal(
    consumeCode({ store, code: first.code, repo: CW, pr: 72, now: at }).reason,
    'unknown code',
  );
  assert.ok(consumeCode({ store, code: second.code, repo: CW, pr: 72, now: at }).ok);
  assert.ok(consumeCode({ store, code: other.code, repo: 'xeonnux/other', pr: 72, now: at }).ok);
});

test('wrong or missing input is refused', () => {
  const store = freshStore();
  issueCode({ store, repo: CW, pr: 72, now: t0 });
  assert.equal(
    consumeCode({ store, code: 'ABCDEFGH', repo: CW, pr: 72, now: t0 }).reason,
    'unknown code',
  );
  assert.equal(consumeCode({ store, code: '', repo: CW, pr: 72 }).reason, 'no code');
  assert.equal(
    consumeCode({ store, code: 'ABCDEFGH', repo: 'mycarwash', pr: 72 }).reason,
    'no repo (owner/name)',
  );
  assert.equal(consumeCode({ store, code: 'ABCDEFGH', repo: CW, pr: NaN }).reason, 'no PR number');
  assert.throws(() => issueCode({ store, pr: 72 }), /both repo and pr/);
});

test('the checker never writes the store, so re-copying it cannot revive a used code', () => {
  const store = freshStore();
  const { code } = issueCode({ store, repo: CW, pr: 72, now: t0 });
  const snapshot = `${store}.snapshot`;
  copyFileSync(store, snapshot);
  const before = readFileSync(store, 'utf8');
  assert.ok(consumeCode({ store, code, repo: CW, pr: 72, now: later(1) }).ok);
  assert.equal(readFileSync(store, 'utf8'), before);
  copyFileSync(snapshot, store); // the issuer syncs its copy again
  assert.match(
    consumeCode({ store, code, repo: CW, pr: 72, now: later(2) }).reason,
    /already used/,
  );
});

test('request phrase', () => {
  assert.deepEqual(parseOtpRequest('send me the approval otp for mycarwash#72'), {
    repo: CW,
    pr: 72,
  });
  assert.deepEqual(parseOtpRequest('Claude send me the approval otp'), { repo: null, pr: null });
  assert.deepEqual(parseOtpRequest('claude, send me the approval OTP for xeonnux/mycarwash#72'), {
    repo: CW,
    pr: 72,
  });
  assert.deepEqual(parseOtpRequest('Claude send me an approval otp for mycarwash #72 please'), {
    repo: CW,
    pr: 72,
  });
  assert.deepEqual(
    parseOtpRequest('Claude send me the approval otp https://github.com/Acme/web-app/pull/9'),
    { repo: 'acme/web-app', pr: 9 },
  );
  assert.ok(parseOtpRequest('Claude send me the approval otp for PR #72').error);
  assert.equal(parseOtpRequest('what is the approval otp'), null);
  assert.equal(parseOtpRequest('Approve K7QM2XPA'), null);
  assert.equal(parseOtpRequest(undefined), null);
});

test('approval comment parsing', () => {
  assert.equal(parseApproval('Approve K7QM2XPA'), 'K7QM2XPA');
  assert.equal(parseApproval('Looks good.\napprove k7qm-2xpa\n'), 'K7QM2XPA');
  assert.equal(parseApproval('I approve this'), null);
  assert.equal(parseApproval(''), null);
});

test('DM shows code, PR and expiry in local time', () => {
  const text = otpMessage({
    code: 'K7QM2XPA',
    repo: CW,
    pr: 72,
    expiresAt: '2026-12-06T15:55:00Z',
  });
  assert.match(text, /xeonnux\/mycarwash#72/);
  assert.match(text, /`Approve K7QM2XPA`/);
  assert.match(text, /until 19:55 \(Indian\/Mauritius\)/);
  assert.match(
    otpMessage({ code: 'X', repo: null, pr: null, expiresAt: '2026-12-06T15:55:00Z' }),
    /any one PR/,
  );
});

test('verify.mjs CLI: author check, approval, reuse', () => {
  const store = freshStore();
  const { code } = issueCode({ store, repo: CW, pr: 72 });
  const cli = new URL('./verify.mjs', import.meta.url).pathname;
  const run = (author) => {
    const args = [
      cli,
      '--repo',
      CW,
      '--pr',
      '72',
      '--author',
      author,
      '--comment',
      `Approve ${code}`,
    ];
    try {
      const env = { ...process.env, APPROVAL_OTP_STORE: store };
      return { status: 0, out: execFileSync('node', args, { env }).toString() };
    } catch (e) {
      return { status: e.status, out: e.stdout.toString() };
    }
  };
  assert.equal(run('someone').status, 1);
  const ok = run('xeonnux');
  assert.equal(ok.status, 0);
  assert.deepEqual(JSON.parse(ok.out), { ok: true });
  assert.match(run('xeonnux').out, /already used/);
});

test('issue.mjs CLI prints the code and DM text, and refuses a PR without a repo', () => {
  const store = freshStore();
  const cli = new URL('./issue.mjs', import.meta.url).pathname;
  const env = { ...process.env, APPROVAL_OTP_STORE: store };
  const out = JSON.parse(
    execFileSync('node', [cli, '--request', 'Claude send me the approval otp for mycarwash#72'], {
      env,
    }).toString(),
  );
  assert.equal(out.repo, CW);
  assert.equal(out.pr, 72);
  assert.match(out.message, new RegExp(`Approve ${out.code}`));
  assert.ok(consumeCode({ store, code: out.code, repo: CW, pr: 72 }).ok);
  try {
    execFileSync('node', [cli, '--request', 'send me the approval otp for PR #5'], { env });
    assert.fail('should exit 1');
  } catch (e) {
    assert.equal(e.status, 1);
    assert.match(JSON.parse(e.stdout.toString()).error, /Name the repo/);
  }
});

test('issue.mjs refuses a Discord user who is not the owner', () => {
  const store = freshStore();
  const cli = new URL('./issue.mjs', import.meta.url).pathname;
  const env = { ...process.env, APPROVAL_OTP_STORE: store, APPROVAL_OTP_DISCORD_OWNER: '42' };
  const run = (id) => {
    try {
      return JSON.parse(execFileSync('node', [cli, '--discord-user', id], { env }).toString());
    } catch (e) {
      return JSON.parse(e.stdout.toString());
    }
  };
  assert.match(run('999').error, /Only the owner/);
  assert.match(run('42').code, /^[A-Z2-9]{8}$/);
});
