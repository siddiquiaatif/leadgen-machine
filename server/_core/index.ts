import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { handleScheduledFollowups } from "../scheduledFollowups";
import { handleScheduledImportResearch } from "../importQueue";
import { handleScheduledBulkActions } from "../bulkQueue";
import { handleResendWebhook } from "../resendWebhook";
import { registerUnsubscribeRoutes } from "../unsubscribeRoute";
import { registerAuthRoutes } from "../authRouter";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Resend's webhook signature covers the raw bytes, so this route must be
  // registered BEFORE express.json() replaces the body with a parsed object.
  app.post("/api/webhooks/resend", express.raw({ type: "*/*", limit: "2mb" }), handleResendWebhook);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  /**
   * Local email/password + Google sign-in, mounted under /api/auth.
   * Additive: the Manus OAuth routes above keep their own paths and their own
   * cookie, so the existing admin sign-in is unaffected.
   */
  registerAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // Scheduled task callbacks (Heartbeat cron) — must be registered before Vite fallthrough
  app.post("/api/scheduled/followups", handleScheduledFollowups);
  app.post("/api/scheduled/importResearch", handleScheduledImportResearch);
  app.post("/api/scheduled/bulkActions", handleScheduledBulkActions);
  // Public opt-out page — unauthenticated, and registered ahead of the SPA
  // fallthrough so the unsubscribe link in outreach mail always resolves here.
  registerUnsubscribeRoutes(app);
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
