import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/context";
import { withSystem } from "@/lib/db";
import { Badge, Card, CardBody, CardHeader, CardTitle, PageHeader } from "@/components/ui/basic";
import { FEATURE_IDS, TEMPLATES, toCompany, type CompanyRow } from "@/lib/company/profile";
import { AddCompany, FeatureSwitch, OpenCompany } from "./client";

export const metadata = { title: "Companies" };

/** Every company on the platform. Only names and features are read here, never a company's customers. */
export default async function CompaniesPage() {
  const ctx = await requirePage();
  if (!ctx.platformAdmin) redirect("/forbidden");
  const rows = await withSystem((tx) => tx<CompanyRow[]>`select id, name, brand, template, is_home, profile, features from organizations order by is_home desc, created_at`);
  return (
    <div>
      <PageHeader title="Companies" description="Each company has its own customers, team, words and features. Nobody sees another company's records unless they are given a role there." actions={<AddCompany timezone={ctx.location.timezone} />} />
      <div className="grid gap-4 md:grid-cols-2">
        {rows.map((r) => {
          const c = toCompany(r);
          const home = ctx.locations.find((l) => l.organizationId === c.id);
          return (
            <Card key={c.id}>
              <CardHeader>
                <div><CardTitle>{c.name}</CardTitle><p className="text-[12.5px] text-muted">{TEMPLATES[c.template].label}</p></div>
                {c.id === ctx.organization.id ? <Badge tone="success">Open now</Badge> : home ? <OpenCompany locationId={home.id} name={c.name} /> : <span className="text-[12.5px] text-muted">You have no role here</span>}
              </CardHeader>
              <CardBody><fieldset className="space-y-2"><legend className="mb-1 text-[13px] font-medium">What it uses</legend>{FEATURE_IDS.map((f) => <FeatureSwitch key={f} companyId={c.id} company={c.name} feature={f} on={c.features[f]} />)}</fieldset></CardBody>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
