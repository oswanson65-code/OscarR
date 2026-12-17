import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/context";

export default async function Home() {
  const ctx = await requirePage();
  redirect(ctx.permissions.has("dashboard.view") ? "/dashboard" : "/actions");
}
