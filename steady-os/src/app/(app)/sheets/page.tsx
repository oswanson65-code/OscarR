import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { sheetsFor } from "@/lib/nav/items";
import { Row, Rows } from "@/components/hq/parts";
import { PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Cheat Sheets" };
export default async function Sheets() {
  const s = sheetsFor((await requirePage("hq.view")).roles);
  if (s.sales !== s.field) redirect(s.sales ? "/sales" : "/field");
  if (!s.sales) redirect("/forbidden");
  return <div className="mx-auto max-w-3xl"><PageHeader title="Cheat Sheets" /><Rows><Row href="/sales" icon="PhoneCall" title="Live sales call" detail="What to say and ask, objections, products and the next step" /><Row href="/field" icon="Wrench" title="Installer field sheet" detail="Find a system, its video and manual, the checklist, photos and who to call" /></Rows></div>;
}
