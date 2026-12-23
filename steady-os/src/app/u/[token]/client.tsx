"use client";
import { useState } from "react";
import { Card } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { useRun } from "@/components/backoffice/use-run";
import { unsubscribePublic } from "@/lib/own/mutations";

export function Unsubscribe({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const { pending, run } = useRun();
  return (
    <Card className="space-y-4 p-6">
      <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{done ? "You're unsubscribed" : "Stop these emails?"}</h1>
      <p className="text-[14.5px] text-muted">{done ? "We won't email you again." : "You won't get any more email from us."}</p>
      {!done && <Button disabled={pending} onClick={() => run(() => unsubscribePublic(token), () => setDone(true))}>Stop emails</Button>}
      <Toaster />
    </Card>
  );
}
