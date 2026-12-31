"use client";
import { useActionState } from "react";
import { Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { join, type JoinState } from "./actions";

export function JoinForm({ token, email, name, reset }: { token: string; email: string; name: string; reset: boolean }) {
  const [state, send, pending] = useActionState<JoinState, FormData>(join, {});
  return (
    <form action={send} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <div className="flex flex-col gap-1"><Label htmlFor="j-email">Email</Label><Input id="j-email" name="username" autoComplete="username" value={email} readOnly className="bg-surface-muted" /></div>
      {reset ? <input type="hidden" name="name" value={name || email} /> : <div className="flex flex-col gap-1"><Label htmlFor="j-name">Your name</Label><Input id="j-name" name="name" required minLength={2} autoComplete="name" defaultValue={name} /></div>}
      <div className="flex flex-col gap-1"><Label htmlFor="j-pass">{reset ? "New password" : "Create a password"}</Label><Input id="j-pass" name="password" type="password" required minLength={10} autoComplete="new-password" aria-describedby="j-hint" /><p id="j-hint" className="text-[12.5px] text-muted">At least 10 characters. You’ll use it with your email next time.</p></div>
      {state.error && <p role="alert" className="text-[13.5px] text-danger">{state.error}</p>}
      <Button type="submit" className="h-11 w-full" disabled={pending}>{pending ? "Opening…" : reset ? "Save and sign in" : "Start"}</Button>
    </form>
  );
}
