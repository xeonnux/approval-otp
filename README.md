# approval-otp

One-time approval codes that show a PR decision really comes from Fabrice. Works for
any GitHub repo.

1. Fabrice DMs the **Claude** Discord bot: `send me the approval otp for mycarwash#72`.
   The PR can also be `owner/repo#72` or a GitHub PR link. Leave it out for a code
   that works on any one PR. `mycarwash#72` means `xeonnux/mycarwash#72`.
2. Claude, following [`skills/approval-otp`](skills/approval-otp/SKILL.md), checks the
   sender is Fabrice and runs `issue.mjs`. That makes a random 8-character code, saves
   only its SHA-256 hash in `codes.json`, and prints the DM text. Claude DMs it to
   Fabrice.
3. Fabrice comments `Approve K7QM2XPA` on the PR.
4. Codex reads `codes.json` through `verify.mjs` and confirms the match:

   ```sh
   node ~/approval-otp/verify.mjs --repo xeonnux/mycarwash --pr 72 \
     --author "<comment author login>" --comment "<comment body>"
   ```

   Exit 0 and `{"ok":true}` means approved. Otherwise exit 1 and
   `{"ok":false,"reason":"…"}`.

A code is refused if the comment author is not `xeonnux`; if the code is unknown,
already used or more than 15 minutes old; or if it was asked for a different repo or
PR. Asking again for the same PR replaces the earlier code.

## Files

| File                         | Written by           | Read by | Holds                        |
| ---------------------------- | -------------------- | ------- | ---------------------------- |
| `~/.approval-otp/codes.json` | Claude (`issue.mjs`) | Codex   | hash, repo, PR, expiry       |
| `~/.approval-otp/used.json`  | Codex (`verify.mjs`) | Codex   | hashes of codes already used |

Neither file ever holds a code. Codex never writes `codes.json`, so it can be copied
from another machine at any time without bringing a used code back. Paths:
`APPROVAL_OTP_STORE` and `APPROVAL_OTP_USED`.

**Claude's bot and Codex on different machines:** set `APPROVAL_OTP_SYNC_TO` where
Claude runs, to an `scp` target such as `codex@agent-vm:.approval-otp/codes.json`.
`issue.mjs` copies the store there after each code, and reports an error (so no code is
sent) if the copy fails. That needs SSH key access from Claude's machine to the VM.

## Setup

**Where the Claude Discord bot runs** (Claude Code with the Discord channel plugin):

```sh
git clone https://github.com/xeonnux/approval-otp ~/approval-otp
mkdir -p ~/.approval-otp ~/.claude/skills
echo '<Fabrice Discord user id>' > ~/.approval-otp/discord-owner-id
ln -s ~/approval-otp/skills/approval-otp ~/.claude/skills/approval-otp
```

Fabrice's Discord user id: Discord → Settings → Advanced → Developer Mode on, then
right-click your name → Copy User ID. Fabrice must be allowed to DM the bot (the
plugin's `/discord:access`).

**Where Codex runs:** clone the repo, then for each PR comment starting with `Approve`,
run `verify.mjs` with the repo, PR number, comment author login and comment body. Treat
the PR as approved only on exit 0. Read the store only through `verify.mjs`.

Check it end to end: ask for a code on Discord, then run `verify.mjs` with it twice. The
first run prints `{"ok":true}` and the second says `already used`.

Settings: `APPROVAL_OWNER_LOGIN` (GitHub login allowed to approve, default `xeonnux`),
`APPROVAL_OTP_DISCORD_OWNER` (instead of the `discord-owner-id` file),
`APPROVAL_OTP_TIME_ZONE` (for the expiry in the DM, default `Indian/Mauritius`).

Tests: `npm test`. No dependencies; Node 22 or later.
