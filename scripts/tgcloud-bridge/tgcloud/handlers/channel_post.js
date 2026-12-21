import { api, fetch, FormData, InputFile } from "sdk";

import { SECRETS } from "../lib/secrets.js";

function extractTelegramOrigin(post) {
  const origin = post.forward_origin;
  if (origin?.type === "channel" && origin.chat) {
    const chat = origin.chat;
    return {
      externalKey: `tg:${chat.id}`,
      name: (chat.title || (chat.username ? `@${chat.username}` : `کانال ${chat.id}`)).trim(),
      username: chat.username ?? null,
      origin: "telegram_copy",
      dedupeId: origin.message_id ? `tg:${chat.id}:${origin.message_id}` : null,
    };
  }
  if (origin?.type === "chat" && origin.sender_chat) {
    const chat = origin.sender_chat;
    return {
      externalKey: `tg:${chat.id}`,
      name: (chat.title || (chat.username ? `@${chat.username}` : `گروه ${chat.id}`)).trim(),
      username: chat.username ?? null,
      origin: "telegram_copy",
      dedupeId: null,
    };
  }
  if (origin?.type === "user" && origin.sender_user) {
    const u = origin.sender_user;
    const full = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
    return {
      externalKey: `tg:${u.id}`,
      name: full || (u.username ? `@${u.username}` : `کاربر ${u.id}`),
      username: u.username ?? null,
      origin: "telegram_copy",
      dedupeId: null,
    };
  }
  if (origin?.type === "hidden_user" && origin.sender_user_name) {
    const name = origin.sender_user_name.trim();
    return {
      externalKey: `tg_name:${name.toLowerCase()}`,
      name,
      username: null,
      origin: "telegram_copy",
      dedupeId: null,
    };
  }
  if (post.forward_from_chat) {
    const chat = post.forward_from_chat;
    return {
      externalKey: `tg:${chat.id}`,
      name: (chat.title || (chat.username ? `@${chat.username}` : `کانال ${chat.id}`)).trim(),
      username: chat.username ?? null,
      origin: "telegram_copy",
      dedupeId: post.forward_from_message_id ? `tg:${chat.id}:${post.forward_from_message_id}` : null,
    };
  }
  const chat = post.chat;
  return {
    externalKey: `tg:${chat.id}`,
    name: (chat.title || (chat.username ? `@${chat.username}` : `کانال ${chat.id}`)).trim(),
    username: chat.username ?? null,
    origin: "telegram_copy",
    dedupeId: `tg:${chat.id}:${post.message_id}`,
  };
}

function formatSourceHeader(src) {
  const parts = [];
  if (src.username) parts.push(`@${src.username}`);
  if (src.name && src.name !== `@${src.username}`) parts.push(src.name);
  if (/^tg:-?\d+$/.test(src.externalKey)) parts.push(src.externalKey);
  return `#src: ${parts.join(" | ")}`;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out +=
      B64_CHARS[(n >> 18) & 63] +
      B64_CHARS[(n >> 12) & 63] +
      (i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? B64_CHARS[n & 63] : "=");
  }
  return out;
}

async function downloadTelegramMedia(post) {
  let fileId = null;
  let fileName = "attachment";
  let mediaType = "application/octet-stream";

  const photo = Array.isArray(post.photo) ? post.photo[post.photo.length - 1] : null;
  const audio = post.voice ?? post.audio;
  if (photo?.file_id) {
    fileId = photo.file_id;
    fileName = "telegram-photo.jpg";
    mediaType = "image/jpeg";
  } else if (audio?.file_id) {
    fileId = audio.file_id;
    fileName = audio.file_name || "telegram-voice.ogg";
    mediaType = audio.mime_type || "audio/ogg";
  } else if (post.document?.file_id) {
    fileId = post.document.file_id;
    fileName = post.document.file_name || "telegram-file";
    mediaType = post.document.mime_type || "application/octet-stream";
  }

  if (!fileId) return null;
  const bytes = await api.getFileContent(fileId);
  return { bytes, fileName, mediaType };
}

async function pushToServerWebhook(src, text, media) {
  const payload = {
    dedupeKey: src.dedupeId ?? undefined,
    text: text || undefined,
    source: {
      externalKey: src.externalKey,
      name: src.name,
      username: src.username,
      origin: src.origin,
    },
    ...(media
      ? {
          media: {
            base64: bytesToBase64(media.bytes),
            mediaType: media.mediaType,
            fileName: media.fileName,
          },
        }
      : {}),
  };

  const res = await fetch(SECRETS.INGEST_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${SECRETS.CHANNEL_INGEST_SECRET}` },
    body: fetch.body.json(payload),
  });
  if (!res.ok) {
    throw new Error(`Stock ingest failed (${res.status}): ${await res.text()}`);
  }
}

async function pushToBaleGroup(src, text, media) {
  const header = formatSourceHeader(src);
  const combinedText = text ? `${header}\n\n${text}` : header;
  const base = `https://tapi.bale.ai/bot${SECRETS.BALE_BOT_TOKEN}`;

  if (!media) {
    const res = await fetch(`${base}/sendMessage`, {
      method: "POST",
      body: fetch.body.json({
        chat_id: SECRETS.BALE_INBOX_CHAT_ID,
        text: combinedText.slice(0, 3800),
      }),
    });
    if (!res.ok) throw new Error(`Bale sendMessage failed (${res.status}): ${await res.text()}`);
    return;
  }

  const form = new FormData();
  form.append("chat_id", String(SECRETS.BALE_INBOX_CHAT_ID));
  form.append("caption", combinedText.slice(0, 1000));
  const isImage = media.mediaType.startsWith("image/");
  const isAudio = media.mediaType.startsWith("audio/");
  const field = isImage ? "photo" : isAudio ? "audio" : "document";
  const method = isImage ? "sendPhoto" : isAudio ? "sendAudio" : "sendDocument";
  form.append(field, new InputFile(media.bytes, media.fileName, { type: media.mediaType }));

  const res = await fetch(`${base}/${method}`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Bale ${method} failed (${res.status}): ${await res.text()}`);
}

export default async function (post) {
  if (!post?.chat) return;
  if (SECRETS.ALLOWED_CHANNEL_ID && String(post.chat.id) !== String(SECRETS.ALLOWED_CHANNEL_ID)) {
    return;
  }

  const text = (post.text ?? post.caption ?? "").trim();
  const media = await downloadTelegramMedia(post);
  if (!text && !media) return;

  const src = extractTelegramOrigin(post);
  console.log("Forwarding Telegram post", { source: src.name, externalKey: src.externalKey, hasMedia: Boolean(media) });

  if (SECRETS.MODE === "bale") {
    await pushToBaleGroup(src, text, media);
  } else {
    await pushToServerWebhook(src, text, media);
  }
}
