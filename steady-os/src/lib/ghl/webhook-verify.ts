import { verify, createPublicKey, type KeyObject } from "node:crypto";

/**
 * Verifies a GoHighLevel webhook: Ed25519 signature (base64) in X-GHL-Signature over the raw request body.
 * Returns true if any trusted key verifies it.
 */
export function verifyGhlSignature(rawBody: string | Buffer, signatureB64: string | null, pemKeys: string[]): boolean {
  if (!signatureB64 || signatureB64 === "N/A") return false;
  let sig: Buffer;
  try {
    sig = Buffer.from(signatureB64, "base64");
  } catch {
    return false;
  }
  if (sig.length !== 64) return false;
  const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
  for (const pem of pemKeys) {
    let key: KeyObject;
    try {
      key = createPublicKey(pem);
    } catch {
      continue;
    }
    try {
      if (verify(null, body, key, sig)) return true;
    } catch {
      // malformed key or signature: try the next key
    }
  }
  return false;
}

export function parseKeyList(value: string | undefined, defaults: string[]): string[] {
  if (!value) return defaults;
  return value.split("||").map((k) => k.trim().replace(/\\n/g, "\n")).filter(Boolean);
}
