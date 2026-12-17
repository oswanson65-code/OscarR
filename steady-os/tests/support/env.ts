// Test environment. The integration tests use a dedicated local database (steady_test) and a mock GoHighLevel server.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/steady_test";
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.APP_URL = "http://localhost:3000";
process.env.AUTH_MODE = "supabase";
process.env.GHL_CLIENT_ID = "test-client";
process.env.GHL_CLIENT_SECRET = "test-secret";

// Mock GoHighLevel server (tests/support/mock-ghl.ts) and a test webhook signing key.
import { generateKeyPairSync } from "node:crypto";
process.env.GHL_API_BASE = "http://127.0.0.1:4599";
const kp = generateKeyPairSync("ed25519");
process.env.GHL_WEBHOOK_PUBLIC_KEYS = kp.publicKey.export({ type: "spki", format: "pem" }).toString();
(globalThis as { __webhookPrivateKey?: unknown }).__webhookPrivateKey = kp.privateKey;
