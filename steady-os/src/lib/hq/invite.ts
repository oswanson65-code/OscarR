import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { withSystem } from "@/lib/db";
import { env } from "@/lib/env";
import type { Role } from "@/lib/auth/permissions";

/** A personal link. Only its hash is stored, so nobody can read a working link out of the database. */
export function newLink(): { url: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { url: new URL(`/join/${token}`, env().APP_URL).toString(), hash: hashLink(token) };
}
export const hashLink = (token: string) => createHash("sha256").update(token).digest("hex");

export type OpenInvite = { id: string; email: string; full_name: string; role: Role; title: string; company: string; profile_id: string | null; known: boolean; by: string | null };
/** The invitation behind a link, while it is unused and in date. */
export async function openInvite(token: string): Promise<OpenInvite | null> {
  if (!/^[\w-]{43}$/.test(token)) return null;
  const [i] = await withSystem((tx) => tx<OpenInvite[]>`
    select i.id, i.email::text, i.full_name, i.role, i.title, coalesce(nullif(o.brand->>'displayName', ''), o.name) as company, i.profile_id, p.full_name as by,
      exists (select 1 from profiles x where x.email = i.email) as known
    from invitations i join organizations o on o.id = i.organization_id left join profiles p on p.id = i.invited_by
    where i.token_hash = ${hashLink(token)} and i.accepted_at is null and i.expires_at > now()`);
  return i ?? null;
}
