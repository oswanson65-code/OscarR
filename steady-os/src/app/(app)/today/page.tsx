import { redirect } from "next/navigation";
import { RoleHome } from "@/components/home/role-home";
import { requirePage } from "@/lib/auth/context";
import { homesFor } from "@/lib/home/kinds";

export const metadata = { title: "Today" };

export default async function Today({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const ctx = await requirePage();
  if (!ctx.company.home || homesFor(ctx.roles).length === 0) redirect("/");
  return <RoleHome as={(await searchParams).as} base="/today" />;
}
