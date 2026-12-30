"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div role="alert" className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-[22px] font-semibold tracking-[-0.02em]">This page didn&apos;t load</h1>
      <p className="mt-2 text-[14px] text-muted">Check your connection and try again. Anything you already saved is safe.</p>
      <div className="mt-5 flex justify-center gap-2"><Button onClick={reset}>Try again</Button><Button asChild variant="secondary"><Link href="/">Go home</Link></Button></div>
      {error.digest && <p className="mt-6 text-[12px] text-muted">If it keeps happening, tell your manager this code: {error.digest}</p>}
    </div>
  );
}
