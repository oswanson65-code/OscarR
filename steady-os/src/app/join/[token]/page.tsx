import type { Metadata } from "next";
import Link from "next/link";
import { Logo, TabIcon } from "@/components/brand/logo";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { openInvite } from "@/lib/hq/invite";
import { JoinForm } from "./form";

export const metadata: Metadata = { title: "Join Steady HQ", robots: { index: false }, referrer: "no-referrer" };

export default async function Join({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, i = await openInvite(token);
  return (
    <div className="grid min-h-screen place-items-center bg-background px-4 py-10">
      <main className="w-full max-w-[400px]">
        <div className="mb-8 flex justify-center"><TabIcon home name="Steady Water Co." brand={null} /><Logo className="h-16" /></div>
        <div className="rounded-xl border bg-surface p-6 sm:p-7">
          {!i ? <><h1 className="text-[22px] font-semibold tracking-[-0.03em]">This link doesn’t work anymore</h1><p className="mt-1.5 text-[14px] text-muted">It expired, or it was already used. If you have an account, <Link href="/login" className="text-primary hover:underline">sign in</Link>. If not, ask your manager for a new link.</p></>
            : i.known && !i.profile_id ? <><h1 className="text-[22px] font-semibold tracking-[-0.03em]">You already have an account</h1><p className="mt-1.5 text-[14px] text-muted"><Link href="/login" className="text-primary hover:underline">Sign in</Link> with {i.email}.</p></>
            : <><h1 className="text-[22px] font-semibold tracking-[-0.03em]">{i.profile_id ? "Choose a new password" : `Welcome to ${i.company}`}</h1>
              <p className="mb-5 mt-1 text-[14px] text-muted">{i.profile_id ? "This link works once." : `${i.by ? `${i.by} added you as ${/^[aeiou]/i.test(i.title || ROLE_LABELS[i.role]) ? "an" : "a"}` : "You’re joining as"} ${(i.title || ROLE_LABELS[i.role]).toLowerCase()}. Your training is ready.`}</p>
              <JoinForm token={token} email={i.email} name={i.full_name} reset={!!i.profile_id} /></>}
        </div>
      </main>
    </div>
  );
}
