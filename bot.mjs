#!/usr/bin/env node
// Discord helper: when the owner writes "Claude send me the approval otp" (optionally
// "… for owner/repo#72"), in a server channel the bot can read or in a DM to the bot, it makes a
// one-time code, stores its hash for Codex (see otp.mjs) for the checker, and DMs the code to the owner.
// Nobody else can trigger it, and the code is never posted in a channel.
//
// No dependencies: Node 24's built-in WebSocket and fetch.
//   DISCORD_OTP_BOT_TOKEN  bot token (Developer Portal → Bot → Reset Token)
//   DISCORD_OWNER_ID       your Discord user id (Developer Mode → right-click you → Copy User ID)
//   APPROVAL_OTP_STORE     optional; where codes are kept (default ~/.approval-otp/codes.json)
import { issueCode, otpMessage, parseOtpRequest } from './otp.mjs';

const TOKEN = process.env.DISCORD_OTP_BOT_TOKEN;
const OWNER_ID = process.env.DISCORD_OWNER_ID;
if (!TOKEN || !OWNER_ID) {
  console.error('Set DISCORD_OTP_BOT_TOKEN and DISCORD_OWNER_ID.');
  process.exit(1);
}

const API = 'https://discord.com/api/v10';
const GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';
// GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT (privileged: enable it in the portal)
const INTENTS = (1 << 9) | (1 << 12) | (1 << 15);

const log = (...a) => console.log(new Date().toISOString(), ...a);

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bot ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function handleMessage(msg) {
  if (msg.author?.bot || msg.author?.id !== OWNER_ID) return;
  const request = parseOtpRequest(msg.content);
  if (!request) return;
  if (request.error) {
    await api('POST', `/channels/${msg.channel_id}/messages`, {
      content: request.error,
      message_reference: { message_id: msg.id },
    }).catch((e) => log('reply failed:', e.message));
    return;
  }
  try {
    const issued = issueCode({ repo: request.repo, pr: request.pr });
    const dm = await api('POST', '/users/@me/channels', {
      recipient_id: OWNER_ID,
    });
    await api('POST', `/channels/${dm.id}/messages`, {
      content: otpMessage(issued),
    });
    log(`sent approval code${issued.pr ? ` for ${issued.repo}#${issued.pr}` : ''}`);
    if (msg.guild_id) {
      await api(
        'PUT',
        `/channels/${msg.channel_id}/messages/${msg.id}/reactions/%E2%9C%85/@me`,
      ).catch((e) => log('react failed:', e.message));
    }
  } catch (e) {
    log('failed:', e.message);
    await api('POST', `/channels/${msg.channel_id}/messages`, {
      content:
        "I couldn't send you a code. Check that DMs from server members are allowed, then ask again.",
      message_reference: { message_id: msg.id },
    }).catch(() => {});
  }
}

let backoff = 1000;
function connect() {
  const ws = new WebSocket(GATEWAY);
  let seq = null;
  let heartbeat;
  let acked = true;
  let closed = false;

  ws.onmessage = (event) => {
    const { op, d, s, t } = JSON.parse(event.data);
    if (s != null) seq = s;
    switch (op) {
      case 10: // HELLO
        heartbeat = setInterval(() => {
          if (!acked) return ws.close(4000, 'missed heartbeat ack');
          acked = false;
          ws.send(JSON.stringify({ op: 1, d: seq }));
        }, d.heartbeat_interval);
        ws.send(
          JSON.stringify({
            op: 2,
            d: {
              token: TOKEN,
              intents: INTENTS,
              properties: {
                os: process.platform,
                browser: 'otp',
                device: 'otp',
              },
            },
          }),
        );
        break;
      case 11:
        acked = true;
        break;
      case 1:
        ws.send(JSON.stringify({ op: 1, d: seq }));
        break;
      case 7: // RECONNECT
      case 9: // INVALID_SESSION
        ws.close(4000, 'reconnect');
        break;
      case 0:
        if (t === 'READY') {
          backoff = 1000;
          log(`connected as ${d.user.username}`);
        } else if (t === 'MESSAGE_CREATE') {
          handleMessage(d);
        }
        break;
    }
  };

  const onClosed = (event) => {
    if (closed) return; // a failed handshake can fire error without close, or both
    closed = true;
    clearInterval(heartbeat);
    // 4004 bad token, 4014 intent not enabled: retrying won't help.
    if (event.code === 4004 || event.code === 4014) {
      console.error(
        event.code === 4004
          ? 'Discord rejected the token.'
          : 'Enable MESSAGE CONTENT INTENT for this bot in the Developer Portal.',
      );
      process.exit(1);
    }
    log(`disconnected (${event.code}), retrying in ${backoff / 1000}s`);
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 60_000);
  };
  ws.onclose = onClosed;
  ws.onerror = () => onClosed({ code: 'network error' });
}

connect();
