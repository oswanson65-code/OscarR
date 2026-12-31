import type { AppContext } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { people } from "@/lib/hq/data";
import type { Content } from "@/lib/hq/types";
import { Editor } from "@/components/hq/editor";

/** Loads what the editor needs around one document. */
export async function EditPage({ ctx, content, ...p }: { ctx: AppContext; content: Content; id?: string; slug?: string; base?: string; status?: string; local: boolean }) {
  const d = await withUser(ctx.userId, async (tx) => {
    const ids = (content.links ?? []).map((l) => l.to);
    return {
      names: ids.length ? await tx<{ id: string; title: string }[]>`select id, title from hq_items where id = any(${ids}::uuid[])` : [],
      courses: await tx<{ id: string; title: string }[]>`select id, title from hq_items where organization_id = ${ctx.organization.id} and kind = 'course' and status <> 'archived' and (location_id is null or location_id = ${ctx.location.id}) order by title`,
      products: await tx<{ id: string; title: string }[]>`select coalesce(data->>'id', slug) as id, title from hq_items where organization_id = ${ctx.organization.id} and kind = 'product' and status <> 'archived' and location_id is null order by title`,
      team: await people(tx, ctx), users: p.id ? (await tx<{ n: number }[]>`select count(*)::int as n from hq_links where to_id = ${p.id}`)[0].n : 0,
    };
  });
  return <Editor {...p} initial={content} names={Object.fromEntries(d.names.map((n) => [n.id, n.title]))} products={[...d.products]} courses={d.courses.filter((c) => c.id !== p.id)} people={d.team.map((x) => ({ id: x.id, name: x.name }))} users={d.users} place={ctx.location.name}
    can={{ approve: ctx.permissions.has("hq.standards"), managers: ctx.permissions.has("hq.manage"), founder: ctx.permissions.has("hq.founder") }} />;
}
