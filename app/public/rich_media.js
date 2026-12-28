(() => {
  "use strict";

  const PLACEHOLDER_PREFIX = "\uE000RM_";
  const PLACEHOLDER_SUFFIX = "\uE001";
  const KATEX_CACHE_MAX = 1000;
  const katexCache = new Map();
  let katexHits = 0;
  let katexMisses = 0;

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeMediaUrl(rawUrl) {
    const cleaned = String(rawUrl ?? "")
      .replace(/&amp;/g, "&")
      .trim();
    if (!cleaned) return "";
    if (/^\/(?!\/)/.test(cleaned)) return cleaned;
    if (/^https?:\/\/[^\s"'<>]+$/i.test(cleaned)) return cleaned;
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml);(?:base64,[A-Za-z0-9+/=]+|utf8,[^\s"'<>]+|charset=utf-8,[^\s"'<>]+)$/i.test(cleaned)) {
      return cleaned;
    }
    return "";
  }

  function sanitizeLinkUrl(rawUrl) {
    const cleaned = String(rawUrl ?? "")
      .replace(/&amp;/g, "&")
      .trim();
    if (!cleaned) return "";
    if (/^(?:\/(?!\/)|#)/.test(cleaned)) return cleaned;
    if (/^https?:\/\/[^\s"'<>]+$/i.test(cleaned)) return cleaned;
    return "";
  }

  function highlightCodeTokens(rawCode) {
    const code = String(rawCode ?? "");
    const tokenRe =
      /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b(?:const|let|var|function|return|if|else|elif|for|while|break|continue|class|def|import|from|export|default|async|await|try|catch|finally|throw|raise|new|typeof|in|of|and|or|not|is|lambda|with|as|pass|yield|true|false|null|undefined|True|False|None)\b)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_$][\w$]*(?=\s*\())/g;

    let out = "";
    let lastIdx = 0;
    let match;
    while ((match = tokenRe.exec(code)) !== null) {
      if (match.index > lastIdx) {
        out += esc(code.slice(lastIdx, match.index));
      }
      if (match[1] !== undefined) {
        out += `<span class="tok-cmt">${esc(match[1])}</span>`;
      } else if (match[2] !== undefined) {
        out += `<span class="tok-str">${esc(match[2])}</span>`;
      } else if (match[3] !== undefined) {
        out += `<span class="tok-kw">${esc(match[3])}</span>`;
      } else if (match[4] !== undefined) {
        out += `<span class="tok-num">${esc(match[4])}</span>`;
      } else if (match[5] !== undefined) {
        out += `<span class="tok-fn">${esc(match[5])}</span>`;
      }
      lastIdx = tokenRe.lastIndex;
    }
    if (lastIdx < code.length) {
      out += esc(code.slice(lastIdx));
    }
    return out;
  }

  function renderLatexHtml(rawLatex, displayMode) {
    const tex = String(rawLatex ?? "").trim();
    const isDisplay = Boolean(displayMode);
    const katex = typeof window !== "undefined" ? window.katex : typeof globalThis !== "undefined" ? globalThis.katex : null;
    if (katex && typeof katex.renderToString === "function") {
      const cacheKey = `${isDisplay ? "D" : "I"}:${tex}`;
      if (katexCache.has(cacheKey)) {
        const cached = katexCache.get(cacheKey);
        katexCache.delete(cacheKey);
        katexCache.set(cacheKey, cached);
        katexHits += 1;
        return isDisplay ? `<div class="rm-math-display">${cached}</div>` : `<span class="rm-math-inline">${cached}</span>`;
      }
      try {
        katexMisses += 1;
        const html = katex.renderToString(tex, {
          displayMode: isDisplay,
          output: "html",
          throwOnError: false,
          strict: false,
          trust: false,
        });
        if (katexCache.size >= KATEX_CACHE_MAX) {
          const oldestKey = katexCache.keys().next().value;
          if (oldestKey !== undefined) {
            katexCache.delete(oldestKey);
          }
        }
        katexCache.set(cacheKey, html);
        return isDisplay ? `<div class="rm-math-display">${html}</div>` : `<span class="rm-math-inline">${html}</span>`;
      } catch (err) {
        console.warn("[recallithm:rich_media] KaTeX render fallback:", err);
      }
    }
    const fallback = `<code class="rm-math-fallback">${esc(tex)}</code>`;
    return isDisplay ? `<div class="rm-math-display">${fallback}</div>` : fallback;
  }

  function getPerfStats() {
    const total = katexHits + katexMisses;
    const hitRatePct = total > 0 ? Math.round((katexHits / total) * 1000) / 10 : 0;
    return {
      hits: katexHits,
      misses: katexMisses,
      size: katexCache.size,
      hitRatePct,
    };
  }

  function isTableSeparatorLine(line) {
    const trimmed = String(line ?? "").trim();
    if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
    return /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*(?::?-{3,}:?\s*\|?)?$/.test(trimmed);
  }

  function splitTableRow(line) {
    let trimmed = String(line ?? "").trim();
    if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
    if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
    return trimmed.split("|").map((cell) => cell.trim());
  }

  function parseTableAlignments(sepLine) {
    return splitTableRow(sepLine).map((cell) => {
      const left = cell.startsWith(":");
      const right = cell.endsWith(":");
      if (left && right) return "center";
      if (right) return "right";
      if (left) return "left";
      return "";
    });
  }

  function renderInline(escapedText) {
    let s = String(escapedText ?? "");
    const inlineTokens = [];
    const stash = (html) => {
      const idx = inlineTokens.length;
      inlineTokens.push(html);
      return `\uE002INL_${idx}\uE003`;
    };

    // Protect images with captions before bold/italic pass so attributes stay untouched
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, altText, rawUrl) => {
      const safeUrl = sanitizeMediaUrl(rawUrl);
      if (!safeUrl) return altText;
      const captionHtml = renderEmphasis(altText);
      return stash(
        `<figure class="rm-figure"><img src="${esc(safeUrl)}" alt="${altText}" loading="lazy" /><figcaption>${captionHtml}</figcaption></figure>`
      );
    });

    // Protect links [label](url) before bold/italic pass
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawUrl) => {
      const safeUrl = sanitizeLinkUrl(rawUrl);
      if (!safeUrl) return label;
      return stash(
        `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${renderEmphasis(label)}</a>`
      );
    });

    s = renderEmphasis(s);

    return s.replace(/\uE002INL_(\d+)\uE003/g, (_, idxStr) => {
      return inlineTokens[Number(idxStr)] ?? "";
    });
  }

  function renderEmphasis(text) {
    let s = String(text ?? "");
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_\n]+?)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s.,;:!?)]|$)/g, "$1<em>$2</em>");
    return s;
  }

  function renderRichMarkdownToHtml(rawText) {
    const input = String(rawText ?? "").replace(/\r\n?/g, "\n");
    if (!input.trim()) return "";

    const tokens = [];
    const makeToken = (html, isBlock = false) => {
      const idx = tokens.length;
      tokens.push({ html, isBlock });
      return `${PLACEHOLDER_PREFIX}${idx}${PLACEHOLDER_SUFFIX}`;
    };

    // 1. Extract & protect fenced code blocks BEFORE general escaping
    let working = input.replace(
      /(^|\n)[ \t]*```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```(?=\n|$)/g,
      (_, leading, lang, codeBody) => {
        const cleanBody = codeBody.replace(/\n$/, "");
        const langLabel = lang ? `<div class="rm-code-lang">${esc(lang)}</div>` : `<div class="rm-code-lang">code</div>`;
        const html = `<pre class="rm-code">${langLabel}<code>${highlightCodeTokens(cleanBody)}</code></pre>`;
        return `${leading}${makeToken(html, true)}`;
      }
    );

    // 2. Extract & protect display LaTeX $$...$$
    working = working.replace(/(^|[^\\])\$\$([\s\S]+?)\$\$/g, (_, pre, tex) => {
      return `${pre}${makeToken(renderLatexHtml(tex, true), true)}`;
    });

    // 3. Extract & protect inline LaTeX $...$ (guard against prose currency like "$12 and $20")
    working = working.replace(/(^|[^\\])\$(?!\s)([^$\n]*?\S)\$(?!\d)/g, (_, pre, tex) => {
      return `${pre}${makeToken(renderLatexHtml(tex, false), false)}`;
    });

    // Unescape escaped dollar signs \$ -> $
    working = working.replace(/\\\$/g, "$");

    // 4. Extract & protect inline code `...`
    working = working.replace(/`([^`\n]+)`/g, (_, codeText) => {
      return makeToken(`<code>${esc(codeText)}</code>`, false);
    });

    // 5. Escape ALL remaining raw HTML so arbitrary HTML never passes through
    working = esc(working);

    // 6. Block-level parse
    const lines = working.split("\n");
    const blocks = [];
    const blockTokenOnlyRe = new RegExp(`^\\s*${PLACEHOLDER_PREFIX}(\\d+)${PLACEHOLDER_SUFFIX}\\s*$`);
    const standaloneImageRe = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i += 1;
        continue;
      }

      // Standalone block placeholder (fenced code or display math)
      const tokMatch = line.match(blockTokenOnlyRe);
      if (tokMatch) {
        const tok = tokens[Number(tokMatch[1])];
        if (tok && tok.isBlock) {
          blocks.push(tok.html);
          i += 1;
          continue;
        }
      }

      // Standalone image figure ![alt caption](url)
      const imgMatch = line.match(standaloneImageRe);
      if (imgMatch) {
        const altText = imgMatch[1];
        const safeUrl = sanitizeMediaUrl(imgMatch[2]);
        if (safeUrl) {
          blocks.push(
            `<figure class="rm-figure"><img src="${esc(safeUrl)}" alt="${altText}" loading="lazy" /><figcaption>${altText}</figcaption></figure>`
          );
          i += 1;
          continue;
        }
      }

      // Headings (#..######)
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        blocks.push(`<h${level} class="rm-h rm-h${level}">${renderInline(headingMatch[2].trim())}</h${level}>`);
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:---|___|\*\*\*)\s*$/.test(line)) {
        blocks.push(`<hr class="rm-hr" />`);
        i += 1;
        continue;
      }

      // Markdown pipe table (header + separator row + optional body rows)
      if (line.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
        const headers = splitTableRow(line);
        const aligns = parseTableAlignments(lines[i + 1]);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          bodyRows.push(splitTableRow(lines[i]));
          i += 1;
        }
        const thHtml = headers
          .map((cell, colIdx) => {
            const alignAttr = aligns[colIdx] ? ` style="text-align:${aligns[colIdx]};"` : "";
            return `<th${alignAttr}>${renderInline(cell)}</th>`;
          })
          .join("");
        const bodyHtml = bodyRows
          .map(
            (row) =>
              `<tr>${headers
                .map((_, colIdx) => {
                  const alignAttr = aligns[colIdx] ? ` style="text-align:${aligns[colIdx]};"` : "";
                  return `<td${alignAttr}>${renderInline(row[colIdx] ?? "")}</td>`;
                })
                .join("")}</tr>`
          )
          .join("");
        blocks.push(`<table class="rm-table"><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`);
        continue;
      }

      // Blockquote (> ...)
      if (/^\s*&gt;\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s*&gt;\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*&gt;\s?/, ""));
          i += 1;
        }
        blocks.push(`<blockquote class="rm-quote">${renderInline(quoteLines.join("<br />"))}</blockquote>`);
        continue;
      }

      // Unordered list (- item or * item)
      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`);
          i += 1;
        }
        blocks.push(`<ul class="rm-list">${items.join("")}</ul>`);
        continue;
      }

      // Ordered list (1. item)
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
          i += 1;
        }
        blocks.push(`<ol class="rm-list">${items.join("")}</ol>`);
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !blockTokenOnlyRe.test(lines[i]) &&
        !standaloneImageRe.test(lines[i]) &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*&gt;\s?/.test(lines[i]) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        paraLines.push(lines[i].trim());
        i += 1;
      }
      if (paraLines.length > 0) {
        blocks.push(`<p>${renderInline(paraLines.join(" "))}</p>`);
      }
    }

    // 7. Restore placeholders
    const restoreRe = new RegExp(`${PLACEHOLDER_PREFIX}(\\d+)${PLACEHOLDER_SUFFIX}`, "g");
    return blocks.join("\n").replace(restoreRe, (_, idxStr) => {
      const tok = tokens[Number(idxStr)];
      return tok ? tok.html : "";
    });
  }

  function renderRichMarkdown(rawText, containerEl) {
    const html = renderRichMarkdownToHtml(rawText);
    if (containerEl && typeof containerEl === "object" && "innerHTML" in containerEl) {
      containerEl.innerHTML = html;
    }
    return html;
  }

  const api = {
    renderRichMarkdown,
    renderRichMarkdownToHtml,
    getPerfStats,
  };

  if (typeof window !== "undefined") {
    window.RecallithmRichMedia = api;
  } else if (typeof globalThis !== "undefined") {
    globalThis.RecallithmRichMedia = api;
  }
})();
