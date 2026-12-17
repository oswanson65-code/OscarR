import { scoreBand } from "@/lib/scoring/lead-score";
import { cn } from "@/lib/ui/cn";

const TONES = {
  danger: "bg-danger/12 text-danger",
  warning: "bg-warning/12 text-warning",
  info: "bg-accent/15 text-primary",
  neutral: "bg-surface-muted text-muted",
} as const;

/** Lead score pill: the number plus its band (Hot, Warm, Cool, Cold). Overridden scores carry a marker. */
export function ScoreBadge({ score, overridden = false, className, title }: { score: number | null | undefined; overridden?: boolean; className?: string; title?: string }) {
  if (score == null) return <span className={cn("text-[12px] text-muted", className)}>—</span>;
  const b = scoreBand(score);
  return (
    <span
      title={title ?? `Lead score ${score} (${b.label})${overridden ? ", set by hand" : ""}`}
      className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] font-medium tabular-nums", TONES[b.tone], className)}
    >
      {score}<span className="font-normal opacity-80">{b.label}{overridden ? "*" : ""}</span>
    </span>
  );
}
