"use client";
import { useState } from "react";
import { useRun } from "@/components/backoffice/use-run";
import { Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { connectFlyra, disconnectFlyra, syncFlyra } from "./flyra-actions";

export function FlyraKeyForm() {
  const [key, setKey] = useState("");
  const { pending, run } = useRun();
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => connectFlyra(key)); }}>
      <Label htmlFor="flyra-key">Flyra key</Label>
      <div className="flex gap-2">
        <Input id="flyra-key" type="password" autoComplete="off" spellCheck={false} placeholder="flr_live_…" value={key} onChange={(e) => setKey(e.target.value)} required />
        <Button disabled={pending}>{pending ? "Checking…" : "Connect"}</Button>
      </div>
    </form>
  );
}

export function FlyraControls() {
  const { pending, run } = useRun();
  const [sure, setSure] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={pending} onClick={() => run(() => syncFlyra())}>Refresh now</Button>
      {sure ? <><Button variant="secondary" className="text-danger" disabled={pending} onClick={() => run(() => disconnectFlyra())}>Yes, disconnect</Button><Button variant="ghost" onClick={() => setSure(false)}>Keep it</Button></>
        : <Button variant="ghost" className="text-danger" onClick={() => setSure(true)}>Disconnect</Button>}
    </div>
  );
}
