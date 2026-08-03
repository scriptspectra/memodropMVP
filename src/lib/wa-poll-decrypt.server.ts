// Decrypts Baileys-encrypted poll-vote payloads (`encPollVote`).
//
// WaSender forwards Baileys' raw `messages.update` payloads. The actual
// option(s) the voter tapped are encrypted with a key derived from the
// original poll's `messageContextInfo.messageSecret`. We re-implement
// Baileys' `decryptPollVote` here using only Node's `crypto` (Workers
// support `crypto.createDecipheriv` + `crypto.hkdfSync`).
//
// Algorithm:
//   signalInfo  = pollMsgId || pollCreatorJid || voterJid || "Poll Vote" || 0x01
//   decKey      = HKDF-SHA256(messageSecret, salt="", info=signalInfo, len=32)
//   additional  = pollMsgId || "\0" || voterJid
//   plaintext   = AES-256-GCM-decrypt(encPayload, iv=encIv, key=decKey, aad=additional)
//   plaintext is a protobuf `PollVoteMessage { repeated bytes selectedOptions = 1; }`
//   where each entry is the SHA-256 of an option name (UTF-8).
//
// We then SHA-256 every original option name and match against the
// decrypted hashes to recover the chosen option(s).

import { createDecipheriv, createHash, hkdfSync } from "crypto";

/** Normalize a JID the way Baileys' `jidNormalizedUser` does for poll decrypt. */
export function normalizeJid(jid: string): string {
  // Strip device suffix (":NN") between user and server.
  // "94710471885:1@s.whatsapp.net" → "94710471885@s.whatsapp.net"
  // "246810312491162@lid"          → "246810312491162@lid"
  const atIdx = jid.indexOf("@");
  if (atIdx < 0) return jid;
  const user = jid.slice(0, atIdx).split(":")[0] ?? "";
  const server = jid.slice(atIdx + 1);
  return `${user}@${server}`;
}

export function decryptPollVote(args: {
  encPayload: Buffer;
  encIv: Buffer;
  messageSecret: Buffer;
  pollCreatorJid: string;
  pollMsgId: string;
  voterJid: string;
}): Buffer[] {
  const stanzaId = Buffer.from(args.pollMsgId, "utf-8");
  const parentMsgOriginalSender = Buffer.from(
    normalizeJid(args.pollCreatorJid),
    "utf-8",
  );
  const modificationSender = Buffer.from(
    normalizeJid(args.voterJid),
    "utf-8",
  );
  const modificationType = Buffer.from("Poll Vote", "utf-8");
  const pad = Buffer.from([1]);
  const signalInfo = Buffer.concat([
    stanzaId,
    parentMsgOriginalSender,
    modificationSender,
    modificationType,
    pad,
  ]);

  // HKDF-SHA256 with empty salt, info=signalInfo, output 32 bytes.
  // hkdfSync returns ArrayBuffer; convert to Buffer.
  const decKeyAb = hkdfSync(
    "sha256",
    args.messageSecret,
    Buffer.alloc(0),
    signalInfo,
    32,
  );
  const decKey = Buffer.from(decKeyAb);

  const additionalData = Buffer.from(
    `${args.pollMsgId}\u0000${normalizeJid(args.voterJid)}`,
    "utf-8",
  );

  // Last 16 bytes of encPayload are the GCM auth tag.
  if (args.encPayload.length < 17) {
    throw new Error("encPayload too short");
  }
  const ciphertext = args.encPayload.subarray(0, args.encPayload.length - 16);
  const authTag = args.encPayload.subarray(args.encPayload.length - 16);

  const decipher = createDecipheriv("aes-256-gcm", decKey, args.encIv);
  decipher.setAAD(additionalData);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decodePollVoteMessage(plaintext);
}

/**
 * Minimal protobuf decoder for `message PollVoteMessage { repeated bytes selectedOptions = 1; }`.
 * Field 1, wire type 2 → tag byte 0x0A. We skip any unknown fields gracefully.
 */
function decodePollVoteMessage(buf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let i = 0;
  while (i < buf.length) {
    const [tag, ti] = readVarint(buf, i);
    i = ti;
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNum === 1 && wireType === 2) {
      const [len, li] = readVarint(buf, i);
      i = li;
      out.push(Buffer.from(buf.subarray(i, i + len)));
      i += len;
    } else {
      // skip
      if (wireType === 0) {
        const [, ni] = readVarint(buf, i);
        i = ni;
      } else if (wireType === 2) {
        const [len, li] = readVarint(buf, i);
        i = li + len;
      } else if (wireType === 5) {
        i += 4;
      } else if (wireType === 1) {
        i += 8;
      } else {
        break; // unknown / groups: bail
      }
    }
  }
  return out;
}

function readVarint(buf: Buffer, start: number): [number, number] {
  let result = 0;
  let shift = 0;
  let i = start;
  while (i < buf.length) {
    const b = buf[i++]!;
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [result >>> 0, i];
    shift += 7;
    if (shift >= 35) break;
  }
  throw new Error("varint overflow");
}

/** SHA-256(optionName as UTF-8) → hex, used to match decrypted vote hashes. */
export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf-8").digest("hex");
}

/** Map decrypted hashes back to option names. Unknown hashes are returned as null. */
export function matchOptions(
  hashes: Buffer[],
  options: string[],
): (string | null)[] {
  const byHex = new Map<string, string>();
  for (const opt of options) byHex.set(sha256Hex(opt), opt);
  return hashes.map((h) => byHex.get(h.toString("hex")) ?? null);
}
