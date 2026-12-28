#!/usr/bin/env bun
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_SITE_ORIGIN, STUDY_GUIDES, type StudyGuideSpec } from "../src/config/sat_config.ts";

export interface BuildStaticOptions {
  rootDir?: string;
  outDir?: string;
  siteOrigin?: string;
  quiet?: boolean;
}

export interface BuildStaticReport {
  outDir: string;
  siteOrigin: string;
  entryJsPath: string;
  entryJsBytes: number;
  entryJsGzipBytes: number;
  cssPath: string;
  cssBytes: number;
  cssGzipBytes: number;
  chunks: Array<{ name: string; bytes: number; gzipBytes: number }>;
  guidePages: string[];
  staticPages: string[];
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 64) || "section";
}

function renderInlineMarkdown(raw: string): string {
  const escaped = escapeHtml(raw);
  // Protect inline code spans first
  const codeSpans: string[] = [];
  let s = escaped.replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  // Safe http(s) or relative links
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g, (_m, label, href) => {
    const external = /^https?:\/\//.test(href);
    const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${href}"${attrs}>${label}</a>`;
  });
  // Bold & italic
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,;:!?)]|$)/g, "$1<em>$2</em>");
  // Restore code spans
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeSpans[Number(idx)] || "");
  return s;
}

export function renderMarkdownToHtml(md: string): { html: string; toc: Array<{ level: number; id: string; text: string }> } {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  const toc: Array<{ level: number; id: string; text: string }> = [];
  const usedIds = new Set<string>();

  let i = 0;
  let skippedFirstH1 = false;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      out.push(`<pre class="guide-code"><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^(\s*[-*_]\s*){3,}$/.test(line)) {
      out.push("<hr />");
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawText = headingMatch[2].replace(/\s+#+\s*$/, "").trim();
      if (level === 1 && !skippedFirstH1) {
        skippedFirstH1 = true;
        i += 1;
        continue;
      }
      let id = slugifyHeading(rawText);
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${slugifyHeading(rawText)}-${suffix}`;
        suffix += 1;
      }
      usedIds.add(id);
      if (level === 2 || level === 3) {
        toc.push({ level, id, text: rawText });
      }
      out.push(`<h${level} id="${id}">${renderInlineMarkdown(rawText)}</h${level}>`);
      i += 1;
      continue;
    }

    // Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseCells(line);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(parseCells(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${renderInlineMarkdown(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      out.push(`<div class="table-scroll"><table class="guide-table">${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      out.push(`<blockquote class="guide-quote">${renderInlineMarkdown(quoteLines.join(" "))}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s|```|\s*[-*+]\s+|\s*\d+\.\s+|\s*>\s?)/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${renderInlineMarkdown(paraLines.join(" "))}</p>`);
    } else {
      i += 1;
    }
  }

  return { html: out.join("\n"), toc };
}

