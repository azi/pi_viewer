import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Config {
  host: string;
  port: number;
  sessionsDir: string;
  studyDir: string;
  dataDir: string;
  staticDir: string;
  /** Accepted Host header names (port ignored). Blocks DNS rebinding. */
  allowedHosts: Set<string>;
}

const here = path.dirname(fileURLToPath(import.meta.url));

function findStaticDir(): string {
  // built: dist/server/server/index.js -> dist/web ; dev (tsx): src/server -> dist/web
  const built = path.resolve(here, "../../web");
  return existsSync(path.join(built, "index.html")) ? built : path.resolve(here, "../../dist/web");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3456);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`Invalid PORT: ${env.PORT}`);
  const allowed = (env.ALLOWED_HOSTS ?? "localhost,127.0.0.1,[::1]")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return {
    host: env.HOST ?? "127.0.0.1",
    port,
    sessionsDir: path.resolve(env.SESSIONS_DIR ?? path.join(homedir(), ".pi/agent/sessions")),
    studyDir: path.resolve(env.STUDY_DIR ?? "/current/study"),
    dataDir: path.resolve(env.DATA_DIR ?? path.join(homedir(), ".pi-viewer")),
    staticDir: path.resolve(env.STATIC_DIR ?? findStaticDir()),
    allowedHosts: new Set(allowed),
  };
}
