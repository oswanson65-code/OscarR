import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { encryptionKey } from "@/lib/secrets";

const mac = (id: Buffer) => createHmac("sha256", encryptionKey()).update("unsubscribe:").update(id).digest().subarray(0, 16);

/** A link token that names one contact and can't be guessed or altered. */
export function unsubscribeToken(contactId: string) {
  const id = Buffer.from(contactId.replace(/-/g, ""), "hex");
  return Buffer.concat([id, mac(id)]).toString("base64url");
}
export function readUnsubscribeToken(token: string): string | null {
  const b = Buffer.from(token, "base64url");
  if (b.length !== 32 || !timingSafeEqual(b.subarray(16), mac(b.subarray(0, 16)))) return null;
  return b.subarray(0, 16).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
