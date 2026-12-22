"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { report } from "@/components/ui/toast";
import type { Result } from "@/lib/backoffice/mutations";

/** Runs a back office action, shows the outcome, and follows where it leads. */
export function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<Result>, done?: () => void) => start(async () => {
    const r = await fn();
    report(r);
    if (!r.ok) return;
    done?.();
    if (r.href) router.push(r.href); else router.refresh();
  });
  return { pending, run };
}
