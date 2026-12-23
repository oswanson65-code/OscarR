import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { priceBook } from "@/lib/backoffice/queries";
import { CATEGORIES, usd } from "@/lib/backoffice/types";
import { ItemButton } from "./client";

export const metadata = { title: "Price book" };
export default async function PriceBookPage() {
  const ctx = await requirePage("billing.view");
  const items = await withUser(ctx.userId, (tx) => priceBook(tx, ctx.location.id, true));
  const canEdit = ctx.permissions.has("billing.edit");
  return (
    <div>
      <PageHeader title="Price book" description="What you sell, once. Pick from it on every estimate, job and invoice." actions={canEdit && <ItemButton />} />
      {items.length === 0 ? <EmptyState title="Your price book is empty" body="Add the systems, installs, filters and salt you sell. Changing a price later never changes an estimate you already sent." /> : (
        <Card className="overflow-hidden"><Table>
          <thead><tr><Th>Item</Th><Th className="hidden sm:table-cell">Category</Th><Th className="text-right">Price</Th><Th className="hidden text-right md:table-cell">Cost</Th><Th className="hidden text-right md:table-cell">Margin</Th>{canEdit && <Th><span className="sr-only">Edit</span></Th>}</tr></thead>
          <tbody>{items.map((i) => (
            <tr key={i.id} className={i.active ? "" : "opacity-55"}>
              <Td><div className="font-medium">{i.name} {!i.active && <Badge>Not sold</Badge>}</div>{i.description && <div className="max-w-xl text-[12.5px] text-muted">{i.description}</div>}</Td>
              <Td className="hidden text-muted sm:table-cell">{say(CATEGORIES[i.category as keyof typeof CATEGORIES], ctx.company)}</Td><Td className="tabular text-right font-medium">{usd(i.price)}</Td>
              <Td className="tabular hidden text-right text-muted md:table-cell">{i.cost == null ? "—" : usd(i.cost)}</Td>
              <Td className="tabular hidden text-right md:table-cell">{i.cost == null || i.price === 0 ? "—" : `${Math.round(((i.price - i.cost) / i.price) * 100)}%`}</Td>
              {canEdit && <Td className="text-right"><ItemButton item={i} /></Td>}
            </tr>))}</tbody>
        </Table></Card>
      )}
    </div>
  );
}