function renderStaticDocShell(opts: {
  title: string;
  description: string;
  canonicalPath: string;
  siteOrigin: string;
  cssHref: string;
  bodyHtml: string;
  breadcrumbHtml?: string;
  ldJson?: Record<string, unknown>;
}): string {
  const canonicalUrl = `${opts.siteOrigin}${opts.canonicalPath}`;
  const ldBlock = opts.ldJson
    ? `<script type="application/ld+json">${JSON.stringify(opts.ldJson)}</script>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.title)} — RECALLITHM</title>
  <meta name="description" content="${escapeHtml(opts.description)}" />
  <meta name="robots" content="index,follow" />
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="RECALLITHM" />
  <meta property="og:title" content="${escapeHtml(opts.title)} — RECALLITHM" />
  <meta property="og:description" content="${escapeHtml(opts.description)}" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="preload" href="/fonts/plus-jakarta-sans-latin.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="${escapeHtml(opts.cssHref)}" />
  <script src="/theme-init.js"></script>
  ${ldBlock}
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <header class="topbar topbar-minimal">
    <div class="topbar-row">
      <a href="/" class="brand-link" aria-label="RECALLITHM Workspace">
        <span class="brand-logo" aria-hidden="true">R</span>
        <span class="brand-name">RECALLITHM</span>
      </a>
      <nav class="tab-bar tab-bar-minimal" aria-label="Documentation navigation">
        <a href="/" class="tab-btn">Workspace</a>
        <a href="/guides/" class="tab-btn">Study Guides</a>
        <a href="/privacy/" class="tab-btn">Privacy</a>
      </nav>
    </div>
  </header>
  <main id="main-content" class="legal-doc-shell static-doc-main" tabindex="-1">
    ${opts.breadcrumbHtml || ""}
    ${opts.bodyHtml}
  </main>
  <footer class="site-footer" aria-label="Site footer">
    <div class="site-footer-grid">
      <div class="site-footer-col">
        <strong>RECALLITHM</strong>
        <p class="muted">Free Digital SAT practice with spaced repetition. Local-first, human-verified items, zero ads.</p>
      </div>
      <div class="site-footer-col">
        <strong>Study Guides</strong>
        <div class="site-footer-links">
          ${STUDY_GUIDES.map((g) => `<a href="/guides/${g.slug}/">${escapeHtml(g.title)}</a>`).join("\n          ")}
        </div>
      </div>
      <div class="site-footer-col">
        <strong>Legal &amp; Open Source</strong>
        <div class="site-footer-links">
          <a href="/privacy/">Privacy Policy</a>
          <a href="/terms/">Terms of Use</a>
          <a href="/accessibility/">Accessibility</a>
          <a href="/">Open Workbench</a>
        </div>
      </div>
    </div>
    <p class="site-footer-notice muted">Independent open-source software (MIT code · CC BY-SA 4.0 original items). Not affiliated with, endorsed by, or sponsored by College Board. SAT and Bluebook are registered trademarks of College Board.</p>
  </footer>
</body>
</html>
`;
}

function buildStaticHeaders(siteOrigin: string): string {
  const csp =
    "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
  return `# Cloudflare Workers Static Assets security and caching headers for ${siteOrigin}
/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Strict-Transport-Security: max-age=31536000; includeSubDomains

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/fonts/*
  Cache-Control: public, max-age=31536000, immutable

/vendor/*
  Cache-Control: public, max-age=31536000, immutable

/data/*
  Cache-Control: public, max-age=3600

/robots.txt
  Cache-Control: public, max-age=3600

/sitemap.xml
  Cache-Control: public, max-age=3600

/sw.js
  Cache-Control: no-cache
`;
}

function buildStaticSw(precacheUrls: string[]): string {
  return `/* RECALLITHM Static PWA Service Worker — Auto-generated by build_static.ts */
const CACHE_NAME = "recallithm-shell-v20";
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith("recallithm-shell-") && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/fonts/") || url.pathname.startsWith("/vendor/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((c) => c || caches.match("/index.html")))
  );
});
`;
}

