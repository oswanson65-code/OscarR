import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { devAuthAllowed, env } from "@/lib/env";
import { sql } from "@/lib/db";
import { LoginForms } from "./forms";
import { Logo } from "@/components/brand/logo";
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
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-background px-4 py-10">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_15%_0%,color-mix(in_srgb,var(--sky)_22%,transparent),transparent_70%),radial-gradient(50%_45%_at_100%_100%,color-mix(in_srgb,var(--primary)_18%,transparent),transparent_70%)]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[.35] [background-image:linear-gradient(var(--border)_1px,transparent_1px),linear-gradient(90deg,var(--border)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(70%_60%_at_50%_40%,black,transparent)]" />
      <div className="relative w-full max-w-[400px]">
        <div className="mb-8 flex justify-center [--wm-bg:var(--background)]">
          <Logo size="lg" />
        </div>
        <div className="rounded-[22px] border bg-surface p-6 shadow-pop sm:p-7">
          <h1 className="text-[22px] font-semibold tracking-[-0.03em]">Welcome back</h1>
          <p className="mb-5 mt-1 text-[13.5px] text-muted">Sign in to Steady Water Co. Accounts are created by invitation from an owner.</p>
          {dev ? (
            <div>
              <p className="mb-3 rounded-xl bg-warning/10 px-3 py-2 text-[12px] text-warning">
                Local development sign-in. This option exists only on localhost and is refused on any deployed site.
              </p>
              {devUsers.length === 0 && <p className="text-[13px] text-muted">No users yet. Run <code>npm run db:seed-demo</code>.</p>}
              <div className="max-h-[50vh] space-y-2 overflow-y-auto">
                {devUsers.map((u) => (
                  <form key={u.id} action={devSignIn}>
                    <input type="hidden" name="userId" value={u.id} />
                    <button className="w-full rounded-xl border px-3.5 py-2.5 text-left text-[13px] transition-colors hover:border-primary/40 hover:bg-primary-soft/40">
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
        <p className="mt-6 text-center text-[12px] text-muted">Steady Water Co. · Charlotte, NC</p>
      </div>
    </div>
  );
}
