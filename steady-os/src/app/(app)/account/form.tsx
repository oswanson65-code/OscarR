"use client";
import { useState } from "react";
import { Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { useRun } from "@/components/backoffice/use-run";
import { saveName, savePassword } from "./actions";

export function AccountForms({ name }: { name: string }) {
  const { pending, run } = useRun();
  const [n, setN] = useState(name), [p, setP] = useState("");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); run(() => saveName(n)); }}><Label htmlFor="a-name">Name</Label><div className="flex gap-2"><Input id="a-name" autoComplete="name" value={n} onChange={(e) => setN(e.target.value)} /><Button type="submit" variant="secondary" disabled={pending || n === name}>Save</Button></div></form>
      <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); run(() => savePassword(p), () => setP("")); }}><Label htmlFor="a-pass">New password</Label><div className="flex gap-2"><Input id="a-pass" type="password" autoComplete="new-password" value={p} onChange={(e) => setP(e.target.value)} /><Button type="submit" variant="secondary" disabled={pending || p.length < 10}>Change</Button></div></form>
    </div>
  );
}
