"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/ui/cn";

type T = { id: number; text: string; tone: "success" | "error" };

export function toast(text: string, tone: T["tone"] = "success") {
  window.dispatchEvent(new CustomEvent("steady:toast", { detail: { text, tone } }));
}

export function Toaster() {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as Omit<T, "id">;
      const id = Date.now() + Math.random();
      setItems((x) => [...x, { id, ...d }]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4500);
    };
    window.addEventListener("steady:toast", on);
    return () => window.removeEventListener("steady:toast", on);
  }, []);
  return (
    <div aria-live="polite" className="fixed bottom-20 right-4 z-[60] flex flex-col gap-2 md:bottom-4">
      {items.map((t) => (
        <div key={t.id} role={t.tone === "error" ? "alert" : "status"}
          className={cn("rounded-xl border bg-surface px-4 py-2.5 text-[13.5px] font-medium shadow-pop", t.tone === "error" ? "border-danger/40 text-danger" : "")}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** Runs a server action result through a toast. */
export function report(r: { ok: boolean; message?: string; error?: string }) {
  if (r.ok) {
    if (r.message) toast(r.message);
  } else toast(r.error ?? "Something went wrong", "error");
}
