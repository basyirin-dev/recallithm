import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const SOURCE_DATA_DIR = path.join(ROOT_DIR, "data");
const SERVER_ENTRY = path.join(ROOT_DIR, "app", "server.ts");

const REQUIRED_HEADERS = [
  "content-security-policy",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
  "permissions-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
] as const;

interface SpawnedServer {
  baseUrl: string;
  tempRoot: string;
  dataDir: string;
  proc: ReturnType<typeof Bun.spawn>;
}

function getFreePort(): number {
  const tmp = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
  const port = tmp.port;
  tmp.stop(true);
  return port;
}

function seedIsolatedDataDir(): { tempRoot: string; dataDir: string } {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "recallithm-hardening-"));
  const dataDir = path.join(tempRoot, "data");
  mkdirSync(dataDir, { recursive: true });
  for (const file of [
    "baseline_state.json",
    "starter_bank.json",
    "vocab_bank.json",
    "exam_day_tips.json",
  ]) {
    const src = path.join(SOURCE_DATA_DIR, file);
    if (existsSync(src)) {
      copyFileSync(src, path.join(dataDir, file));
    }
  }
  return { tempRoot, dataDir };
}

async function waitForHealth(baseUrl: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await Bun.sleep(100);
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}`);
}

async function startIsolatedServer(extraEnv: Record<string, string> = {}): Promise<SpawnedServer> {
  const port = getFreePort();
  const { tempRoot, dataDir } = seedIsolatedDataDir();
  const proc = Bun.spawn(["bun", "run", SERVER_ENTRY], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      RECALLITHM_DATA_DIR: dataDir,
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
      ...extraEnv,
    },
    stdout: "ignore",
    stderr: "pipe",
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitForHealth(baseUrl);
  return { baseUrl, tempRoot, dataDir, proc };
}

function stopIsolatedServer(srv: SpawnedServer | null): void {
  if (!srv) return;
  try {
    srv.proc.kill();
  } catch {
    // ignore already stopped
  }
  try {
    rmSync(srv.tempRoot, { recursive: true, force: true });
  } catch {
    // ignore cleanup race
  }
}

function assertAllSecurityHeaders(res: Response, label: string): void {
  for (const h of REQUIRED_HEADERS) {
    const val = res.headers.get(h);
    expect(val, `missing header ${h} on ${label}`).toBeTruthy();
  }
  const csp = res.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("script-src 'self'");
  const scriptSrcDirective = csp
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith("script-src"));
  expect(scriptSrcDirective).toBeTruthy();
  expect(scriptSrcDirective).not.toContain("unsafe-inline");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-frame-options")).toBe("DENY");
  expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
}

describe("server security hardening and legal/SEO routes", () => {
  let srv: SpawnedServer;

  beforeAll(async () => {
    process.env.NO_PROXY = "127.0.0.1,localhost";
    process.env.no_proxy = "127.0.0.1,localhost";
    srv = await startIsolatedServer();
  });

  afterAll(() => {
    stopIsolatedServer(srv);
  });

  test("7/7 security headers and strict CSP on /, /api/health, /privacy, and 404", async () => {
    for (const route of ["/", "/api/health", "/privacy", "/does-not-exist-page"]) {
      const res = await fetch(`${srv.baseUrl}${route}`);
      assertAllSecurityHeaders(res, route);
    }
  });

  test("HSTS is added when x-forwarded-proto is https", async () => {
    const res = await fetch(`${srv.baseUrl}/api/health`, {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains"
    );
  });

  test("GET /api/health exposes hardening metadata", async () => {
    const res = await fetch(`${srv.baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.ok).toBe(true);
    expect(data.securityHeadersEnabled).toBe(true);
    expect(data.csrfProtection).toBe(true);
    expect(data.rateLimitEnabled).toBe(true);
    expect(data.schemaVersion).toBe(2);
    expect(data.lastBackupAt === null || typeof data.lastBackupAt === "string").toBe(true);
  });

  test("CSRF Origin validation blocks cross-origin POST and allows same-origin POST", async () => {
    const evilRes = await fetch(`${srv.baseUrl}/api/settings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ analyticsConsent: true }),
    });
    expect(evilRes.status).toBe(403);
    assertAllSecurityHeaders(evilRes, "csrf-403");
    const evilJson = (await evilRes.json()) as { ok: boolean; error: string };
    expect(evilJson.ok).toBe(false);
    expect(evilJson.error).toContain("Cross-origin");

    const okRes = await fetch(`${srv.baseUrl}/api/settings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: srv.baseUrl,
      },
      body: JSON.stringify({ fsrsRetention: 0.9, autoFsrsOnNext: true }),
    });
    expect(okRes.status).toBe(200);
  });

  test("Payload size guard returns 413 on >1MB JSON", async () => {
    const oversized = JSON.stringify({ blob: "x".repeat(1_100_000) });
    const res = await fetch(`${srv.baseUrl}/api/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: oversized,
    });
    expect(res.status).toBe(413);
    assertAllSecurityHeaders(res, "payload-413");
    const json = (await res.json()) as { ok: boolean; error: string };
    expect(json.ok).toBe(false);
    expect(json.error).toBe("Payload too large");
  });

  test("SEO and legal routes return valid content and branded HTML 404", async () => {
    const robots = await fetch(`${srv.baseUrl}/robots.txt`);
    expect(robots.status).toBe(200);
    expect(robots.headers.get("content-type")).toContain("text/plain");
    const robotsText = await robots.text();
    expect(robotsText).toContain("Disallow: /api/");
    expect(robotsText).toContain("Sitemap: https://recallithm.amsyar-basy.workers.dev/sitemap.xml");

    const sitemap = await fetch(`${srv.baseUrl}/sitemap.xml`);
    expect(sitemap.status).toBe(200);
    expect(sitemap.headers.get("content-type")).toContain("application/xml");
    const xml = await sitemap.text();
    for (const loc of ["/", "/privacy", "/terms", "/accessibility"]) {
      expect(xml).toContain(`https://recallithm.amsyar-basy.workers.dev${loc}`);
    }

    for (const route of ["/privacy", "/terms", "/accessibility"]) {
      const res = await fetch(`${srv.baseUrl}${route}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      const html = await res.text();
      expect(html).toContain("/styles.css");
      expect(html).toContain("<h1");
    }

    const html404 = await fetch(`${srv.baseUrl}/nonexistent-route-xyz`);
    expect(html404.status).toBe(404);
    expect(html404.headers.get("content-type")).toContain("text/html");
    const body404 = await html404.text();
    expect(body404).toContain("/styles.css");
    expect(body404).toContain('href="/"');

    const api404 = await fetch(`${srv.baseUrl}/api/nonexistent-endpoint`);
    expect(api404.status).toBe(404);
    expect(api404.headers.get("content-type")).toContain("application/json");
    const apiJson = (await api404.json()) as { ok: boolean };
    expect(apiJson.ok).toBe(false);
  });

  test("/vendor/katex/* assets are served with immutable cache headers", async () => {
    const res = await fetch(`${srv.baseUrl}/vendor/katex/katex.min.css`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  test("/api/settings studentProfile and analyticsConsent roundtrip with bounds clamping", async () => {
    const postRes = await fetch(`${srv.baseUrl}/api/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentProfile: {
          displayName: "  Ada Lovelace  ",
          examDate: "2027-03-14",
          targetScore: 1999,
          baselineScore: 250,
          timezone: "Asia/Kuala_Lumpur",
          showCaseStudy: false,
        },
        analyticsConsent: true,
      }),
    });
    expect(postRes.status).toBe(200);

    const getRes = await fetch(`${srv.baseUrl}/api/settings`);
    expect(getRes.status).toBe(200);
    const data = (await getRes.json()) as {
      ok: boolean;
      settings: {
        fsrsRetention: number;
        autoFsrsOnNext: boolean;
        analyticsConsent: boolean;
        studentProfile?: {
          displayName?: string;
          examDate?: string;
          targetScore?: number;
          baselineScore?: number;
          timezone?: string;
          showCaseStudy?: boolean;
        };
      };
    };
    expect(data.settings.analyticsConsent).toBe(true);
    expect(data.settings.studentProfile?.displayName).toBe("Ada Lovelace");
    expect(data.settings.studentProfile?.examDate).toBe("2027-03-14");
    expect(data.settings.studentProfile?.targetScore).toBe(1600);
    expect(data.settings.studentProfile?.baselineScore).toBe(400);
    expect(data.settings.studentProfile?.timezone).toBe("Asia/Kuala_Lumpur");
    expect(data.settings.studentProfile?.showCaseStudy).toBe(false);

    // Invalid examDate is ignored cleanly
    await fetch(`${srv.baseUrl}/api/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentProfile: { examDate: "not-a-date" },
      }),
    });
    const afterInvalid = (await (await fetch(`${srv.baseUrl}/api/settings`)).json()) as {
      settings: { studentProfile?: { examDate?: string } };
    };
    expect(afterInvalid.settings.studentProfile?.examDate).toBe("2027-03-14");
  });

  test("POST /api/data/reset creates backup by default and clears isolated progress", async () => {
    // Seed an attempt and miss journal entry in isolated temp store
    const attRes = await fetch(`${srv.baseUrl}/api/attempt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: "TEST-Q1",
        section: "Math",
        domain: "Algebra",
        userAnswer: "A",
        correct: false,
        timeSec: 45,
      }),
    });
    expect(attRes.status).toBe(200);

    const mjRes = await fetch(`${srv.baseUrl}/api/miss-journal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: "TEST-Q1",
        section: "Math",
        domain: "Algebra",
        whyMissed: "Sign slip",
      }),
    });
    expect(mjRes.status).toBe(200);

    const resetRes = await fetch(`${srv.baseUrl}/api/data/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as {
      ok: boolean;
      cleared: boolean;
      backupCreated: boolean;
    };
    expect(resetJson.ok).toBe(true);
    expect(resetJson.cleared).toBe(true);
    expect(resetJson.backupCreated).toBe(true);

    const health = (await (await fetch(`${srv.baseUrl}/api/health`)).json()) as {
      attemptsCount: number;
      missJournalCount: number;
      importedCount: number;
    };
    expect(health.attemptsCount).toBe(0);
    expect(health.missJournalCount).toBe(0);
    expect(health.importedCount).toBe(0);
  });

  test("Rate limiter returns 429 with Retry-After when limit env=3 is exceeded", async () => {
    const rlSrv = await startIsolatedServer({ RECALLITHM_RATE_LIMIT_WRITE: "3" });
    try {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${rlSrv.baseUrl}/api/settings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ analyticsConsent: false }),
        });
        expect(res.status).toBe(200);
      }
      const blocked = await fetch(`${rlSrv.baseUrl}/api/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ analyticsConsent: false }),
      });
      expect(blocked.status).toBe(429);
      assertAllSecurityHeaders(blocked, "rate-limit-429");
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      expect(blocked.headers.get("x-ratelimit-limit")).toBe("3");
      expect(blocked.headers.get("x-ratelimit-remaining")).toBe("0");
    } finally {
      stopIsolatedServer(rlSrv);
    }
  });
});
