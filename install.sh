#!/usr/bin/env bash
# One-time setup on the VM where both the Claude Discord bot and Codex run.
#   bash install.sh <Fabrice's Discord user id>
# Run it as the same OS user that runs both, so they share ~/.approval-otp/.
set -euo pipefail
owner_id="${1:?usage: bash install.sh <Discord user id>}"
[[ "$owner_id" =~ ^[0-9]{15,20}$ ]] || { echo "That doesn't look like a Discord user id." >&2; exit 1; }
repo_dir="$(cd "$(dirname "$0")" && pwd)"
mkdir -p ~/.approval-otp ~/.claude/skills
chmod 700 ~/.approval-otp
echo "$owner_id" > ~/.approval-otp/discord-owner-id
ln -sfn "$repo_dir/skills/approval-otp" ~/.claude/skills/approval-otp
# The skill calls ~/approval-otp/issue.mjs; link it if the repo lives elsewhere.
[[ "$repo_dir" == "$HOME/approval-otp" ]] || ln -sfn "$repo_dir" ~/approval-otp
node --test "$repo_dir/otp.test.mjs" >/dev/null && echo "Tests pass."
echo "Installed. Restart the Claude Discord session so it loads the approval-otp skill."
