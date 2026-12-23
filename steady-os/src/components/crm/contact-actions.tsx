"use client";
import { useCompany } from "@/components/company";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { MessageSquareText, Phone, PhoneCall, PhoneMissed, UserX, UserCheck, Voicemail } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { report } from "@/components/ui/toast";
import { logContactAttempt, openConversation, setLeadStatus, type ActionResult } from "@/lib/server/mutations";
import { cn } from "@/lib/ui/cn";

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return { pending, run: (fn: () => Promise<ActionResult>) => start(async () => { const r = await fn(); report(r); if (r.ok) router.refresh(); }) };
}

/** Opens the phone's dialer. On a computer it opens whatever app handles phone links. */
export function CallButton({ phone, name, size = "sm", variant = "primary", className }: { phone: string; name: string } & Pick<ButtonProps, "size" | "variant" | "className">) {
  return (
    <Button asChild size={size} variant={variant} className={className}>
      <a href={`tel:${phone}`} aria-label={`Call ${name}`}><Phone aria-hidden /> Call</a>
    </Button>
  );
}

/** Opens the contact's conversation, starting one if there is none yet. */
export function MessageButton({ contactId, name, className }: { contactId: string; name: string; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button size="sm" variant="secondary" className={className} disabled={pending} aria-label={`Message ${name}`} onClick={() => start(async () => {
      const r = await openConversation(contactId);
      if (r.ok) router.push(`/conversations?f=all&c=${r.id}`); else report(r);
    })}>
      <MessageSquareText aria-hidden /> Message
    </Button>
  );
}

const OUTCOMES = [
  ["no_answer", "No answer", PhoneMissed],
  ["left_voicemail", "Voicemail", Voicemail],
  ["reached", "Reached", PhoneCall],
] as const;

/** One tap records how a call went and takes the contact off the list until the next call is due. */
export function CallOutcomes({ contactId, className }: { contactId: string; className?: string }) {
  const { pending, run } = useRun();
  return (
    <div role="group" aria-label="How did the call go?" className={cn("flex gap-1", className)}>
      {OUTCOMES.map(([id, label, Icon]) => (
        <Button key={id} size="sm" variant="secondary" disabled={pending} onClick={() => run(() => logContactAttempt(contactId, id))} className="flex-1 px-2.5 sm:flex-none">
          <Icon aria-hidden /> {label}
        </Button>
      ))}
    </div>
  );
}

export function LeadStatusButton({ contactId, isLead, className }: { contactId: string; isLead: boolean; className?: string }) {
  const { company } = useCompany();
  const { pending, run } = useRun();
  return (
    <Button size="sm" variant="ghost" className={className} disabled={pending} onClick={() => run(() => setLeadStatus(contactId, !isLead))}
      title={isLead ? `Set aside: stops counting as a lead.${company.features.gohighlevel ? " Nothing changes in GoHighLevel." : ""}` : undefined}>
      {isLead ? <><UserX aria-hidden /> Not a lead</> : <><UserCheck aria-hidden /> This is a lead</>}
    </Button>
  );
}
