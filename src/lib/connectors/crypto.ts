import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "v1";
const HEX_64 = /^[0-9a-fA-F]{64}$/;

function resolveKey(keyHex?: string): Buffer {
  const raw = keyHex ?? process.env.ENCRYPTION_KEY?.trim();
  if (raw) {
    if (!HEX_64.test(raw)) {
      throw new Error("ENCRYPTION_KEY must be a 64-character hex string (32 bytes).");
    }
    return Buffer.from(raw, "hex");
  }
  const fallback = process.env.BETTER_AUTH_SECRET?.trim();
  if (fallback) {
    return createHash("sha256").update(`stock-mcp-key:${fallback}`).digest();
  }
  throw new Error("ENCRYPTION_KEY is not configured.");
}

/** Encrypts a JSON-serializable object with AES-256-GCM and a fresh 96-bit IV. */
export function encryptJson(value: unknown, keyHex?: string): string {
  const key = resolveKey(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/** Decrypts and authenticates a payload produced by encryptJson. */
export function decryptJson<T>(ciphertext: string, keyHex?: string): T {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new Error("Invalid encrypted secret format.");
  }
  const [, ivHex, tagHex, dataHex] = parts;
  const key = resolveKey(keyHex);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
    return JSON.parse(decrypted.toString("utf8")) as T;
  } catch {
    throw new Error("Failed to decrypt connector credentials (invalid key or tampered payload).");
  }
}
