import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { devAuthAllowed, env } from "@/lib/env";
import { sql } from "@/lib/db";
import { LoginForms } from "./forms";
import { devSignIn } from "./actions";
import { ROLE_LABELS, type Role } from "@/lib/auth/permissions";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await getAppContext()) redirect("/");
  const dev = env().AUTH_MODE === "dev" && devAuthAllowed();
  const devUsers = dev
    ? await sql()<{ id: string; email: string; full_name: string | null; role: Role }[]>`
        select distinct on (p.id) p.id, p.email::text, p.full_name, m.role from profiles p
        join memberships m on m.profile_id = p.id order by p.id, m.role`
    : [];

  return (
    <div className="grid min-h-screen place-items-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <div className="grid size-8 place-items-center rounded bg-primary text-sm font-bold text-primary-foreground">S</div>
          <div>
            <div className="text-sm font-semibold">Steady OS</div>
            <div className="text-[12px] text-muted">Steady Water Co.</div>
          </div>
        </div>
        <h1 className="text-lg font-semibold">Sign in</h1>
        <p className="mb-5 text-[13px] text-muted">Accounts are created by invitation from an owner.</p>
        {dev ? (
          <div className="rounded-lg border bg-surface p-4">
            <p className="mb-3 rounded bg-warning/10 px-2 py-1.5 text-[12px] text-warning">
              Local development sign-in. This option exists only on localhost and is refused on any deployed site.
            </p>
            {devUsers.length === 0 && <p className="text-[13px] text-muted">No users yet. Run <code>npm run db:seed-demo</code>.</p>}
            <div className="space-y-2">
              {devUsers.map((u) => (
                <form key={u.id} action={devSignIn}>
                  <input type="hidden" name="userId" value={u.id} />
                  <button className="w-full rounded-md border px-3 py-2 text-left text-[13px] hover:bg-surface-muted">
                    <div className="font-medium">{u.full_name ?? u.email}</div>
                    <div className="text-[12px] text-muted">{ROLE_LABELS[u.role]} · {u.email}</div>
                  </button>
                </form>
              ))}
            </div>
          </div>
        ) : (
          <LoginForms />
        )}
      </div>
    </div>
  );
}
