"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { report } from "@/components/ui/toast";
import { testAnthropicConnection } from "@/lib/server/ai-mutations";

export function TestAnthropicButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button variant="secondary" size="sm" disabled={pending}
      onClick={() => start(async () => { report(await testAnthropicConnection()); router.refresh(); })}>
      {pending ? "Testing…" : "Test connection"}
    </Button>
  );
}
