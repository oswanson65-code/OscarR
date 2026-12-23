import { notFound } from "next/navigation";
import { readUnsubscribeToken } from "@/lib/own/unsubscribe";
import { Unsubscribe } from "./client";

export const metadata = { title: { absolute: "Stop emails" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!readUnsubscribeToken(token)) notFound();
  return <main id="main" className="mx-auto max-w-md px-4 py-16"><Unsubscribe token={token} /></main>;
}
