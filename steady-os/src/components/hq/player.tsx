"use client";
import { useEffect, useRef, useState } from "react";
import { Check, CircleAlert, Maximize } from "lucide-react";
import { saveWork } from "@/app/(app)/hq-actions";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/backoffice/use-run";

/** Tells whoever looks after the library, instead of leaving someone in front of a file that won't open. */
export function Report({ id, title, plain }: { id: string; title: string; plain?: boolean }) {
  const { pending, run } = useRun(), [sent, setSent] = useState(false);
  if (sent) return <span role="status" className="inline-flex items-center gap-1.5 text-[13px] text-muted"><Check className="size-3.5 text-success" /> Reported. Your manager will see it.</span>;
  return <Button variant={plain ? "secondary" : "link"} size="sm" disabled={pending} onClick={() => run(() => saveWork({ kind: "question", title: `Can’t open: ${title}`.slice(0, 400), item_ids: [id] }), () => setSent(true))}>{plain ? "Tell a manager" : "Won’t open? Tell a manager"}</Button>;
}
export function Unavailable({ id, title, why, children }: { id: string; title: string; why: string; children?: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-4"><CircleAlert className="size-5 shrink-0 text-warning" aria-hidden /><p className="min-w-0 flex-1 basis-56 text-[14.5px]">{why}</p><span className="flex flex-wrap gap-2">{children}<Report id={id} title={title} plain /></span></div>;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
/** Remembers the place and the speed on this device. */
export function Player({ id, title, src }: { id: string; title: string; src: string }) {
  const v = useRef<HTMLVideoElement>(null), last = useRef(0), [bad, setBad] = useState(false), [speed, setSpeed] = useState(1), key = `steady.video.${id}`;
  useEffect(() => { const s = Number(localStorage.getItem("steady.speed")); if (SPEEDS.includes(s)) queueMicrotask(() => setSpeed(s)); }, []);
  useEffect(() => { if (v.current) v.current.playbackRate = speed; }, [speed]);
  const resume = (e: HTMLVideoElement) => { const p = Number(localStorage.getItem(key)); if (p > 5 && p < e.duration - 10 && e.currentTime < 1) e.currentTime = p; };
  const keep = (t: number) => { last.current = t; localStorage.setItem(key, String(Math.floor(t))); };
  // A fast connection can load the video, or fail to, before the page is interactive. Those moments are caught up on here.
  useEffect(() => { const e = v.current; if (e?.error) queueMicrotask(() => setBad(true)); else if (e && e.readyState > 0) resume(e); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (bad) return <Unavailable id={id} title={title} why="This video didn’t play. Your browser may not support its format, or the connection dropped."><Button size="sm" variant="secondary" onClick={() => setBad(false)}>Try again</Button></Unavailable>;
  return (
    <div>
      <video ref={v} src={src} title={title} controls playsInline preload="metadata" className="max-h-[70vh] w-full rounded-lg bg-black" onError={() => setBad(true)}
        onLoadedMetadata={(e) => { resume(e.currentTarget); e.currentTarget.playbackRate = speed; }}
        onTimeUpdate={(e) => { const t = e.currentTarget.currentTime; if (Math.abs(t - last.current) > 4) keep(t); }} onPause={(e) => keep(e.currentTarget.currentTime)} onEnded={() => localStorage.removeItem(key)} />
      <div className="mt-2 flex items-center gap-1 text-[13px]"><span className="mr-1 text-muted">Speed</span>{SPEEDS.map((s) => <button key={s} type="button" aria-pressed={speed === s} onClick={() => { setSpeed(s); localStorage.setItem("steady.speed", String(s)); }} className={`h-9 rounded-lg px-2.5 ${speed === s ? "bg-primary-soft font-medium text-primary" : "text-muted hover:text-foreground"}`}>{s}x</button>)}
        <button type="button" onClick={() => { const e = v.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null; if (e?.requestFullscreen) void e.requestFullscreen(); else e?.webkitEnterFullscreen?.(); }} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-muted hover:text-foreground"><Maximize className="size-4" /> Full screen</button></div>
    </div>
  );
}
