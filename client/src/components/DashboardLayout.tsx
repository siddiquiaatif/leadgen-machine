import { useAuth } from "@/_core/hooks/useAuth";
import { useTheme, THEMES, THEME_LABELS, THEME_IS_LIGHT } from "@/contexts/ThemeContext";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from "@/components/ui/sidebar";
import { startLogin } from "@/const";
import { useIsMobile } from "@/hooks/useMobile";
import {
  Activity as ActivityIcon,
  BarChart3,
  BrainCircuit,
  Columns3,
  FileText,
  Inbox,
  Filter,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeft,
  Settings as SettingsIcon,
  Upload,
  Users,
} from "lucide-react";
import { CSSProperties, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { DashboardLayoutSkeleton } from './DashboardLayoutSkeleton';
import { Button } from "./ui/button";
import { trpc } from "@/lib/trpc";
import { Dot } from "./leadline/Terminal";

const SWATCH_ACCENT: Record<string, string> = {
  mono:         "#f2f2f2",
  "mono-light": "#1b1e23",
  dark:         "#3df08c",
  light:        "#c96442",
  midnight:     "#5ec9f8",
  ember:        "#e35c35",
};
const SWATCH_BG: Record<string, string> = {
  mono:         "#0a0a0a",
  "mono-light": "#f5f6f8",
  dark:         "#050807",
  light:        "#ece3d2",
  midnight:     "#070d1f",
  ember:        "#0c0806",
};

function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="flex items-center gap-1 flex-wrap group-data-[collapsible=icon]:justify-center">
      {THEMES.map(t => (
        <button
          key={t}
          title={THEME_LABELS[t]}
          onClick={() => setTheme(t)}
          className="relative w-5 h-5 shrink-0 transition-transform hover:scale-110 active:scale-95"
          style={{
            background: SWATCH_BG[t],
            border: `1.5px solid ${t === theme ? SWATCH_ACCENT[t] : "rgba(128,128,128,0.25)"}`,
            outline: t === theme ? `2px solid ${SWATCH_ACCENT[t]}` : "none",
            outlineOffset: "1px",
          }}
        >
          <span
            className="absolute inset-0"
            style={{
              background: SWATCH_ACCENT[t],
              clipPath: "polygon(0 100%, 100% 0, 100% 100%)",
            }}
          />
        </button>
      ))}
    </div>
  );
}

const menuItems = [
  { icon: LayoutDashboard, label: "Dashboard", path: "/" },
  { icon: Package, label: "Products", path: "/products" },
  { icon: Users, label: "Leads", path: "/leads" },
  { icon: Landmark, label: "Registry Lookup", path: "/lookup" },
  { icon: Upload, label: "Imports", path: "/imports" },
  { icon: Columns3, label: "Pipeline", path: "/pipeline" },
  { icon: Filter, label: "Funnel", path: "/funnel" },
  { icon: Inbox, label: "Inbox", path: "/inbox" },
  { icon: FileText, label: "Templates", path: "/templates" },
  { icon: BarChart3, label: "Analytics", path: "/analytics" },
  { icon: BrainCircuit, label: "The Brain", path: "/brain" },
  { icon: ActivityIcon, label: "Activity", path: "/activity" },
  { icon: SettingsIcon, label: "Settings", path: "/settings" },
];

