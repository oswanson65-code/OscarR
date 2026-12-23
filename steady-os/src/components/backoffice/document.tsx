import { usd, type Line } from "@/lib/backoffice/types";

/** The line items and totals of an estimate option, job or invoice, as staff and customers both see them. */
export function LinesTable({ lines, subtotal, discount, tax, credit = 0, paid = 0, total, totalLabel = "Total" }: {
  lines: Line[]; subtotal: number; discount: number; tax: number; credit?: number; paid?: number; total: number; totalLabel?: string;
}) {
  return (
    <div>
      <ul className="divide-y">
        {lines.map((l, i) => (
          <li key={i} className="flex items-start justify-between gap-4 py-3 text-[14px]">
            <div className="min-w-0"><div className="font-medium">{l.name}</div>{l.description && <div className="text-[13px] text-muted">{l.description}</div>}
              {l.qty !== 1 && <div className="tabular text-[12.5px] text-muted">{l.qty} × {usd(l.price)}</div>}</div>
            <div className="tabular shrink-0">{usd(l.qty * l.price)}</div>
          </li>
        ))}
      </ul>
      <dl className="ml-auto mt-3 max-w-72 space-y-1.5 text-[14px]">
        {(discount > 0 || tax > 0 || credit > 0) && <Row l="Subtotal" n={subtotal} />}
        {discount > 0 && <Row l="Discount" n={-discount} />}
        {tax > 0 && <Row l="Tax" n={tax} />}
        {credit > 0 && <Row l="Deposit billed separately" n={-credit} />}
        {paid > 0 && <Row l="Paid" n={-paid} />}
        <Row l={totalLabel} n={total} strong />
      </dl>
    </div>
  );
}

function Row({ l, n, strong }: { l: string; n: number; strong?: boolean }) {
  return <div className={`flex justify-between gap-6 ${strong ? "border-t pt-2 text-[16px] font-semibold" : "text-muted"}`}><dt>{l}</dt><dd className="tabular">{n < 0 ? `−${usd(-n)}` : usd(n)}</dd></div>;
}
