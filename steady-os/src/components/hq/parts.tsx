import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Bookmark, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/basic";
import { NavIcon } from "@/components/shell/icons";
import { DEPTS, hrefFor, KINDS, STATUS, type ItemRow, type Status } from "@/lib/hq/types";
import { cn } from "@/lib/ui/cn";

/** One heading size for every block, so pages read the same everywhere. */
export function Block({ title, href, link = "See all", children, id }: { title: string; href?: string; link?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="mb-1.5 flex items-baseline justify-between gap-3"><h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>{href && <Link href={href} className="text-[13px] font-medium text-primary hover:underline" aria-label={`${link}: ${title}`}>{link}</Link>}</div>
      {children}
    </section>
  );
}
export const Rows = ({ children, className }: { children: React.ReactNode; className?: string }) => <ul className={cn("divide-y border-y", className)}>{children}</ul>;
export const None = ({ children }: { children: React.ReactNode }) => <p className="border-y py-3 text-[14px] text-muted">{children}</p>;

export function Row({ href, icon, title, detail, right, alert }: { href: string; icon?: string; title: string; detail?: React.ReactNode; right?: React.ReactNode; alert?: boolean }) {
  return (
    <li><Link href={href} className="group flex min-h-12 items-center gap-3 py-2 hover:bg-surface-muted/60 sm:px-2">
      {icon && <NavIcon name={icon} className="size-[17px] shrink-0 text-muted group-hover:text-primary" />}
      <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium group-hover:text-primary">{title}</span>{detail && <span className={cn("block truncate text-[12.5px] text-muted", alert && "text-danger")}>{detail}</span>}</span>
      {right}<ChevronRight className="size-4 shrink-0 text-muted/60" aria-hidden />
    </Link></li>
  );
}
export const StatusBadge = ({ status }: { status: Status }) => (status === "approved" ? null : <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>);

export function ItemRows({ items, dept = true }: { items: ItemRow[]; dept?: boolean }) {
  return (
    <Rows>{items.map((i) => (
      <Row key={i.id} href={hrefFor(i)} icon={KINDS[i.kind].icon} title={i.title} detail={[KINDS[i.kind].label, dept && DEPTS[i.department], i.location_id && "Local version", i.summary].filter(Boolean).join(" · ")}
        right={<>{i.saved && <Bookmark className="size-3.5 shrink-0 fill-primary text-primary" aria-label="Saved" />}{i.level !== "team" && <Badge>{i.level === "founder" ? "Founder" : "Managers"}</Badge>}<StatusBadge status={i.status} /></>} />))}</Rows>
  );
}

export const Markdown = ({ children }: { children: string }) => (
  <div className="prose-steady text-[15px] leading-relaxed">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => {
      if (!href) return <>{children}</>;
      if (href.startsWith("/") && !href.startsWith("//")) return <Link href={href} className="text-primary underline-offset-2 hover:underline">{children}</Link>;
      return <a href={href} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">{children}</a>;
    } }}>{children}</ReactMarkdown>
  </div>
);

export function Bar({ value, of, label }: { value: number; of: number; label: string }) {
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={value} className="h-1.5 overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${of ? (value / of) * 100 : 0}%` }} /></div>;
}
export const day = (d: string | Date | null) => (d ? new Date(typeof d === "string" ? `${d}T12:00:00Z` : d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");
export const longDay = (d: Date | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "");