const SIDEBAR_WIDTH_KEY = "sidebar-width";
const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
const MAX_WIDTH = 480;

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    return saved ? parseInt(saved, 10) : DEFAULT_WIDTH;
  });
  const { loading, user } = useAuth();
  const isMobile = useIsMobile();

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, sidebarWidth.toString());
  }, [sidebarWidth]);

  if (loading) {
    return <DashboardLayoutSkeleton />
  }

  if (!user) {
    return (
      <div className="min-h-screen grid-bg flex flex-col" style={{ background: "var(--bg)" }}>
        <header style={{ borderBottom: "1px solid var(--border-t)" }}>
          <div className="container flex items-center gap-3 h-14">
            <Dot state="ok" pulse />
            <span
              className="text-sm font-extrabold uppercase tracking-[0.06em]"
              style={{ color: "var(--text)" }}
            >
              Leadline
            </span>
            <span
              className="text-[10px] uppercase tracking-[0.2em] ml-auto hidden sm:block"
              style={{ color: "var(--text-3)" }}
            >
              lead generation machine
            </span>
          </div>
        </header>
        <div className="flex-1 flex items-center py-12 sm:py-16">
          <div className="container">
            <div className="max-w-3xl">
              <p className="page-eyebrow mb-4">// authenticate</p>
              <h1
                className="text-4xl sm:text-5xl md:text-7xl font-extrabold uppercase tracking-[-0.03em] leading-[0.92] mb-8"
                style={{ color: "var(--text)" }}
              >
                Find. Score.
                <br />
                Reach. Close.
              </h1>
              <p className="max-w-md mb-10 text-sm leading-relaxed" style={{ color: "var(--text-2)" }}>
                Define your product and ideal customer profile once. Leadline discovers leads,
                researches and scores them, writes personalized outreach, runs follow-up
                sequences, and books meetings.
              </p>
              {/*
                Two doors, deliberately ranked. Email/Google is the route for
                ordinary users; the Manus workspace login stays available as a
                secondary link because the owner's existing session depends on it.
              */}
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  asChild
                  size="lg"
                  className="text-[11px] uppercase tracking-[0.2em] font-bold h-12 px-10"
                >
                  <a href="/signin">Sign in to start</a>
                </Button>
                <a
                  href="/register"
                  className="text-[11px] uppercase tracking-[0.18em] font-bold underline"
                  style={{ color: "var(--text-2)" }}
                >
                  Create an account
                </a>
              </div>
              <button
                type="button"
                onClick={() => startLogin()}
                className="mt-6 block text-[10px] uppercase tracking-[0.16em] underline"
                style={{ color: "var(--text-3)" }}
              >
                Sign in with a Manus workspace account
              </button>
            </div>
          </div>
        </div>
        <footer style={{ borderTop: "1px solid var(--border-t)" }}>
          <div className="container h-11 flex items-center gap-2 overflow-x-auto">
            {["leads", "research", "score", "outreach", "follow-up", "meeting", "pipeline", "analytics"].map(
              (step, i) => (
                <span key={step} className="flex items-center gap-2 shrink-0">
                  {i > 0 ? (
                    <span aria-hidden style={{ color: "var(--border-strong)" }}>
                      /
                    </span>
                  ) : null}
                  <span className="text-[9px] uppercase tracking-[0.18em]" style={{ color: "var(--text-3)" }}>
                    {step}
                  </span>
                </span>
              )
            )}
          </div>
        </footer>
      </div>
    );
  }

  return (
    <SidebarProvider
      defaultOpen={!isMobile}
      style={
        {
          "--sidebar-width": `${sidebarWidth}px`,
        } as CSSProperties
      }
    >
      <DashboardLayoutContent setSidebarWidth={setSidebarWidth}>
        {children}
      </DashboardLayoutContent>
    </SidebarProvider>
  );
}

type DashboardLayoutContentProps = {
  children: React.ReactNode;
  setSidebarWidth: (width: number) => void;
};

