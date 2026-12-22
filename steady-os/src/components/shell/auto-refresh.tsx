"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Keeps a screen current while it is open: reloads its data on a timer, and when someone comes back to the tab. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      last = Date.now();
      router.refresh();
    };
    const timer = setInterval(refresh, seconds * 1000);
    const onVisible = () => { if (Date.now() - last > 15_000) refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [router, seconds]);
  return null;
}