function renderLegalPages(siteOrigin: string, cssHref: string): Array<{ relPath: string; html: string }> {
  const privacyHtml = renderStaticDocShell({
    title: "Privacy Policy",
    description: "Local-first Digital SAT practice with zero third-party trackers, zero ads, and full student data control.",
    canonicalPath: "/privacy/",
    siteOrigin,
    cssHref,
    bodyHtml: `
      <h1>Privacy Policy</h1>
      <p class="muted">Last updated: December 28, 2026</p>
      <p><strong>Local-first guarantee:</strong> RECALLITHM runs as a static browser web application. Your attempts, FSRS-6 review schedules, mistake journal entries, imported question packs, and study preferences are stored strictly on your device in IndexedDB.</p>
      <h2>1. Zero trackers, ads, or accounts</h2>
      <p>We do not require account registration and do not load third-party ad networks, behavioral tracking pixels, cross-site cookies, or session-replay scripts. Student data is never transmitted to or sold by RECALLITHM.</p>
      <h2>2. Consent-gated local diagnostics</h2>
      <p>Optional Core Web Vitals and funnel diagnostics are disabled by default. If enabled in Settings, events remain in your browser's localStorage and make zero network requests.</p>
      <h2>3. Minor safety (COPPA, GDPR-K, Malaysia PDPA)</h2>
      <p>Because default operation collects no personal information on remote servers, students can practice without submitting an email address, name, or birth date.</p>
      <h2>4. Portable JSON backups and erasure</h2>
      <ul>
        <li><strong>Export &amp; Smart Merge:</strong> Open Settings to export a portable JSON archive anytime, or import and merge a backup from another device without overwriting existing attempts.</li>
        <li><strong>Erasure:</strong> Click <em>Erase local data</em> inside Settings to wipe your browser's IndexedDB progress cleanly.</li>
      </ul>
      <h2>5. Optional patronage</h2>
      <p>RECALLITHM is free forever for students. Optional voluntary support is processed by hosted third-party patronage platforms and never unlocks gated study features.</p>
    `,
  });

  const termsHtml = renderStaticDocShell({
    title: "Terms of Use",
    description: "Free-forever student access, MIT code license, CC BY-SA 4.0 original items, and BYOD responsibility.",
    canonicalPath: "/terms/",
    siteOrigin,
    cssHref,
    bodyHtml: `
      <h1>Terms of Use</h1>
      <p class="muted">Last updated: December 28, 2026</p>
      <h2>1. Free forever for students</h2>
      <p>All study features—practice drills, FSRS-6 scheduling, automatic mistake journaling, adaptive mocks, and analytics—are free without paywalls or locked tiers.</p>
      <h2>2. Open-source licensing</h2>
      <p>Source code is licensed under MIT. Original starter bank items are licensed under CC BY-SA 4.0. Vendored third-party libraries (such as KaTeX) retain their respective open-source licenses.</p>
      <h2>3. Bring-your-own-data (BYOD) responsibility</h2>
      <p>Students who import local JSON packs or official PDFs remain responsible for ensuring they have the legal right to use those files for personal study. Imported materials stay strictly on your local device and are never redistributed by RECALLITHM.</p>
      <h2>4. College Board non-affiliation</h2>
      <p>RECALLITHM is independent open-source software. It is not affiliated with, endorsed by, or sponsored by College Board. SAT and Bluebook are registered trademarks of College Board.</p>
      <h2>5. Warranty disclaimer</h2>
      <p>This software is provided "as is" without warranty of any kind, including exam score guarantees.</p>
    `,
  });

  const accessibilityHtml = renderStaticDocShell({
    title: "Accessibility Statement",
    description: "WCAG 2.1 AA contrast commitment, keyboard navigation, reduced motion, and transparent gap tracking.",
    canonicalPath: "/accessibility/",
    siteOrigin,
    cssHref,
    bodyHtml: `
      <h1>Accessibility Statement</h1>
      <p class="muted">Last updated: December 28, 2026</p>
      <h2>1. Conformance target</h2>
      <p>RECALLITHM targets WCAG 2.1 Level AA across both Warm Cream Light and Deep Espresso Dark themes.</p>
      <h2>2. Keyboard and assistive support</h2>
      <ul>
        <li>Skip-to-content link at the top of every page.</li>
        <li>ARIA tablist semantics with Left/Right arrow navigation and visible focus rings.</li>
        <li>Full practice runner keyboard shortcuts (<code>A–D</code>, <code>Enter</code>, <code>←/→</code>, <code>G</code>, <code>E</code>, <code>M</code>, <code>F</code>, <code>Esc</code>) automatically suppressed while typing in inputs.</li>
        <li><code>prefers-reduced-motion: reduce</code> disables motion transitions.</li>
      </ul>
      <h2>3. Known gaps</h2>
      <p>Complex mathematical diagrams rely on concise alt text descriptions rather than full MathML DOM trees. Manual screen-reader sweeps across NVDA, VoiceOver, and TalkBack are tracked ahead of public v1.0 launch.</p>
    `,
  });

  const notFoundHtml = renderStaticDocShell({
    title: "Page Not Found",
    description: "The requested RECALLITHM page could not be found.",
    canonicalPath: "/404.html",
    siteOrigin,
    cssHref,
    bodyHtml: `
      <h1>Page not found</h1>
      <p class="muted">That route does not exist on this RECALLITHM site.</p>
      <div class="btn-row" style="margin-top:20px;">
        <a href="/" class="btn btn-primary btn-sm">Return to workspace</a>
        <a href="/guides/" class="btn btn-outline btn-sm">Browse study guides</a>
      </div>
    `,
  });

  return [
    { relPath: "privacy/index.html", html: privacyHtml },
    { relPath: "terms/index.html", html: termsHtml },
    { relPath: "accessibility/index.html", html: accessibilityHtml },
    { relPath: "404.html", html: notFoundHtml },
  ];
}

