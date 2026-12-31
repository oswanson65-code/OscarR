import LibraryPage from "../library/page";
import type { Filters } from "@/lib/hq/data";

export const metadata = { title: "SOPs" };
export default async function Sops({ searchParams }: { searchParams: Promise<Filters> }) {
  const f = await searchParams;
  return <LibraryPage searchParams={Promise.resolve({ ...f, kind: "sop" })} />;
}