function DashboardLayoutContent({
  children,
  setSidebarWidth,
}: DashboardLayoutContentProps) {
  const { user, logout } = useAuth();
  const [location, setLocation] = useLocation();
  const { state, toggleSidebar, setOpenMobile } = useSidebar();
  const isCollapsed = state === "collapsed";
  const [isResizing, setIsResizing] = useState(false);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const activeMenuItem = menuItems.find(item => item.path === location);
  const isMobile = useIsMobile();
  const { data: openCountData } = trpc.leadgen.inbox.openCount.useQuery(undefined, {
    refetchInterval: 60_000,
    // Without a staleTime, React Query treats the cache as stale the instant it
    // lands, so every route change (which remounts this layout) and every window
    // focus refires the query. The 60s interval was never the cost — the
    // remounts were. An unread-count that is up to a minute old is correct here.
    staleTime: 60_000,
  });
  const inboxOpenCount = openCountData?.count ?? 0;

  useEffect(() => {
    if (isCollapsed) {
      setIsResizing(false);
    }
  }, [isCollapsed]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;

      const sidebarLeft = sidebarRef.current?.getBoundingClientRect().left ?? 0;
      const newWidth = e.clientX - sidebarLeft;
      if (newWidth >= MIN_WIDTH && newWidth <= MAX_WIDTH) {
        setSidebarWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    }

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, setSidebarWidth]);

  return (
    <>
      <div className="relative" ref={sidebarRef}>
        <Sidebar
          collapsible="icon"
          className="border-r-0"
          disableTransition={isResizing}
        >
          <SidebarHeader className="h-16 justify-center">
            <div className="flex items-center gap-3 px-2 transition-all w-full">
              <button
                onClick={toggleSidebar}
                className="h-8 w-8 flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                style={{ border: "1px solid var(--border-t)" }}
                aria-label="Toggle navigation"
              >
                <PanelLeft className="h-3.5 w-3.5" style={{ color: "var(--text-3)" }} />
              </button>
              {!isCollapsed ? (
                <div className="flex items-center gap-2 min-w-0">
                  <Dot state="ok" pulse />
                  <span
                    className="text-[13px] font-extrabold uppercase tracking-[0.08em] truncate"
                    style={{ color: "var(--text)" }}
                  >
                    Leadline
                  </span>
                </div>
              ) : null}
            </div>
          </SidebarHeader>

      <SidebarContent className="gap-0">
            {!isCollapsed ? (
              <p
                className="px-4 pt-3 pb-1 text-[9px] font-bold uppercase tracking-[0.26em]"
                style={{ color: "var(--text-3)" }}
              >
                modules
              </p>
            ) : null}
            <SidebarMenu className="px-2 py-1">
              {menuItems.map(item => {
                const isActive = location === item.path;
                return (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton
                      isActive={isActive}
                      onClick={() => {
                        setLocation(item.path);
                        // On mobile the nav is an overlay drawer — close it once a
                        // destination is chosen, otherwise it covers the page.
                        setOpenMobile(false);
                      }}
                      tooltip={item.label}
                      className={`h-11 md:h-9 !rounded-none text-[10px] font-bold uppercase tracking-[0.14em] transition-colors ${
                        isActive ? "nav-item-active" : ""
                      }`}
                    >
                      <item.icon className="h-3.5 w-3.5" style={{ opacity: isActive ? 1 : 0.6 }} />
                      <span>{item.label}</span>
                      {item.path === "/inbox" && inboxOpenCount > 0 && (
                        <span
                          className="ml-auto text-[9px] font-bold tabular-nums px-1.5 py-0.5 min-w-[1.25rem] text-center"
                          style={{ background: "var(--accent-t)", color: "var(--bg)" }}
                        >
                          {inboxOpenCount}
                        </span>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarContent>

          <div className="px-3 pt-2 pb-1 group-data-[collapsible=icon]:hidden" style={{ borderTop: "1px solid var(--hairline)" }}>
            <p className="text-[9px] font-bold uppercase tracking-[0.2em] mb-2" style={{ color: "var(--text-3)" }}>Skin</p>
            <ThemeSwitcher />
          </div>
          <SidebarFooter className="p-3" style={{ borderTop: "1px solid var(--border-t)" }}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-3 px-1 py-1 transition-colors w-full text-left group-data-[collapsible=icon]:justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Avatar
                    className="h-8 w-8 shrink-0 !rounded-none"
                    style={{ border: "1px solid var(--border-strong)" }}
                  >
                    <AvatarFallback className="!rounded-none text-[11px] font-bold">
                      {user?.name?.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0 group-data-[collapsible=icon]:hidden">
                    <p
                      className="text-[11px] font-bold uppercase tracking-[0.1em] truncate leading-none"
                      style={{ color: "var(--text)" }}
                    >
                      {user?.name || "-"}
                    </p>
                    <p className="text-[10px] truncate mt-1.5" style={{ color: "var(--text-3)" }}>
                      {user?.email || "-"}
                    </p>
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48 !rounded-none">
                <DropdownMenuItem
                  onClick={logout}
                  className="cursor-pointer !rounded-none text-[10px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: "var(--err)" }}
                >
                  <LogOut className="mr-2 h-3.5 w-3.5" />
                  <span>Sign out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarFooter>
        </Sidebar>
        <div
          className={`absolute top-0 right-0 w-1 h-full cursor-col-resize transition-colors ${isCollapsed ? "hidden" : ""}`}
          onMouseDown={() => {
            if (isCollapsed) return;
            setIsResizing(true);
          }}
          style={{ zIndex: 50 }}
        />
      </div>

      <SidebarInset>
        {isMobile && (
          <header
            className="sticky top-0 z-40 flex h-14 items-center gap-2 px-2 backdrop-blur supports-[backdrop-filter]:backdrop-blur"
            style={{
              borderBottom: "1px solid var(--border-t)",
              background: "color-mix(in oklab, var(--bg) 95%, transparent)",
            }}
          >
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Open navigation"
              className="h-10 w-10 shrink-0 flex items-center justify-center transition-transform active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{
                transitionDuration: "160ms",
                border: "1px solid var(--border-strong)",
                background: "var(--surface)",
              }}
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Dot state="ok" className="shrink-0" />
              <span
                className="text-[11px] font-extrabold uppercase tracking-[0.14em] truncate"
                style={{ color: "var(--text)" }}
              >
                {activeMenuItem?.label ?? "Leadline"}
              </span>
            </div>

            {inboxOpenCount > 0 && location !== "/inbox" ? (
              <button
                type="button"
                onClick={() => setLocation("/inbox")}
                aria-label={`${inboxOpenCount} open replies`}
                className="h-10 shrink-0 flex items-center gap-1.5 px-2.5 transition-transform active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{
                  transitionDuration: "160ms",
                  border: "1px solid var(--border-strong)",
                  background: "var(--surface)",
                }}
              >
                <Inbox className="h-4 w-4" />
                <span
                  className="text-[9px] font-bold tabular-nums px-1.5 py-0.5 min-w-[1.25rem] text-center"
                  style={{ background: "var(--accent-t)", color: "var(--bg)" }}
                >
                  {inboxOpenCount}
                </span>
              </button>
            ) : null}
          </header>
        )}
        <main className="flex-1 min-w-0 p-3 sm:p-5">{children}</main>
      </SidebarInset>
    </>
  );
}
