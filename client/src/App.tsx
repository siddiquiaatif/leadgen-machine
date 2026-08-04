import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import DashboardLayout from "./components/DashboardLayout";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { ProductProvider } from "./contexts/ProductContext";
import Home from "./pages/Home";
import ProductsPage from "./pages/ProductsPage";
import LeadsPage from "./pages/LeadsPage";
import LeadDetailPage from "./pages/LeadDetailPage";
import PipelinePage from "./pages/PipelinePage";
import AnalyticsPage from "./pages/AnalyticsPage";
import BrainPage from "./pages/BrainPage";
import ActivityPage from "./pages/ActivityPage";
import InboxPage from "./pages/InboxPage";
import TemplatesPage from "./pages/TemplatesPage";
import ImportHistoryPage from "./pages/ImportHistoryPage";
import CompanyLookupPage from "./pages/CompanyLookupPage";
import SettingsPage from "./pages/SettingsPage";

function Router() {
  return (
    <DashboardLayout>
      <ProductProvider>
        <Switch>
          <Route path={"/"} component={Home} />
          <Route path={"/products"} component={ProductsPage} />
          <Route path={"/leads"} component={LeadsPage} />
          <Route path={"/leads/:id"} component={LeadDetailPage} />
          <Route path={"/lookup"} component={CompanyLookupPage} />
          <Route path={"/registry"} component={CompanyLookupPage} />
          <Route path={"/imports"} component={ImportHistoryPage} />
          <Route path={"/pipeline"} component={PipelinePage} />
          <Route path={"/inbox"} component={InboxPage} />
          <Route path={"/templates"} component={TemplatesPage} />
          <Route path={"/analytics"} component={AnalyticsPage} />
          <Route path={"/brain"} component={BrainPage} />
          <Route path={"/activity"} component={ActivityPage} />
          <Route path={"/settings"} component={SettingsPage} />
          <Route path={"/404"} component={NotFound} />
          <Route component={NotFound} />
        </Switch>
      </ProductProvider>
    </DashboardLayout>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider
        // Operator-Grade Terminal Brutalism. "mono" is the monolith theme
        // (near-black, white accent); "light" is the warm-paper counterpart
        // that proves no component names a colour directly. Both live in
        // client/src/index.css and are pre-applied by the script in
        // client/index.html before first paint.
        defaultTheme="mono"
        switchable
      >
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
