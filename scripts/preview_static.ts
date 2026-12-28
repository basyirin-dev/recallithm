#!/usr/bin/env bun
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const DIST_DIR = path.resolve(process.env.RECALLITHM_DIST_DIR || path.join(ROOT, "dist"));
const PORT = Number(process.env.PORT || 4195);

interface HeaderRule {
  prefix: string;
  headers: Array<[string, string]>;
}

function parseCloudflareHeaders(filePath: string): HeaderRule[] {
  if (!existsSync(filePath)) return [];
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  const rules: HeaderRule[] = [];
  let current: HeaderRule | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (!raw.startsWith(" ") && !raw.startsWith("\t") && line.startsWith("/")) {
      current = { prefix: line, headers: [] };
      rules.push(current);
    } else if (current) {
      const idx = line.indexOf(":");
      if (idx > 0) {
        current.headers.push([line.slice(0, idx).trim(), line.slice(idx + 1).trim()]);
      }
    }
  }
  return rules;
}

function matchHeaderRules(pathname: string, rules: HeaderRule[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of rules) {
    const matches =
      rule.prefix === "/*" ||
      (rule.prefix.endsWith("/*") && pathname.startsWith(rule.prefix.slice(0, -1))) ||
      rule.prefix === pathname;
    if (matches) {
      for (const [k, v] of rule.headers) out[k] = v;
    }
  }
  return out;
}

function contentTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".xml": "application/xml; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

function resolveStaticFile(pathname: string): { filePath: string | null; status: number } {
  const clean = decodeURIComponent(pathname).replace(/^\/+/, "");
  const candidates =
    !clean
      ? [path.join(DIST_DIR, "index.html")]
      : [
          path.join(DIST_DIR, clean),
          path.join(DIST_DIR, clean, "index.html"),
          path.join(DIST_DIR, `${clean}.html`),
        ];

  for (const cand of candidates) {
    const resolved = path.resolve(cand);
    if (!resolved.startsWith(DIST_DIR + path.sep) && resolved !== path.join(DIST_DIR, "index.html")) {
      continue;
    }
    if (existsSync(resolved) && statSync(resolved).isFile()) {
      return { filePath: resolved, status: 200 };
    }
  }

  const notFound = path.join(DIST_DIR, "404.html");
  return { filePath: existsSync(notFound) ? notFound : null, status: 404 };
}

if (!existsSync(DIST_DIR)) {
  console.error(`Static dist directory not found at ${DIST_DIR}. Run "bun run build" first.`);
  process.exit(1);
}

const headerRules = parseCloudflareHeaders(path.join(DIST_DIR, "_headers"));

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  fetch(req: Request): Response {
    const url = new URL(req.url);
    const { filePath, status } = resolveStaticFile(url.pathname);
    const headers: Record<string, string> = {
      ...matchHeaderRules(url.pathname, headerRules),
      "Content-Type": filePath ? contentTypeFor(filePath) : "text/plain; charset=utf-8",
    };
    if (!filePath) {
      return new Response("Not Found", { status: 404, headers });
    }
    return new Response(Bun.file(filePath) as unknown as BodyInit, { status, headers });
  },
});

console.log(`RECALLITHM static preview listening on http://127.0.0.1:${server.port} (serving ${DIST_DIR})`);
