import "server-only";
import { withSystem } from "@/lib/db";

export type IntegrationStatus =
  | "connected" | "disconnected" | "pending_configuration" | "unavailable" | "sandbox" | "needs_reconnect" | "error";

export async function logActivity(connectionId: string, level: "info" | "warn" | "error", message: string, detail?: unknown) {
  await withSystem((tx) => tx`
    insert into integration_activity (connection_id, level, message, detail)
    values (${connectionId}, ${level}, ${message}, ${detail ? tx.json(detail as never) : null})`);
}

export async function markConnection(connectionId: string, status: IntegrationStatus, error?: string) {
  await withSystem((tx) => tx`
    update integration_connections set
      status = ${status},
      last_error = ${error ?? null},
      last_error_at = case when ${error ?? null}::text is null then last_error_at else now() end
    where id = ${connectionId}`);
  if (error) await logActivity(connectionId, status === "needs_reconnect" ? "error" : "warn", error);
}

export async function markSyncSuccess(connectionId: string) {
  await withSystem((tx) => tx`
    update integration_connections set last_sync_at = now(), last_success_at = now(),
      status = case when status = 'error' then 'connected' else status end
    where id = ${connectionId}`);
}
