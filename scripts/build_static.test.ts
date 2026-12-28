import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStaticSite, renderMarkdownToHtml } from "./build_static.ts";

describe("Aspect E: Static Site Builder (bun build --splitting --minify + /guides/*)", () => {
  test("renderMarkdownToHtml escapes raw HTML and converts tables, code blocks, and headings", () => {
    const md = [
      "# Main Title",
      "## Clause Rules",
      "Use `semicolon` **carefully** and avoid <script>alert(1)</script>.",
      "",
      "| Rule | Example |",
      "|---|---|",
      "| IC; IC | She ran; he walked. |",
    ].join("\n");
    const { html, toc } = renderMarkdownToHtml(md);
    expect(toc.length).toBe(1);
    expect(toc[0].id).toBe("clause-rules");
    expect(html).toContain("<h2 id=\"clause-rules\">Clause Rules</h2>");
    expect(html).toContain("<table class=\"guide-table\">");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  test("emits complete Cloudflare-ready static dist with code splitting, SITE_ORIGIN, guides, and strict CSP", async () => {
    const tmpOut = path.join(os.tmpdir(), `recallithm-static-test-${Date.now()}`);
    const customOrigin = "https://preview.recallithm.example";
    try {
      const report = await buildStaticSite({
        outDir: tmpOut,
        siteOrigin: customOrigin,
        quiet: true,
      });

      // 1. Entry JS and lazy chunks emitted with content hashes and lean gzip budget
      expect(report.entryJsPath).toContain("/assets/entry-");
      expect(report.entryJsGzipBytes).toBeLessThan(65 * 1024);
      expect(report.cssPath).toContain("/assets/styles-");
      expect(report.chunks.some((c) => c.name.includes("analytics_chunk"))).toBe(true);
      expect(report.chunks.some((c) => c.name.includes("demo_chunk"))).toBe(true);

      // 2. index.html wired for static mode + SITE_ORIGIN + /guides/* + strict CSP (zero inline scripts)
      const indexHtml = readFileSync(path.join(tmpOut, "index.html"), "utf8");
      expect(indexHtml).toContain('<meta name="recallithm-mode" content="static" />');
      expect(indexHtml).toContain(`src="${report.entryJsPath}"`);
      expect(indexHtml).toContain(`href="${report.cssPath}"`);
      expect(indexHtml).toContain(customOrigin);
      expect(indexHtml).toContain('href="/guides/desmos-speed-playbook/"');
      for (const legacy of [
        "/offline_db.js",
        "/rich_media.js",
        "/tools.js",
        "/analytics.js",
        "/fsrs_ui.js",
        "/bank_filters.js",
        "/telemetry.js",
        "/demo_data.js",
        "/app.js",
      ]) {
        expect(indexHtml).not.toContain(`src="${legacy}"`);
      }

      const scripts = [...indexHtml.matchAll(/<script\b([^>]*)>/gi)];
      for (const m of scripts) {
        const attrs = m[1] || "";
        const ok = /\bsrc\s*=/i.test(attrs) || /type\s*=\s*["']application\/ld\+json["']/i.test(attrs);
        expect(ok).toBe(true);
      }

      // 3. Static /guides/* pages and legal/SEO routes exist
      const expectedFiles = [
        "guides/index.html",
        "guides/desmos-speed-playbook/index.html",
        "guides/sec-10-rule-tree/index.html",
        "guides/math-psda-geometry/index.html",
        "guides/exam-day-checklist/index.html",
        "privacy/index.html",
        "terms/index.html",
        "accessibility/index.html",
        "404.html",
        "_headers",
        "robots.txt",
        "sitemap.xml",
        "sw.js",
        "data/starter_bank.json",
        "data/vocab_bank.json",
      ];
      for (const rel of expectedFiles) {
        expect(existsSync(path.join(tmpOut, rel))).toBe(true);
      }

      const sitemap = readFileSync(path.join(tmpOut, "sitemap.xml"), "utf8");
      expect(sitemap).toContain(`${customOrigin}/guides/desmos-speed-playbook/`);
      expect(sitemap).toContain(`${customOrigin}/privacy/`);

      const headers = readFileSync(path.join(tmpOut, "_headers"), "utf8");
      expect(headers).toContain("Content-Security-Policy:");
      expect(headers).toContain("worker-src 'self'");
      expect(headers).toContain("font-src 'self' data:");
      expect(existsSync(path.join(tmpOut, "vendor/pdfjs/pdf.min.mjs"))).toBe(true);
      expect(existsSync(path.join(tmpOut, "vendor/pdfjs/pdf.worker.min.mjs"))).toBe(true);
      expect(headers).not.toContain("fonts.googleapis.com");
      expect(headers).not.toContain("fonts.gstatic.com");
      expect(headers).toContain("Strict-Transport-Security:");
      expect(headers).toContain("/fonts/*");
      expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");

      // Self-hosted fonts bundled cleanly with zero Google Fonts links
      expect(existsSync(path.join(tmpOut, "fonts/plus-jakarta-sans-latin.woff2"))).toBe(true);
      expect(existsSync(path.join(tmpOut, "fonts/jetbrains-mono-latin.woff2"))).toBe(true);
      expect(indexHtml).not.toContain("fonts.googleapis.com");
      expect(indexHtml).not.toContain("fonts.gstatic.com");
      expect(indexHtml).toContain('href="/fonts/plus-jakarta-sans-latin.woff2"');

      const sw = readFileSync(path.join(tmpOut, "sw.js"), "utf8");
      expect(sw).toContain(report.entryJsPath);
      expect(sw).toContain(report.cssPath);
      expect(sw).toContain("/fonts/plus-jakarta-sans-latin.woff2");
      expect(sw).toContain("/fonts/jetbrains-mono-latin.woff2");
      expect(sw).toContain("/data/starter_bank.json");
    } finally {
      rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});