function buildGuidePages(
  rootDir: string,
  siteOrigin: string,
  cssHref: string
): Array<{ relPath: string; html: string; spec?: StudyGuideSpec }> {
  const results: Array<{ relPath: string; html: string; spec?: StudyGuideSpec }> = [];

  for (const spec of STUDY_GUIDES) {
    const srcPath = path.join(rootDir, spec.sourceFile);
    const md = existsSync(srcPath) ? readFileSync(srcPath, "utf8") : `# ${spec.title}\n\nGuide content unavailable.`;
    const { html, toc } = renderMarkdownToHtml(md);
    const tocHtml =
      toc.length > 0
        ? `<nav class="guide-toc" aria-label="On this page"><strong>On this page</strong><ul>${toc
            .filter((t) => t.level === 2)
            .map((t) => `<li><a href="#${t.id}">${escapeHtml(t.text.replace(/`/g, ""))}</a></li>`)
            .join("")}</ul></nav>`
        : "";

    const bodyHtml = `
      <div class="guide-header">
        <span class="today-eyebrow">${escapeHtml(spec.category)} · ${spec.readingMinutes} min read</span>
        <h1>${escapeHtml(spec.title)}</h1>
        <p class="muted">${escapeHtml(spec.description)}</p>
      </div>
      ${tocHtml}
      <article class="guide-prose">
        ${html}
      </article>
      <div class="guide-cta-bar">
        <span>Ready to drill this skill with FSRS-6 spaced repetition?</span>
        <a href="/" class="btn btn-primary btn-sm">Open RECALLITHM Practice</a>
      </div>
    `;

    const fullHtml = renderStaticDocShell({
      title: spec.title,
      description: spec.description,
      canonicalPath: `/guides/${spec.slug}/`,
      siteOrigin,
      cssHref,
      breadcrumbHtml: `<nav class="guide-breadcrumb" aria-label="Breadcrumb"><a href="/">Workspace</a> / <a href="/guides/">Guides</a> / <span>${escapeHtml(spec.title)}</span></nav>`,
      bodyHtml,
      ldJson: {
        "@context": "https://schema.org",
        "@type": "Article",
        headline: spec.title,
        description: spec.description,
        url: `${siteOrigin}/guides/${spec.slug}/`,
        author: { "@type": "Organization", name: "RECALLITHM" },
        isAccessibleForFree: true,
      },
    });

    results.push({ relPath: `guides/${spec.slug}/index.html`, html: fullHtml, spec });
  }

  const indexCards = STUDY_GUIDES.map(
    (g) => `
      <a class="guide-index-card" href="/guides/${g.slug}/">
        <span class="today-eyebrow">${escapeHtml(g.category)} · ${g.readingMinutes} min read</span>
        <h2>${escapeHtml(g.title)}</h2>
        <p class="muted">${escapeHtml(g.description)}</p>
      </a>
    `
  ).join("\n");

  const indexHtml = renderStaticDocShell({
    title: "Digital SAT Study Guides",
    description: "Free, human-verified Digital SAT playbooks for Desmos, Standard English Conventions, Math PSDA/Geometry, and Exam Day.",
    canonicalPath: "/guides/",
    siteOrigin,
    cssHref,
    breadcrumbHtml: `<nav class="guide-breadcrumb" aria-label="Breadcrumb"><a href="/">Workspace</a> / <span>Guides</span></nav>`,
    bodyHtml: `
      <div class="guide-header">
        <span class="today-eyebrow">OPEN-ACCESS PLAYBOOKS</span>
        <h1>Digital SAT Study Guides</h1>
        <p class="muted">High-yield execution rules written for 1200–1550+ self-study students. Zero ads, zero paywalls.</p>
      </div>
      <div class="guide-index-grid">
        ${indexCards}
      </div>
    `,
  });

  results.unshift({ relPath: "guides/index.html", html: indexHtml });
  return results;
}

export async function buildStaticSite(opts: BuildStaticOptions = {}): Promise<BuildStaticReport> {
  const rootDir = opts.rootDir || path.resolve(import.meta.dir, "..");
  const outDir = opts.outDir || path.join(rootDir, "dist");
  const siteOrigin = (opts.siteOrigin || process.env.SITE_ORIGIN || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(path.join(outDir, "assets"), { recursive: true });
  mkdirSync(path.join(outDir, "data"), { recursive: true });
  mkdirSync(path.join(outDir, "vendor"), { recursive: true });

  // 1. Bundle modular TypeScript entry with code splitting + minification
  const jsBuild = await Bun.build({
    entrypoints: [path.join(rootDir, "src/entry.ts")],
    outdir: path.join(outDir, "assets"),
    target: "browser",
    format: "esm",
    splitting: true,
    minify: true,
    external: ["/vendor/*"],
    naming: {
      entry: "[name]-[hash].[ext]",
      chunk: "chunk-[name]-[hash].[ext]",
      asset: "[name]-[hash].[ext]",
    },
    define: {
      "globalThis.__RECALLITHM_SITE_ORIGIN__": JSON.stringify(siteOrigin),
    },
  });

  if (!jsBuild.success) {
    const details = jsBuild.logs.map((l) => l.message).join("\n");
    throw new Error(`Bun.build JS failed:\n${details}`);
  }

  // 2. Bundle and minify CSS with content hash
  const cssBuild = await Bun.build({
    entrypoints: [path.join(rootDir, "app/public/styles.css")],
    outdir: path.join(outDir, "assets"),
    target: "browser",
    minify: true,
    external: ["/fonts/*"],
    naming: {
      entry: "styles-[hash].[ext]",
      asset: "[name]-[hash].[ext]",
    },
  });

  if (!cssBuild.success) {
    const details = cssBuild.logs.map((l) => l.message).join("\n");
    throw new Error(`Bun.build CSS failed:\n${details}`);
  }

  const entryArtifact = jsBuild.outputs.find((o) => o.kind === "entry-point" && o.path.endsWith(".js"));
  if (!entryArtifact) throw new Error("No JS entry-point artifact emitted by Bun.build");
  const entryName = path.basename(entryArtifact.path);
  const entryHref = `/assets/${entryName}`;
  const entryBytes = entryArtifact.size;
  const entryGzipBytes = Bun.gzipSync(new Uint8Array(await entryArtifact.arrayBuffer())).byteLength;

  const cssArtifact = cssBuild.outputs.find((o) => o.path.endsWith(".css"));
  if (!cssArtifact) throw new Error("No CSS artifact emitted by Bun.build");
  const cssName = path.basename(cssArtifact.path);
  const cssHref = `/assets/${cssName}`;
  const cssBytes = cssArtifact.size;
  const cssGzipBytes = Bun.gzipSync(new Uint8Array(await cssArtifact.arrayBuffer())).byteLength;

  const chunks: Array<{ name: string; bytes: number; gzipBytes: number }> = [];
  for (const artifact of jsBuild.outputs) {
    if (artifact === entryArtifact || !artifact.path.endsWith(".js")) continue;
    const gz = Bun.gzipSync(new Uint8Array(await artifact.arrayBuffer())).byteLength;
    chunks.push({ name: path.basename(artifact.path), bytes: artifact.size, gzipBytes: gz });
  }

  // 3. Copy static banks, self-hosted fonts, vendor KaTeX, icons, manifest, and theme-init
  cpSync(path.join(rootDir, "data/starter_bank.json"), path.join(outDir, "data/starter_bank.json"));
  cpSync(path.join(rootDir, "data/vocab_bank.json"), path.join(outDir, "data/vocab_bank.json"));
  if (existsSync(path.join(rootDir, "app/public/fonts"))) {
    cpSync(path.join(rootDir, "app/public/fonts"), path.join(outDir, "fonts"), { recursive: true });
  }
  if (existsSync(path.join(rootDir, "app/public/vendor"))) {
    cpSync(path.join(rootDir, "app/public/vendor"), path.join(outDir, "vendor"), { recursive: true });
  }
  for (const staticFile of ["favicon.svg", "manifest.json", "theme-init.js"]) {
    cpSync(path.join(rootDir, "app/public", staticFile), path.join(outDir, staticFile));
  }

  // 4. Transform index.html into static ESM production entry
  let indexHtml = readFileSync(path.join(rootDir, "app/public/index.html"), "utf8");
  indexHtml = indexHtml.replace(
    /<meta name="viewport"[^>]*>/,
    (m: string) => `${m}\n  <meta name="recallithm-mode" content="static" />`
  );
  indexHtml = indexHtml
    .replaceAll(DEFAULT_SITE_ORIGIN, siteOrigin)
    .replaceAll("https://recallithm.pages.dev", siteOrigin)
    .replaceAll("https://recallithm.org", siteOrigin);
  indexHtml = indexHtml.replace('href="/styles.css"', `href="${cssHref}"`);

  // Swap external GitHub doc links in footer to generated static /guides/* pages
  indexHtml = indexHtml
    .replace(
      /href="https:\/\/github\.com\/basyirin-dev\/recallithm\/blob\/main\/docs\/01_DESMOS_MAXIMAL_SPEED_PLAYBOOK\.md" target="_blank" rel="noopener"/g,
      'href="/guides/desmos-speed-playbook/"'
    )
    .replace(
      /href="https:\/\/github\.com\/basyirin-dev\/recallithm\/blob\/main\/docs\/02_SEC_10_RULE_DECISION_TREE\.md" target="_blank" rel="noopener"/g,
      'href="/guides/sec-10-rule-tree/"'
    )
    .replace(
      /href="https:\/\/github\.com\/basyirin-dev\/recallithm\/blob\/main\/docs\/03_MATH_PSDA_GEOMETRY_PLAYBOOK\.md" target="_blank" rel="noopener"/g,
      'href="/guides/math-psda-geometry/"'
    )
    .replace(
      /href="https:\/\/github\.com\/basyirin-dev\/recallithm\/blob\/main\/docs\/06_EXAM_DAY_TIPS_AND_SHORTCUTS\.md" target="_blank" rel="noopener"/g,
      'href="/guides/exam-day-checklist/"'
    )
    .replace("<strong>Study Guides (docs/)</strong>", "<strong>Study Guides</strong>")
    .replace('href="/privacy"', 'href="/privacy/"')
    .replace('href="/terms"', 'href="/terms/"')
    .replace('href="/accessibility"', 'href="/accessibility/"');

  // Replace all 9 legacy classic script tags with our single hashed ES module entry
  const legacyScriptBlockRegex =
    /\s*<script src="\/offline_db\.js"><\/script>[\s\S]*?<script src="\/app\.js"><\/script>/;
  if (!legacyScriptBlockRegex.test(indexHtml)) {
    throw new Error("Could not locate legacy script tag block in app/public/index.html");
  }
  indexHtml = indexHtml.replace(
    legacyScriptBlockRegex,
    `\n  <script type="module" src="${entryHref}"></script>`
  );
  writeFileSync(path.join(outDir, "index.html"), indexHtml, "utf8");

  // 5. Emit static /guides/* pages from docs/*.md
  const guidePages = buildGuidePages(rootDir, siteOrigin, cssHref);
  for (const page of guidePages) {
    const dest = path.join(outDir, page.relPath);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, page.html, "utf8");
  }

  // 6. Emit static legal & 404 pages
  const legalPages = renderLegalPages(siteOrigin, cssHref);
  for (const page of legalPages) {
    const dest = path.join(outDir, page.relPath);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, page.html, "utf8");
  }

  // 7. Emit robots.txt, sitemap.xml, _headers, and sw.js
  writeFileSync(
    path.join(outDir, "robots.txt"),
    `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${siteOrigin}/sitemap.xml\n`,
    "utf8"
  );

  const todayYmd = new Date().toISOString().slice(0, 10);
  const sitemapUrls = [
    { loc: `${siteOrigin}/`, priority: "1.0", changefreq: "weekly" },
    { loc: `${siteOrigin}/guides/`, priority: "0.9", changefreq: "monthly" },
    ...STUDY_GUIDES.map((g) => ({
      loc: `${siteOrigin}/guides/${g.slug}/`,
      priority: "0.8",
      changefreq: "monthly",
    })),
    { loc: `${siteOrigin}/privacy/`, priority: "0.4", changefreq: "monthly" },
    { loc: `${siteOrigin}/terms/`, priority: "0.4", changefreq: "monthly" },
    { loc: `${siteOrigin}/accessibility/`, priority: "0.4", changefreq: "monthly" },
  ];
  const sitemapXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    sitemapUrls
      .map(
        (u) =>
          `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${todayYmd}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
      )
      .join("\n") +
    `\n</urlset>\n`;
  writeFileSync(path.join(outDir, "sitemap.xml"), sitemapXml, "utf8");
  writeFileSync(path.join(outDir, "_headers"), buildStaticHeaders(siteOrigin), "utf8");

  const precacheUrls = [
    "/",
    "/index.html",
    cssHref,
    entryHref,
    "/fonts/plus-jakarta-sans-latin.woff2",
    "/fonts/jetbrains-mono-latin.woff2",
    "/theme-init.js",
    "/favicon.svg",
    "/manifest.json",
    "/data/starter_bank.json",
    "/data/vocab_bank.json",
  ];
  writeFileSync(path.join(outDir, "sw.js"), buildStaticSw(precacheUrls), "utf8");

  const report: BuildStaticReport = {
    outDir,
    siteOrigin,
    entryJsPath: entryHref,
    entryJsBytes: entryBytes,
    entryJsGzipBytes: entryGzipBytes,
    cssPath: cssHref,
    cssBytes,
    cssGzipBytes,
    chunks,
    guidePages: guidePages.map((p) => p.relPath),
    staticPages: legalPages.map((p) => p.relPath),
  };

  if (!opts.quiet) {
    const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
    console.log(`Built RECALLITHM static site -> ${outDir} (SITE_ORIGIN=${siteOrigin})`);
    console.log(`  Entry JS : ${entryName} (${kb(entryBytes)} raw, ${kb(entryGzipBytes)} gzip)`);
    console.log(`  CSS      : ${cssName} (${kb(cssBytes)} raw, ${kb(cssGzipBytes)} gzip)`);
    for (const c of chunks) {
      console.log(`  Chunk    : ${c.name} (${kb(c.bytes)} raw, ${kb(c.gzipBytes)} gzip)`);
    }
    console.log(`  Guides   : ${guidePages.length} static HTML pages emitted`);
    console.log(`  Legal    : ${legalPages.length} static HTML pages emitted + _headers + robots.txt + sitemap.xml + sw.js`);
    const assetFiles = readdirSync(path.join(outDir, "assets"));
    console.log(`  Assets   : ${assetFiles.length} content-hashed files in dist/assets/`);
  }

  return report;
}

if (import.meta.main) {
  await buildStaticSite();
}
