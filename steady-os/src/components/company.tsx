"use client";
import { createContext, useContext } from "react";
import { say, type Company } from "@/lib/company/profile";

const Ctx = createContext<Company | null>(null);

/** Gives client components the active company, so labels use its words. */
export function CompanyProvider({ company, children }: { company: Company; children: React.ReactNode }) {
  return <Ctx.Provider value={company}>{children}</Ctx.Provider>;
}
/** The active company, and `t`, which puts the app's own text into its words. */
export function useCompany() {
  const company = useContext(Ctx);
  if (!company) throw new Error("useCompany needs a CompanyProvider");
  return { company, t: (text: string) => say(text, company) };
}
