import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { SessionStore } from "./session-store.js";

const config = loadConfig();
const store = new SessionStore(config.sessionsDir);
const app = createApp(config, store);

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.log(`Pi Viewer listening on http://${config.host}:${info.port}`);
  console.log(`  sessions: ${config.sessionsDir}`);
  // Warm the summary cache so the first page load is fast.
  store.scan().then(
    (r) => console.log(`  ${r.sessions.length} sessions${r.invalidFiles ? `, ${r.invalidFiles} unreadable files` : ""}${r.error ? ` (${r.error})` : ""}`),
    (err) => console.error("initial scan failed", err),
  );
});

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
