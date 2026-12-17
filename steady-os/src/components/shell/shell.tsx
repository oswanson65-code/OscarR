"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useTheme } from "next-themes";
import { DropdownMenu, Popover } from "radix-ui";
import { Bell, ChevronsLeft, ChevronsRight, LogOut, Menu, Moon, Search, Sun, X, MapPin, Check, Sparkles, Maximize2 } from "lucide-react";
import { Chat } from "@/components/ai/chat";
import type { NavGroup } from "@/lib/nav/items";
import type { LocationSummary, Brand } from "@/lib/auth/context";
import { ROLE_LABELS, type Role } from "@/lib/auth/permissions";
import { cn } from "@/lib/ui/cn";
import { NavIcon } from "@/components/shell/icons";
import { CommandPalette } from "@/components/shell/command-palette";
import { Toaster } from "@/components/ui/toast";
import {
  listNotifications, markAllNotificationsRead, signOut, switchLocation, type NotificationItem,
} from "@/app/(app)/shell-actions";

type Props = {
  nav: NavGroup[];
  user: { email: string; name: string | null; roles: Role[] };
  locations: LocationSummary[];
  activeLocationId: string;
  brand: Brand;
  unread: number;
  aiEnabled?: boolean;
  children: React.ReactNode;
};

const SIDEBAR_KEY = "steady.sidebar";
function subscribeSidebar(cb: () => void) {
  window.addEventListener(SIDEBAR_KEY, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(SIDEBAR_KEY, cb);
    window.removeEventListener("storage", cb);
  };
}
const noopSubscribe = () => () => {};

export function Shell({ nav, user, locations, activeLocationId, brand, unread, aiEnabled = false, children }: Props) {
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

  const toggle = () => {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? "open" : "collapsed");
    window.dispatchEvent(new Event(SIDEBAR_KEY));
  };

  const brandStyle = { "--brand": brand.primaryColor, "--brand-accent": brand.accentColor } as React.CSSProperties;

  const sidebar = (isMobile: boolean) => (
    <nav aria-label="Main" className="flex h-full flex-col">
      <div className={cn("flex h-14 items-center gap-2 border-b px-3", collapsed && !isMobile && "justify-center px-0")}>
        {brand.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={brand.logoUrl} alt="" className="size-7 rounded" />
        ) : (
          <div className="grid size-7 place-items-center rounded bg-primary text-[12px] font-bold text-primary-foreground" aria-hidden>S</div>
        )}
        {(!collapsed || isMobile) && (
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[13px] font-semibold">Steady OS</div>
            <div className="truncate text-[11.5px] text-muted">{brand.displayName}</div>
          </div>
        )}
        {isMobile && (
          <button className="ml-auto rounded p-1 hover:bg-surface-muted" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <X className="size-4" />
          </button>
        )}
      </div>
      {(!collapsed || isMobile) && <LocationSwitcher locations={locations} activeId={activeLocationId} />}
      <div className="flex-1 overflow-y-auto px-2 py-2">
        {nav.map((g) => (
          <div key={g.label} className="mb-3">
            {(!collapsed || isMobile) && <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted">{g.label}</div>}
            <ul>
              {g.items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      title={collapsed && !isMobile ? item.label : undefined}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] text-foreground/85 hover:bg-surface-muted",
                        active && "bg-surface-muted font-medium text-foreground",
                        collapsed && !isMobile && "justify-center px-0",
                      )}
                    >
                      <NavIcon name={item.icon} className={cn("size-4 shrink-0", active ? "text-primary" : "text-muted")} />
                      {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                      {(!collapsed || isMobile) && item.phase && (
                        <span className="ml-auto rounded bg-surface-muted px-1 text-[10.5px] text-muted">P{item.phase}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {!isMobile && (
        <button
          onClick={toggle}
          className="flex h-10 items-center gap-2 border-t px-3 text-[13px] text-muted hover:text-foreground"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronsRight className="mx-auto size-4" /> : <><ChevronsLeft className="size-4" /> Collapse</>}
        </button>
      )}
    </nav>
  );

  return (
    <div style={brandStyle} className="flex min-h-screen">
      <aside className={cn("sticky top-0 hidden h-screen shrink-0 border-r bg-surface md:block", collapsed ? "w-14" : "w-60")}>{sidebar(false)}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-surface shadow-xl">{sidebar(true)}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-surface/95 px-3 backdrop-blur md:px-5">
          <button className="rounded p-1.5 hover:bg-surface-muted md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex h-8 w-full max-w-md items-center gap-2 rounded-md border bg-background px-2.5 text-[13px] text-muted hover:border-ring"
          >
            <Search className="size-4" />
            <span>Search or jump to…</span>
            <kbd className="ml-auto hidden rounded border px-1 text-[11px] sm:inline">⌘K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            {aiEnabled && !pathname.startsWith("/ai") && (
              <button
                onClick={() => setAiOpen(true)}
                className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[13px] hover:bg-surface-muted"
                aria-label="Ask Steady AI"
              >
                <Sparkles className="size-4 text-primary" />
                <span className="hidden sm:inline">Ask Steady AI</span>
              </button>
            )}
            <ThemeToggle />
            <Notifications initialUnread={unread} />
            <UserMenu user={user} />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-3 py-5 md:px-6">{children}</main>
      </div>
      {aiOpen && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/30" onClick={() => setAiOpen(false)} />
          <aside role="dialog" aria-label="Steady AI" className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col border-l bg-surface shadow-xl">
            <div className="flex items-center gap-2 border-b px-3 py-2">
              <Sparkles className="size-4 text-primary" />
              <span className="text-[14px] font-semibold">Steady AI</span>
              <Link href="/ai" onClick={() => setAiOpen(false)} className="ml-auto rounded p-1.5 hover:bg-surface-muted" aria-label="Open full screen">
                <Maximize2 className="size-4" />
              </Link>
              <button onClick={() => setAiOpen(false)} className="rounded p-1.5 hover:bg-surface-muted" aria-label="Close Steady AI">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col p-3">
              <Chat threadId={null} initial={[]} compact page={pathname} />
            </div>
          </aside>
        </div>
      )}
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} nav={nav} />
      <Toaster />
    </div>
  );
}

