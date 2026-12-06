# approval-otp

One-time approval codes that show a PR decision really comes from Fabrice. Works for
any GitHub repo.

1. On Discord, Fabrice writes **`Claude send me the approval otp for mycarwash#72`**.
   This works in any channel the bot can read, or in a DM to the bot. The PR can also be
   `owner/repo#72` or a GitHub PR link. Leave the PR out for a code that works on any
   one PR. `mycarwash#72` means `xeonnux/mycarwash#72`.
2. The bot makes a random 8-character code, saves its SHA-256 hash in the store file,
   DMs the code to Fabrice and reacts ✅ on the request. Only `DISCORD_OWNER_ID` can
   trigger it, and the code never goes in a channel.
3. Fabrice comments `Approve K7QM2XPA` on the PR.
4. The agent that acts on approvals (for example Codex), on the same machine, runs:

   ```sh
   node ~/approval-otp/verify.mjs --repo xeonnux/mycarwash --pr 72 \
     --author "<comment author login>" --comment "<comment body>"
   ```

   Exit 0 and `{"ok":true}` means approved, and the code is now used up. Otherwise
   exit 1 and `{"ok":false,"reason":"…"}`.

A code is refused if:

- the comment author is not `xeonnux`
- it is unknown, already used, or more than 15 minutes old
- it was asked for a different repo or PR

Asking again for the same PR cancels the earlier unused code. PR comments are public,
so a used code can't be used again.

## Store file

`$APPROVAL_OTP_STORE`, default `~/.approval-otp/codes.json`. The bot and the checker
must run as the same user on the same machine. The file holds only hashes, never codes,
is readable by that user only (mode 600), and keeps one day of history:

```json
{
  "codes": [
    {
      "hash": "…sha256…",
      "repo": "xeonnux/mycarwash",
      "pr": 72,
      "createdAt": "…",
      "expiresAt": "…",
      "usedAt": null,
      "usedOn": null
    }
  ]
}
```

Use `verify.mjs` (or `consumeCode()` from `otp.mjs`) rather than reading the file
directly: it locks the file and marks the code used in one step.

## Settings

| Variable                 | Default                      |                                    |
| ------------------------ | ---------------------------- | ---------------------------------- |
| `DISCORD_OTP_BOT_TOKEN`  | required                     | bot token                          |
| `DISCORD_OWNER_ID`       | required                     | the only Discord user it answers   |
| `APPROVAL_OWNER_LOGIN`   | `xeonnux`                    | GitHub login allowed to approve    |
| `APPROVAL_OTP_STORE`     | `~/.approval-otp/codes.json` | store file                         |
| `APPROVAL_OTP_TIME_ZONE` | `Indian/Mauritius`           | time zone for the expiry in the DM |

## Setup (once)

1. https://discord.com/developers/applications → **New Application** (for example
   "Claude OTP") → **Bot** → **Reset Token**, and copy the token. Under _Privileged
   Gateway Intents_, turn on **Message Content Intent**.
2. **OAuth2 → URL Generator**: scope `bot`; permissions _View Channels_, _Read Message
   History_, _Send Messages_, _Add Reactions_. Open the URL and add the bot to the server.
3. Discord → Settings → Advanced → **Developer Mode** on. Right-click your name →
   **Copy User ID**.
4. On the machine where the agents run (Linux, Node 22 or later):

   ```sh
   git clone https://github.com/xeonnux/approval-otp ~/approval-otp
   mkdir -p ~/.config/approval-otp
   cp ~/approval-otp/otp.mjs ~/approval-otp/bot.mjs ~/.config/approval-otp/
   printf 'DISCORD_OTP_BOT_TOKEN=%s\nDISCORD_OWNER_ID=%s\n' '<token>' '<your user id>' > ~/.config/approval-otp/env
   chmod 600 ~/.config/approval-otp/env
   mkdir -p ~/.config/systemd/user
   cp ~/approval-otp/approval-otp.service ~/.config/systemd/user/
   systemctl --user daemon-reload && systemctl --user enable --now approval-otp
   loginctl enable-linger "$USER"        # keep it running after logout
   journalctl --user -u approval-otp -f  # expect "connected as …"
   ```

   On a Mac, use `com.approval-otp.plist` with launchd instead (its header comment has
   the commands).

Never commit the token. Tests: `npm test`. No dependencies.

## For the agent setting this up (Codex)

- Run the bot as a **separate Discord application** with its own token. Don't reuse
  another bot's token: two connections on one token can miss or double-handle messages.
- Run it as the same OS user that runs your approval check, so both use the same
  `~/.approval-otp/codes.json`.
- In your approval flow, for each PR comment that starts with `Approve`, run `verify.mjs`
  with the repo, PR number, the comment author's login and the comment body. Treat the
  PR as approved only on exit code 0. Don't read or edit `codes.json` yourself.
- Check it works: ask for a code on Discord, then run `verify.mjs` with that code twice.
  The first run should print `{"ok":true}` and the second should say `already used`.
