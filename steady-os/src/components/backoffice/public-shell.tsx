import { LogoMark } from "@/components/brand/logo";
import type { Brand } from "@/lib/auth/context";

/** The frame around the pages customers open from a link: the company's name and logo, and nothing from the app. */
export function PublicShell({ brand, children }: { brand: Partial<Brand> | null; children: React.ReactNode }) {
  return (
    <main id="main" className="min-h-screen bg-background px-4 py-8 md:py-12">
      <div className="mx-auto max-w-2xl">
        <header className="mb-6 flex items-center gap-3">
          {brand?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brand.logoUrl} alt="" className="h-11 w-auto rounded-xl" />
          ) : <LogoMark className="size-11" />}
          <span className="text-[17px] font-semibold tracking-[-0.02em]">{brand?.displayName || "Steady Water Co."}</span>
        </header>
        {children}
      </div>
    </main>
  );
}