function LocationSwitcher({ locations, activeId }: { locations: LocationSummary[]; activeId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const active = locations.find((l) => l.id === activeId);
  if (locations.length <= 1) {
    return (
      <div className="flex items-center gap-1.5 border-b px-3 py-2 text-[12.5px] text-muted">
        <MapPin className="size-3.5" /> {active?.name}
      </div>
    );
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="flex w-full items-center gap-1.5 border-b px-3 py-2 text-left text-[12.5px] hover:bg-surface-muted" aria-label="Switch location">
        <MapPin className="size-3.5 text-muted" />
        <span className="truncate">{active?.name}</span>
        {active?.isDemo && <span className="rounded bg-warning/15 px-1 text-[10.5px] text-warning">Demo</span>}
        {pending && <span className="ml-auto text-[11px] text-muted">Switching…</span>}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className="z-50 min-w-56 rounded-md border bg-surface p-1 shadow-lg">
          {locations.map((l) => (
            <DropdownMenu.Item
              key={l.id}
              onSelect={() => start(async () => { await switchLocation(l.id); router.refresh(); })}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface-muted"
            >
              {l.id === activeId ? <Check className="size-3.5" /> : <span className="size-3.5" />}
              {l.name}
              {l.isDemo && <span className="ml-auto rounded bg-warning/15 px-1 text-[10.5px] text-warning">Demo</span>}
            </DropdownMenu.Item>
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
    <button onClick={() => setTheme(dark ? "light" : "dark")} className="rounded-md p-2 hover:bg-surface-muted" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

function Notifications({ initialUnread }: { initialUnread: number }) {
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
      <Popover.Trigger className="relative rounded-md p-2 hover:bg-surface-muted" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
        <Bell className="size-4" />
        {unread > 0 && <span className="absolute right-1 top-1 size-2 rounded-full bg-danger" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="z-50 w-80 rounded-lg border bg-surface shadow-lg">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="text-[13px] font-semibold">Notifications</span>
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
              <Link key={n.id} href={n.link ?? "#"} className={cn("block border-b px-3 py-2 last:border-0 hover:bg-surface-muted", !n.read && "bg-accent/5")}>
                <div className="text-[13px] font-medium">{n.title}</div>
                {n.body && <div className="line-clamp-2 text-[12px] text-muted">{n.body}</div>}
                <div className="mt-0.5 text-[11px] text-muted">{new Date(n.createdAt).toLocaleString()}</div>
              </Link>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function UserMenu({ user }: { user: Props["user"] }) {
  const initials = (user.name ?? user.email).split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join("");
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="ml-1 grid size-8 place-items-center rounded-full bg-primary text-[12px] font-semibold text-primary-foreground" aria-label="Account menu">
        {initials}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-60 rounded-md border bg-surface p-1 shadow-lg">
          <div className="px-2 py-1.5">
            <div className="truncate text-[13px] font-medium">{user.name ?? user.email}</div>
            <div className="truncate text-[12px] text-muted">{user.email}</div>
            <div className="mt-1 text-[11.5px] text-muted">{user.roles.map((r) => ROLE_LABELS[r]).join(", ")}</div>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item onSelect={() => signOut()} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-surface-muted">
            <LogOut className="size-4" /> Sign out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
