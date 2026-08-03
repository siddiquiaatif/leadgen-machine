import { useAuth } from "@/_core/hooks/useAuth";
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
  Columns3,
  FileText,
  Inbox,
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

const menuItems = [
  { icon: LayoutDashboard, label: "Dashboard", path: "/" },
  { icon: Package, label: "Products", path: "/products" },
  { icon: Users, label: "Leads", path: "/leads" },
  { icon: Landmark, label: "Registry Lookup", path: "/lookup" },
  { icon: Upload, label: "Imports", path: "/imports" },
  { icon: Columns3, label: "Pipeline", path: "/pipeline" },
  { icon: Inbox, label: "Inbox", path: "/inbox" },
  { icon: FileText, label: "Templates", path: "/templates" },
  { icon: BarChart3, label: "Analytics", path: "/analytics" },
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

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, sidebarWidth.toString());
  }, [sidebarWidth]);

  if (loading) {
    return <DashboardLayoutSkeleton />
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-background swiss-grid-bg flex flex-col">
        <header className="border-b border-border">
          <div className="container flex items-center gap-3 h-16">
            <span className="swiss-square" />
            <span className="swiss-heading text-lg">Leadline</span>
            <span className="font-mono-label text-[10px] text-muted-foreground ml-auto">
              AI Lead Generation Machine
            </span>
          </div>
        </header>
        <div className="flex-1 flex items-center py-16">
          <div className="container">
            <div className="max-w-2xl">
              <div className="flex items-start gap-4 mb-8">
                <span className="swiss-square mt-3" style={{ width: "1.5rem", height: "1.5rem" }} />
                <h1 className="swiss-heading text-5xl md:text-7xl">
                  Find. Score.<br />Reach. Close.
                </h1>
              </div>
              <p className="text-muted-foreground max-w-md mb-10 leading-relaxed">
                Define your product and ideal customer profile once. Leadline discovers leads,
                researches and scores them, writes personalized outreach, runs follow-up
                sequences, and books meetings — automatically.
              </p>
              <Button
                onClick={() => startLogin()}
                size="lg"
                className="font-mono-label text-xs h-12 px-10"
              >
                Sign in to start
              </Button>
            </div>
          </div>
        </div>
        <footer className="border-t border-border">
          <div className="container h-12 flex items-center">
            <span className="font-mono-label text-[10px] text-muted-foreground">
              Leads → Research → Score → Outreach → Follow-Up → Meeting → Pipeline → Analytics
            </span>
          </div>
        </footer>
      </div>
    );
  }

  return (
    <SidebarProvider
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
                className="h-8 w-8 flex items-center justify-center hover:bg-accent rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                aria-label="Toggle navigation"
              >
                <PanelLeft className="h-4 w-4 text-muted-foreground" />
              </button>
              {!isCollapsed ? (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="swiss-square" />
                  <span className="swiss-heading text-base truncate">
                    Leadline
                  </span>
                </div>
              ) : null}
            </div>
          </SidebarHeader>

      <SidebarContent className="gap-0">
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
                      className={`h-11 md:h-10 transition-all font-mono-label text-xs ${isActive ? "border-l-2 border-primary" : ""}`}
                    >
                      <item.icon
                        className={`h-4 w-4 ${isActive ? "text-primary" : ""}`}
                      />
                      <span>{item.label}</span>
                      {item.path === "/inbox" && inboxOpenCount > 0 && (
                        <span className="ml-auto font-mono-label text-[9px] bg-primary text-primary-foreground px-1.5 py-0.5 min-w-[1.25rem] text-center">
                          {inboxOpenCount}
                        </span>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarContent>

          <SidebarFooter className="p-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-3 rounded-lg px-1 py-1 hover:bg-accent/50 transition-colors w-full text-left group-data-[collapsible=icon]:justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Avatar className="h-9 w-9 border shrink-0">
                    <AvatarFallback className="text-xs font-medium">
                      {user?.name?.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0 group-data-[collapsible=icon]:hidden">
                    <p className="text-sm font-medium truncate leading-none">
                      {user?.name || "-"}
                    </p>
                    <p className="text-xs text-muted-foreground truncate mt-1.5">
                      {user?.email || "-"}
                    </p>
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  onClick={logout}
                  className="cursor-pointer text-destructive focus:text-destructive"
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Sign out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarFooter>
        </Sidebar>
        <div
          className={`absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-primary/20 transition-colors ${isCollapsed ? "hidden" : ""}`}
          onMouseDown={() => {
            if (isCollapsed) return;
            setIsResizing(true);
          }}
          style={{ zIndex: 50 }}
        />
      </div>

      <SidebarInset>
        {isMobile && (
          <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-border bg-background/95 px-2 backdrop-blur supports-[backdrop-filter]:backdrop-blur">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Open navigation"
              className="h-10 w-10 shrink-0 flex items-center justify-center border border-border bg-background transition-transform active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{ transitionDuration: "160ms" }}
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="swiss-square shrink-0" />
              <span className="swiss-heading text-sm truncate">
                {activeMenuItem?.label ?? "Leadline"}
              </span>
            </div>

            {inboxOpenCount > 0 && location !== "/inbox" ? (
              <button
                type="button"
                onClick={() => setLocation("/inbox")}
                aria-label={`${inboxOpenCount} open replies`}
                className="h-10 shrink-0 flex items-center gap-1.5 border border-border bg-background px-2.5 transition-transform active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ transitionDuration: "160ms" }}
              >
                <Inbox className="h-4 w-4" />
                <span className="font-mono-label text-[9px] bg-primary text-primary-foreground px-1.5 py-0.5 min-w-[1.25rem] text-center">
                  {inboxOpenCount}
                </span>
              </button>
            ) : null}
          </header>
        )}
        <main className="flex-1 min-w-0 p-3 sm:p-4">{children}</main>
      </SidebarInset>
    </>
  );
}
