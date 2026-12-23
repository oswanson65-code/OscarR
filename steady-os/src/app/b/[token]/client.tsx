"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { useRun } from "@/components/backoffice/use-run";
import { cancelPublicVisit } from "@/lib/own/mutations";

export function CancelVisit({ token }: { token: string }) {
  const [sure, setSure] = useState(false);
  const { pending, run } = useRun();
  return (
    <div className="mt-3 flex gap-2">
      {sure ? <><Button variant="danger" disabled={pending} onClick={() => run(() => cancelPublicVisit(token))}>Yes, cancel it</Button><Button variant="secondary" onClick={() => setSure(false)}>Keep it</Button></>
        : <Button variant="secondary" onClick={() => setSure(true)}>Cancel this visit</Button>}
      <Toaster />
    </div>
  );
}
