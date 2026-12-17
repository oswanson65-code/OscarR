"use client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/basic";
import { magicLink, passwordSignIn, type LoginState } from "./actions";

export function LoginForms() {
  const [mode, setMode] = useState<"password" | "link">("password");
  const [pwState, pwAction, pwPending] = useActionState<LoginState, FormData>(passwordSignIn, {});
  const [linkState, linkAction, linkPending] = useActionState<LoginState, FormData>(magicLink, {});

  return (
    <div className="rounded-lg border bg-surface p-4">
      <div className="mb-4 grid grid-cols-2 rounded-md bg-surface-muted p-0.5 text-[13px]" role="tablist">
        {(["password", "link"] as const).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
            className={`rounded px-2 py-1.5 ${mode === m ? "bg-surface font-medium shadow-sm" : "text-muted"}`}>
            {m === "password" ? "Password" : "Email link"}
          </button>
        ))}
      </div>
      {mode === "password" ? (
        <form action={pwAction} className="space-y-3">
          <div className="space-y-1"><Label htmlFor="email">Email</Label><Input id="email" name="email" type="email" autoComplete="email" required /></div>
          <div className="space-y-1"><Label htmlFor="password">Password</Label><Input id="password" name="password" type="password" autoComplete="current-password" required minLength={8} /></div>
          {pwState.error && <p role="alert" className="text-[13px] text-danger">{pwState.error}</p>}
          <Button className="w-full" disabled={pwPending}>{pwPending ? "Signing in…" : "Sign in"}</Button>
        </form>
      ) : linkState.sent ? (
        <p role="status" className="text-[13px]">If that email has an account, a sign-in link is on its way. It expires in one hour.</p>
      ) : (
        <form action={linkAction} className="space-y-3">
          <div className="space-y-1"><Label htmlFor="link-email">Email</Label><Input id="link-email" name="email" type="email" autoComplete="email" required /></div>
          {linkState.error && <p role="alert" className="text-[13px] text-danger">{linkState.error}</p>}
          <Button className="w-full" disabled={linkPending}>{linkPending ? "Sending…" : "Email me a sign-in link"}</Button>
          <p className="text-[12px] text-muted">Use this link to set or reset your password from Settings after you sign in.</p>
        </form>
      )}
    </div>
  );
}
