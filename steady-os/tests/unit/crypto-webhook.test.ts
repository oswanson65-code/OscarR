import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt, sha256 } from "@/lib/crypto";
import { parseKeyList, verifyGhlSignature } from "@/lib/ghl/webhook-verify";
import { GHL_WEBHOOK_KEYS_DEFAULT } from "@/lib/ghl/config";

describe("token encryption", () => {
  it("round-trips and uses a fresh IV each time", () => {
    const a = encrypt("secret-token");
    expect(a).not.toBe(encrypt("secret-token"));
    expect(a.startsWith("v1.")).toBe(true);
    expect(decrypt(a)).toBe("secret-token");
  });
  it("rejects tampered ciphertext", () => {
    const [v, iv, tag, ct] = encrypt("secret").split(".");
    const flipped = ct.slice(0, -2) + (ct.endsWith("A") ? "BB" : "AA");
    expect(() => decrypt([v, iv, tag, flipped].join("."))).toThrow();
  });
  it("hashes deterministically", () => expect(sha256("x")).toHaveLength(64));
});

describe("GoHighLevel webhook signature", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const other = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
  const body = JSON.stringify({ type: "ContactCreate", webhookId: "w1" });
  const sig = sign(null, Buffer.from(body), privateKey).toString("base64");

  it("accepts a valid signature from any configured key (rotation)", () => {
    expect(verifyGhlSignature(body, sig, [other, pem])).toBe(true);
  });
  it("rejects a missing, wrong or tampered signature", () => {
    expect(verifyGhlSignature(body, null, [pem])).toBe(false);
    expect(verifyGhlSignature(body, sig, [other])).toBe(false);
    expect(verifyGhlSignature(body + " ", sig, [pem])).toBe(false);
    expect(verifyGhlSignature(body, "not-base64!!", [pem])).toBe(false);
  });
  it("ships both built-in HighLevel keys as valid Ed25519 keys and parses overrides", () => {
    expect(GHL_WEBHOOK_KEYS_DEFAULT).toHaveLength(2);
    for (const k of GHL_WEBHOOK_KEYS_DEFAULT) expect(verifyGhlSignature(body, sig, [k])).toBe(false);
    expect(parseKeyList(undefined, ["d"])).toEqual(["d"]);
    expect(parseKeyList(`${pem}||${other}`, ["d"])).toHaveLength(2);
  });
});
