"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useTheme } from "next-themes";
import { DropdownMenu, Popover } from "radix-ui";
import { Bell, ChevronsLeft, ChevronsRight, ChevronsUpDown, LogOut, Menu, Moon, Search, Sun, Building2, X, MapPin, Check, Sparkles, Maximize2, Plus, CircleHelp, ExternalLink, Bookmark, Clock, Lightbulb, UserRound } from "lucide-react";
import { useCompany } from "@/components/company";
import { Chat } from "@/components/ai/chat";
import { FLYRA, type NavGroup, type NavItem } from "@/lib/nav/items";
import type { LocationSummary, Brand } from "@/lib/auth/context";
import { ROLE_LABELS, type Role } from "@/lib/auth/permissions";
import { cn } from "@/lib/ui/cn";
import { NavIcon } from "@/components/shell/icons";
import { Initial, Logo, LogoMark, TabIcon } from "@/components/brand/logo";
import { CommandPalette } from "@/components/shell/command-palette";
import { Toaster } from "@/components/ui/toast";
import {
  listNotifications, markAllNotificationsRead, signOut, switchLocation, type NotificationItem,
} from "@/app/(app)/shell-actions";

type Props = {
  nav: NavGroup[];
  /** The pages this person uses every day, and the rest. */
  daily: { main: NavGroup; extra?: NavGroup[]; more: NavGroup[] };
  create: Pick<NavItem, "label" | "href" | "icon">[];
  user: { email: string; name: string | null; roles: Role[] };
  locations: LocationSummary[];
  activeLocationId: string;
  brand: Brand;
  unread: number;
  /** Things waiting per screen, shown as a small count next to its name. */
  counts?: Record<string, number>;
  aiEnabled?: boolean;
  /** Steady HQ is on: search covers company knowledge first and Ask Steady always has a page. */
  hq?: boolean;
  /** Shows the Add Resource button. */
  add?: boolean;
  founder?: boolean;
  children: React.ReactNode;
};

const SIDEBAR_KEY = "steady.sidebar";
const LOCATION_KEY = "steady.location";
function subscribeSidebar(cb: () => void) {
  window.addEventListener(SIDEBAR_KEY, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(SIDEBAR_KEY, cb);
    window.removeEventListener("storage", cb);
  };
}
const noopSubscribe = () => () => {};

function Count({ n, className }: { n: number; className?: string }) {
  return (
    <span className={cn("tabular rounded-full bg-primary px-1.5 text-[10.5px] font-semibold leading-4 text-primary-foreground", className)}>
      {n > 99 ? "99+" : n}<span className="sr-only"> waiting</span>
    </span>
  );
}

/** Names that don't fit under a thumb-bar icon. */
const SHORT: Record<string, string> = { "Cheat Sheets": "Sheets", "Resource Library": "Library" };

