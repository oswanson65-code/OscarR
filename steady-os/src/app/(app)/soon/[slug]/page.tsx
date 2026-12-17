import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { SOON } from "@/lib/nav/items";
import { PageHeader, Badge, Card, CardBody } from "@/components/ui/basic";

export default async function Soon({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requirePage("settings.manage");
  const item = SOON[slug];
  if (!item) notFound();
  return (
    <div className="max-w-2xl">
      <PageHeader title={item.title} description={`Planned for Phase ${item.phase}`} />
      <Card>
        <CardBody className="space-y-3">
          <Badge tone="info">Not built yet</Badge>
          <p className="text-sm">{item.summary}</p>
          <p className="text-[13px] text-muted">
            This page is visible only to people who manage settings, so the rest of the team never lands on an unfinished module.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
