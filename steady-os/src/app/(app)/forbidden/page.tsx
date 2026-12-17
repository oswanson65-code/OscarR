import Link from "next/link";
import { EmptyState } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <EmptyState
      title="You do not have access to this page"
      body="Your role does not include this module. Ask an owner if you need it."
      action={<Button asChild variant="secondary"><Link href="/actions">Go to your action center</Link></Button>}
    />
  );
}