export function Shell({ nav, daily, create, user, locations, activeLocationId, brand, unread, counts = {}, aiEnabled = false, hq = false, add = false, founder = false, children }: Props) {
  const { company, t } = useCompany();
  const [aiOpen, setAiOpen] = useState(false);
  const collapsed = useSyncExternalStore(subscribeSidebar, () => localStorage.getItem(SIDEBAR_KEY) === "collapsed", () => false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const pathname = usePathname();

  // Close the mobile drawer on navigation.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) { setLastPath(pathname); setMobileOpen(false); }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Another tab switched company: start this one over, so nothing is saved to the wrong company.
  useEffect(() => {
    // A full load on purpose: every open form and cached page belongs to the company this tab was on.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    const onSwitch = (e: StorageEvent) => { if (e.key === LOCATION_KEY && e.newValue && e.newValue !== activeLocationId) window.location.assign("/"); };
    window.addEventListener("storage", onSwitch);
    return () => window.removeEventListener("storage", onSwitch);
  }, [activeLocationId]);
  useEffect(() => { localStorage.setItem(LOCATION_KEY, activeLocationId); }, [activeLocationId]);

  const toggle = () => {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? "open" : "collapsed");
    window.dispatchEvent(new Event(SIDEBAR_KEY));
  };

  const brandStyle = { "--brand": brand.primaryColor, "--brand-accent": brand.accentColor } as React.CSSProperties;

  const tabs = daily.main.items.slice(0, 4);
  const isActive = (href: string) => pathname === href || (href !== "/" && pathname.startsWith(href + "/"));
  const inMore = daily.more.some((g) => g.items.some((i) => isActive(i.href)));
  const [more, setMore] = useState(false);
  const showMore = more || inMore;

  const sidebar = (isMobile: boolean) => {
    const wide = !collapsed || isMobile;
    return (
      <nav aria-label="Main" className="flex h-full flex-col">
        <div className={cn("flex h-16 items-center gap-2 px-4", !wide && "justify-center px-0")}>
          <Link href="/" className="flex min-w-0 items-center gap-2.5 rounded-lg" aria-label={`${company.product} home`}>
            {brand.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={brand.logoUrl} alt="" className="size-8 rounded-[9px]" />
            ) : company.home ? (wide ? <Logo /> : <LogoMark />) : <Initial name={company.name} brand={brand} />}
            {wide && (brand.logoUrl || !company.home) && <span className="truncate text-[16px] font-semibold tracking-[-0.02em]">{company.name}</span>}
          </Link>
          {isMobile && (
            <button className="ml-auto rounded-full p-2 text-muted hover:bg-surface-muted hover:text-foreground" onClick={() => setMobileOpen(false)} aria-label="Close menu">
              <X className="size-4" />
            </button>
          )}
        </div>
        {wide && <LocationSwitcher locations={locations} activeId={activeLocationId} />}
        {add && <div className={cn("px-3 pb-3", !wide && "flex justify-center px-0")}><Link href="/library/new" aria-label="Add Resource" className={cn("flex h-10 items-center justify-center gap-2 rounded-xl bg-primary text-[13.5px] font-medium text-primary-foreground transition-colors hover:bg-primary-strong", wide ? "w-full" : "w-10")}><Plus className="size-4" />{wide && "Add Resource"}</Link></div>}
        {create.length > 0 && <CreateMenu items={create} wide={wide} onPick={() => setMobileOpen(false)} />}
        <div className="flex-1 overflow-y-auto px-3 pb-3 pt-1">
          {[daily.main, ...(daily.extra ?? []), ...(showMore ? daily.more : [])].map((g) => (
            <div key={g.label} className="mb-4">
              {wide && g.label && <div className="px-2.5 pb-1.5 text-[11.5px] font-medium text-muted/80">{g.label}</div>}
              <ul className="space-y-0.5">
                {g.items.map((item) => {
                  const active = isActive(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        title={!wide ? item.label : undefined}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] text-foreground/75 transition-colors hover:bg-surface-muted hover:text-foreground",
                          active && "bg-primary-soft font-medium text-primary hover:bg-primary-soft hover:text-primary",
                          !wide && "justify-center px-0",
                        )}
                      >
                        <NavIcon name={item.icon} className={cn("size-[17px] shrink-0", active ? "text-primary" : "text-muted group-hover:text-foreground")} />
                        {wide && <span className="truncate">{item.label}</span>}
                        {wide && counts[item.href] > 0 && <Count n={counts[item.href]} className="ml-auto" />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {daily.more.length > 0 && !inMore && (
            <button onClick={() => setMore(!more)} aria-expanded={more} aria-label={more ? "Show fewer pages" : "Show more pages"} className={cn("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted hover:bg-surface-muted hover:text-foreground", !wide && "justify-center px-0")}>
              <ChevronsUpDown className="size-4" aria-hidden />{wide && (more ? "Fewer pages" : "More pages")}
            </button>
          )}
        </div>
        {hq && <a href={FLYRA} target="_blank" rel="noreferrer" title={wide ? undefined : "Open Flyra"} className={cn("mx-3 mb-2 flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] text-foreground/75 hover:bg-surface-muted hover:text-foreground", !wide && "justify-center px-0")}><ExternalLink className="size-[17px] shrink-0 text-muted" aria-hidden />{wide ? "Open Flyra" : <span className="sr-only">Open Flyra</span>}</a>}
        {!isMobile && (
          <button
            onClick={toggle}
            className="m-3 mt-0 flex h-9 items-center gap-2 rounded-lg px-2.5 text-[13px] text-muted hover:bg-surface-muted hover:text-foreground"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronsRight className="mx-auto size-4" /> : <><ChevronsLeft className="size-4" /> Collapse</>}
          </button>
        )}
      </nav>
    );
  };

  return (
    <div style={brandStyle} className="flex min-h-screen">
      <TabIcon home={company.home} name={company.name} brand={brand} />
      <aside className={cn("sticky top-0 hidden h-screen shrink-0 border-r bg-surface md:block", collapsed ? "w-[68px]" : "w-64")}>{sidebar(false)}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="animate-fade absolute inset-0 bg-black/25" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[86vw] max-w-80 border-r bg-surface shadow-pop">{sidebar(true)}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur-xl md:px-6">
          <Link href="/" className="flex items-center gap-2 md:hidden" aria-label={`${company.product} home`}>
            {company.home ? <Logo className="h-8" /> : <><Initial name={company.name} brand={brand} className="size-7 text-[13px]" /><span className="max-w-[40vw] truncate text-[16px] font-semibold tracking-[-0.02em]">{company.name}</span></>}
          </Link>
          <button
            onClick={() => setPaletteOpen(true)}
            className="hidden h-10 w-full max-w-md items-center gap-2.5 rounded-lg border bg-surface px-4 text-[13.5px] text-muted transition-colors hover:border-primary/40 md:flex"
          >
            <Search className="size-4" />
            <span>{hq ? "Search training, procedures, files and answers" : "Search customers, jobs, invoices or pages"}</span>
            <kbd className="ml-auto rounded-md border bg-surface-muted px-1.5 py-0.5 font-sans text-[11px]">⌘K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
            <button onClick={() => setPaletteOpen(true)} className="rounded-full p-2.5 text-muted hover:bg-surface-muted hover:text-foreground md:hidden" aria-label="Search">
              <Search className="size-[18px]" />
            </button>
            {aiEnabled && !pathname.startsWith("/ai") && (
              <button
                onClick={() => setAiOpen(true)}
                className="mr-1 flex h-9 items-center gap-1.5 rounded-full border bg-surface px-3 text-[13px] font-medium text-primary transition-colors hover:bg-primary-soft sm:px-3.5"
                aria-label={t("Ask Steady AI")}
              >
                <Sparkles className="size-4" />
                <span className="hidden sm:inline">Ask {company.ai}</span>
              </button>
            )}
            {hq && !aiEnabled && pathname !== "/ask" && (
              <Link href="/ask" className="sm:mr-1 flex h-9 items-center gap-1.5 rounded-full border bg-surface px-2.5 text-[13px] font-medium text-primary transition-colors hover:bg-primary-soft sm:px-3.5" aria-label="Ask Steady">
                <CircleHelp className="size-4" /><span className="hidden sm:inline">Ask Steady</span>
              </Link>
            )}
            <ThemeToggle />
            <Notifications initialUnread={unread} locations={locations} activeId={activeLocationId} />
            <UserMenu user={user} hq={hq} founder={founder} />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1360px] flex-1 px-4 pb-28 pt-6 md:px-8 md:pb-10">{children}</main>
      </div>
      <nav aria-label="Quick" className="fixed inset-x-3 bottom-3 z-40 flex items-stretch justify-around rounded-2xl border bg-surface/90 p-1.5 shadow-pop backdrop-blur-xl md:hidden" style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
        {tabs.map((tab) => {
          const active = isActive(tab.href);
          return (
            <Link key={tab.href} href={tab.href} aria-current={active ? "page" : undefined}
              className={cn("flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium", active ? "bg-primary-soft text-primary" : "text-muted")}>
              <span className="relative">
                <NavIcon name={tab.icon} className="size-5" />
                {counts[tab.href] > 0 && <Count n={counts[tab.href]} className="absolute -right-3.5 -top-1.5" />}
              </span>
              <span className="max-w-full truncate">{SHORT[tab.label] ?? tab.label}</span>
            </Link>
          );
        })}
        <button onClick={() => setMobileOpen(true)} className="flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium text-muted" aria-label="Open menu">
          <Menu className="size-5" />
          <span>More</span>
        </button>
      </nav>
      {aiOpen && (
        <div className="fixed inset-0 z-50">
          <div className="animate-fade absolute inset-0 bg-black/20" onClick={() => setAiOpen(false)} />
          <aside role="dialog" aria-label={t("Steady AI")} className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col border-l bg-surface shadow-pop">
            <div className="flex h-16 items-center gap-2 border-b px-4">
              <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary"><Sparkles className="size-4" /></span>
              <span className="text-[15px] font-semibold">{company.ai}</span>
              <Link href="/ai" onClick={() => setAiOpen(false)} className="ml-auto rounded-full p-2 text-muted hover:bg-surface-muted hover:text-foreground" aria-label="Open full screen">
                <Maximize2 className="size-4" />
              </Link>
              <button onClick={() => setAiOpen(false)} className="rounded-full p-2 text-muted hover:bg-surface-muted hover:text-foreground" aria-label={t("Close Steady AI")}>
                <X className="size-4" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col p-3">
              <Chat threadId={null} initial={[]} compact page={pathname} />
            </div>
          </aside>
        </div>
      )}
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} nav={nav} hq={hq} />
      <Toaster />
    </div>
  );
}

function CreateMenu({ items, wide, onPick }: { items: Props["create"]; wide: boolean; onPick: () => void }) {
  const router = useRouter();
  return (
    <div className={cn("px-3 pb-3", !wide && "flex justify-center px-0")}>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger aria-label="Create" className={cn("flex h-10 items-center justify-center gap-2 rounded-xl bg-primary text-[13.5px] font-medium text-primary-foreground transition-colors hover:bg-primary-strong", wide ? "w-full" : "w-10")}>
          <Plus className="size-4" />{wide && "Create"}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={6} className="z-[60] min-w-56 rounded-xl border bg-surface p-1 shadow-pop">
            {items.map((i) => (
              <DropdownMenu.Item key={i.href} onSelect={() => { onPick(); router.push(i.href); }} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] outline-none data-[highlighted]:bg-surface-muted">
                <NavIcon name={i.icon} className="size-4 text-muted" /> {i.label}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

function LocationSwitcher({ locations, activeId }: { locations: LocationSummary[]; activeId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const active = locations.find((l) => l.id === activeId);
  const companies = [...new Map(locations.map((l) => [l.organizationId, l.company]))];
  const several = companies.length > 1;
  const label = several ? active?.company : active?.name;
  if (locations.length <= 1) {
    return (
      <div className="mx-3 mb-3 flex items-center gap-2 rounded-xl border bg-surface-muted/60 px-3 py-2 text-[12.5px] text-muted">
        <MapPin className="size-3.5 text-primary" /> <span className="truncate">{active?.name}</span>
      </div>
    );
  }
  const go = (l: LocationSummary) => start(async () => {
    await switchLocation(l.id);
    // The page open now shows a record of the old company, so start from the new one's home.
    if (l.organizationId !== active?.organizationId) router.push("/");
    router.refresh();
  });
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="mx-3 mb-3 flex w-[calc(100%-1.5rem)] items-center gap-2 rounded-xl border bg-surface-muted/60 px-3 py-2 text-left text-[12.5px] transition-colors hover:border-primary/40" aria-label={several ? "Switch company" : "Switch location"}>
        {several ? <Building2 className="size-3.5 shrink-0 text-primary" /> : <MapPin className="size-3.5 shrink-0 text-primary" />}
        <span className="min-w-0"><span className={cn("block truncate", several && "font-medium")}>{label}</span>{several && <span className="block truncate text-[11.5px] text-muted">{active?.name}</span>}</span>
        <ChevronsUpDown className="ml-auto size-3.5 shrink-0 text-muted" />
        {active?.isDemo && <span className="rounded-full bg-warning/15 px-1.5 text-[10.5px] text-warning">Demo</span>}
        {pending && <span className="ml-auto text-[11px] text-muted">Switching…</span>}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className="z-[60] max-h-[70vh] min-w-56 max-w-[80vw] overflow-y-auto rounded-xl border bg-surface p-1 shadow-pop">
          {companies.map(([id, name]) => (
            <DropdownMenu.Group key={id}>
              {several && <DropdownMenu.Label className="truncate px-2 pb-0.5 pt-2 text-[11.5px] font-medium text-muted">{name}</DropdownMenu.Label>}
              {locations.filter((l) => l.organizationId === id).map((l) => (
                <DropdownMenu.Item key={l.id} onSelect={() => go(l)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface-muted">
                  {l.id === activeId ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0" />}
                  {l.name}
                  {l.isDemo && <span className="ml-auto rounded bg-warning/15 px-1 text-[10.5px] text-warning">Demo</span>}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Group>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <button onClick={() => setTheme(dark ? "light" : "dark")} className="rounded-full p-2.5 text-muted hover:bg-surface-muted hover:text-foreground" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
      {dark ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
    </button>
  );
}

function Notifications({ initialUnread, locations, activeId }: { initialUnread: number; locations: LocationSummary[]; activeId: string }) {
  const router = useRouter();
  const several = new Set(locations.map((l) => l.organizationId)).size > 1;
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [unread, setUnread] = useState(initialUnread);
  const [error, setError] = useState(false);
  const load = async () => {
    try {
      setError(false);
      setItems(await listNotifications());
    } catch {
      setError(true);
    }
  };
  return (
    <Popover.Root onOpenChange={(o) => o && load()}>
      <Popover.Trigger className="relative rounded-full p-2.5 text-muted hover:bg-surface-muted hover:text-foreground" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="absolute right-2 top-2 size-2 rounded-full bg-danger ring-2 ring-background" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="z-50 w-80 overflow-hidden rounded-2xl border bg-surface shadow-pop">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="text-[14px] font-semibold">Notifications</span>
            {unread > 0 && (
              <button className="text-[12px] text-primary hover:underline" onClick={async () => { await markAllNotificationsRead(); setUnread(0); load(); }}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {error && <p className="p-3 text-[13px] text-danger">Could not load notifications. Try again.</p>}
            {!error && items === null && <p className="p-3 text-[13px] text-muted">Loading…</p>}
            {items?.length === 0 && <p className="p-3 text-[13px] text-muted">You are all caught up.</p>}
            {items?.map((n) => (
              <Link key={n.id} href={n.link ?? "#"} onClick={(e) => {
                // It belongs to another company or location: open that one first.
                if (!n.locationId || n.locationId === activeId || !locations.some((l) => l.id === n.locationId)) return;
                e.preventDefault();
                void switchLocation(n.locationId).then(() => { router.push(n.link ?? "/"); router.refresh(); });
              }} className={cn("block border-b px-3 py-2 last:border-0 hover:bg-surface-muted", !n.read && "bg-primary-soft/60")}>
                <div className="text-[13px] font-medium">{n.title}</div>
                {n.body && <div className="line-clamp-2 text-[12px] text-muted">{n.body}</div>}
                <div className="mt-0.5 text-[11px] text-muted">{several && n.locationId ? `${locations.find((l) => l.id === n.locationId)?.company ?? ""} · ` : ""}{new Date(n.createdAt).toLocaleString()}</div>
              </Link>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function UserMenu({ user, hq, founder }: { user: Props["user"]; hq: boolean; founder: boolean }) {
  const router = useRouter();
  const links = hq ? ([["My account", "/account", UserRound], ["Saved resources", "/library?show=saved", Bookmark], ["Recently viewed", "/library?show=recent", Clock], ...(founder ? [["Founder workspace", "/founder", Lightbulb] as const] : [])] as const) : [];
  const initials = (user.name ?? user.email).split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join("");
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="ml-1 grid size-9 place-items-center rounded-full border bg-surface-muted text-[12px] font-semibold text-foreground hover:border-primary/40" aria-label="Account menu">
        {initials}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-64 rounded-2xl border bg-surface p-1.5 shadow-pop">
          <div className="px-2 py-1.5">
            <div className="truncate text-[13px] font-medium">{user.name ?? user.email}</div>
            <div className="truncate text-[12px] text-muted">{user.email}</div>
            <div className="mt-1 text-[11.5px] text-muted">{user.roles.map((r) => ROLE_LABELS[r]).join(", ")}</div>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          {links.map(([l, h, I]) => <DropdownMenu.Item key={h} onSelect={() => router.push(h)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface-muted"><I className="size-4 text-muted" /> {l}</DropdownMenu.Item>)}
          {links.length > 0 && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
          <DropdownMenu.Item onSelect={() => signOut()} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface-muted">
            <LogOut className="size-4" /> Sign out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
