import { useId } from "react";
import type { Brand } from "@/lib/auth/context";
import { cn } from "@/lib/ui/cn";

/** App icon: a water drop on a blue tile, cut by one clean line. */
export function LogoMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8 shrink-0", className)} aria-hidden>
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1f54f5" />
          <stop offset="1" stopColor="#4fb8ff" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id}t)`} />
      <path d="M16 6.2c0 0-6.6 7.2-6.6 12a6.6 6.6 0 0 0 13.2 0c0-4.8-6.6-12-6.6-12Z" fill="#fff" />
      <path d="M5.5 19.6 26.5 15.4" stroke={`url(#${id}t)`} strokeWidth="2.1" strokeLinecap="round" />
      <path d="M22.9 16.1 26.5 15.4" stroke="#fff" strokeOpacity=".9" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * "steady crm" wordmark. A thin slice cuts through the letters and runs out as a blue line.
 * The slice takes the colour behind the wordmark from --wm-bg (defaults to the surface colour).
 */
export function Wordmark({ className, size = "md" }: { className?: string; size?: "md" | "lg" }) {
  return (
    <span className={cn("relative inline-flex select-none items-baseline pr-[1.15em] font-semibold leading-none tracking-[-0.045em]", size === "lg" ? "text-[30px]" : "text-[19px]", className)}>
      <span className="sr-only">Steady CRM</span>
      <span aria-hidden>steady</span>
      <span aria-hidden className="ml-[0.16em] text-primary">crm</span>
      <span aria-hidden className="pointer-events-none absolute left-0 right-[1.15em] top-[49%] h-[0.09em] min-h-[2px] -translate-y-1/2 bg-[var(--wm-bg,var(--surface))]" />
      <span aria-hidden className="pointer-events-none absolute right-[0.3em] top-[49%] h-[0.09em] min-h-[2px] w-[0.95em] -translate-y-1/2 rounded-full bg-[linear-gradient(90deg,var(--primary),var(--sky))]" />
      <span aria-hidden className="pointer-events-none absolute right-[0.08em] top-[49%] size-[0.24em] -translate-y-1/2 rounded-full bg-sky shadow-[0_0_8px_var(--sky)]" />
    </span>
  );
}

export function Logo({ className, size = "md" }: { className?: string; size?: "md" | "lg" }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className={size === "lg" ? "size-11" : "size-8"} />
      <Wordmark size={size} />
    </span>
  );
}

/** Stands in for a company's logo until it has one: its first letter on its own colour. */
export function Initial({ name, brand, className }: { name: string; brand: Partial<Brand> | null; className?: string }) {
  return <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-[9px] text-[15px] font-semibold text-white", className)} style={{ background: brand?.primaryColor || "#0B2545" }}>{(name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase()}</span>;
}
