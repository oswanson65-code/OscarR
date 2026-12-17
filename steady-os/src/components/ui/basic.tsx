import { cn } from "@/lib/ui/cn";

export function Card({ className, ...p }: React.ComponentProps<"div">) {
  return <div className={cn("rounded-2xl border bg-surface shadow-card", className)} {...p} />;
}
export function CardHeader({ className, ...p }: React.ComponentProps<"div">) {
  return <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 pt-4 pb-3", className)} {...p} />;
}
export function CardTitle({ className, ...p }: React.ComponentProps<"h2">) {
  return <h2 className={cn("text-[15px] font-semibold tracking-[-0.01em]", className)} {...p} />;
}
export function CardBody({ className, ...p }: React.ComponentProps<"div">) {
  return <div className={cn("px-5 pb-5 pt-1", className)} {...p} />;
}

export function Input({ className, ...p }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-10 w-full rounded-lg border bg-surface px-3 text-[14px] transition-shadow placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15 disabled:opacity-60",
        className,
      )}
      {...p}
    />
  );
}
export function Textarea({ className, ...p }: React.ComponentProps<"textarea">) {
  return <textarea className={cn("w-full rounded-lg border bg-surface px-3 py-2 text-[14px] transition-shadow placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15", className)} {...p} />;
}
export function Select({ className, ...p }: React.ComponentProps<"select">) {
  return <select className={cn("h-10 rounded-lg border bg-surface px-2.5 text-[14px] focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15", className)} {...p} />;
}
export function Label({ className, ...p }: React.ComponentProps<"label">) {
  return <label className={cn("text-[13px] font-medium", className)} {...p} />;
}

const tones = {
  neutral: "bg-surface-muted text-muted",
  info: "bg-primary-soft text-primary",
  success: "bg-success/12 text-success",
  warning: "bg-warning/12 text-warning",
  danger: "bg-danger/12 text-danger",
} as const;
export function Badge({ tone = "neutral", className, ...p }: React.ComponentProps<"span"> & { tone?: keyof typeof tones }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-medium", tones[tone], className)} {...p} />;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] md:text-[30px]">{title}</h1>
        {description && <p className="mt-1 text-[14px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed bg-surface/60 px-6 py-14 text-center">
      <p className="text-sm font-medium">{title}</p>
      {body && <p className="mt-1 max-w-md text-sm text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Table({ className, ...p }: React.ComponentProps<"table">) {
  return (
    <div className="overflow-x-auto">
      <table className={cn("w-full text-sm", className)} {...p} />
    </div>
  );
}
export function Th({ className, ...p }: React.ComponentProps<"th">) {
  return <th className={cn("border-b bg-surface-muted/50 px-3 py-2.5 text-left text-[12px] font-medium text-muted first:rounded-tl-lg last:rounded-tr-lg", className)} {...p} />;
}
export function Td({ className, ...p }: React.ComponentProps<"td">) {
  return <td className={cn("border-b px-3 py-3 align-middle", className)} {...p} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-surface-muted", className)} />;
}
