"use client";
import { useState } from "react";
import { Check, Play, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/basic";
import { Dialog } from "@/components/ui/dialog";
import { useRun } from "@/components/backoffice/use-run";
import { setJobStatus } from "@/lib/backoffice/mutations";
import { addNote } from "@/lib/server/mutations";

/** The one thing to do next on this job. Finishing asks first when something on the checklist is still open. */
export function StopStep({ id, status, left }: { id: string; status: string; left: string[] }) {
  const { pending, run } = useRun();
  const [ask, setAsk] = useState(false);
  const go = (to: "on_the_way" | "in_progress" | "completed") => run(() => setJobStatus(id, to), () => setAsk(false));
  const big = "h-14 w-full text-[16px]";
  if (status === "scheduled") return (
    <div className="space-y-2">
      <Button className={big} disabled={pending} onClick={() => go("on_the_way")}><Truck /> {pending ? "Saving…" : "I'm on my way"}</Button>
      <Button variant="ghost" className="w-full" disabled={pending} onClick={() => go("in_progress")}>I&apos;m already here, start the job</Button>
    </div>
  );
  if (status === "on_the_way") return <Button className={big} disabled={pending} onClick={() => go("in_progress")}><Play /> {pending ? "Saving…" : "I'm here, start the job"}</Button>;
  return (
    <>
      <Button className={big} disabled={pending} onClick={() => (left.length ? setAsk(true) : go("completed"))}><Check /> {pending ? "Saving…" : "Finish job"}</Button>
      <Dialog open={ask} onOpenChange={setAsk} title={left.length === 1 ? "One step isn't ticked" : `${left.length} steps aren't ticked`} description="Tick them if they are done, or finish anyway.">
        <ul className="mb-4 list-disc space-y-1 pl-5 text-[14px]">{left.map((l) => <li key={l}>{l}</li>)}</ul>
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setAsk(false)}>Go back</Button><Button disabled={pending} onClick={() => go("completed")}>{pending ? "Saving…" : "Finish anyway"}</Button></div>
      </Dialog>
    </>
  );
}

export function OfficeNote({ contactId }: { contactId: string }) {
  const [text, setText] = useState("");
  const { pending, run } = useRun();
  return (
    <details className="text-[14px]">
      <summary className="cursor-pointer font-medium text-primary">Leave a note for the office</summary>
      <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => addNote(contactId, text), () => setText("")); }}>
        <Textarea aria-label="Note" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Parts needed, what the customer asked…" required maxLength={2000} />
        <Button variant="secondary" disabled={pending || !text.trim()}>{pending ? "Saving…" : "Save note"}</Button>
      </form>
    </details>
  );
}
