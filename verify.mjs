#!/usr/bin/env node
// Check an approval comment. Exit 0 = approved, and the code is now used up.
//
//   node verify.mjs --repo xeonnux/mycarwash --pr 72 --author xeonnux --comment "Approve K7QM2XPA"
//
// Prints one JSON line: {"ok":true} or {"ok":false,"reason":"..."}.
// Reads the store at $APPROVAL_OTP_STORE (default ~/.approval-otp/codes.json).
import { parseArgs } from 'node:util';
import { DEFAULT_GITHUB_OWNER, consumeCode, parseApproval } from './otp.mjs';

const { values } = parseArgs({
  options: {
    repo: { type: 'string' },
    pr: { type: 'string' },
    author: { type: 'string' },
    comment: { type: 'string' },
  },
});

let result;
if (values.author?.toLowerCase() !== DEFAULT_GITHUB_OWNER.toLowerCase()) {
  result = { ok: false, reason: `comment author is not ${DEFAULT_GITHUB_OWNER}` };
} else {
  const code = parseApproval(values.comment);
  result = code
    ? consumeCode({ code, repo: values.repo, pr: Number(values.pr) })
    : { ok: false, reason: 'no "Approve <code>" line' };
}
console.log(JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
