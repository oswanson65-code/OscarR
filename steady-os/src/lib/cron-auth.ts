import "server-only";
import { bearerMatches, internalSecrets } from "@/lib/secrets";

/** Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`; Steady OS's own worker hand-offs use a derived secret. */
export function cronAuthorized(header: string | null): boolean {
  return bearerMatches(header, internalSecrets());
}
