import { getAppContext, requirePage } from "@/lib/auth/context";
import { Headquarters } from "@/components/hq/home";
import { RoleHome } from "@/components/home/role-home";

// The layout's title template doesn't reach a page in its own folder.
export const generateMetadata = async () => ({ title: { absolute: `Home · ${(await getAppContext())?.company.product ?? "Steady HQ"}` } });

export default async function Home({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const ctx = await requirePage();
  return ctx.company.home ? <Headquarters ctx={ctx} /> : <RoleHome as={(await searchParams).as} base="/" />;
}
