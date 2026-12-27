/**
 * Pure, framework-free Markdown streaming stabilizer and URL sanitizer.
 * Tested directly with Node's `node:test`.
 */

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Strictly validates link URLs to block XSS vectors like `javascript:`,
 * `data:`, and `vbscript:`. Returns `""` for unsafe URLs.
 */
export function sanitizeUrl(rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("#") || trimmed.startsWith("/")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (ALLOWED_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return trimmed;
    }
    return "";
  } catch {
    return "";
  }
}

/**
 * Stabilizes incomplete Markdown while tokens are actively streaming so
 * unclosed code fences or trailing bold markers do not flash raw syntax
 * or break layout. Returns `raw` untouched when `isStreaming` is false.
 */
export function stabilizeStreamingMarkdown(raw: string, isStreaming: boolean): string {
  if (!isStreaming || !raw) return raw;

  let out = raw;

  // Close an unclosed fenced code block (``` or ~~~)
  const fenceMatches = out.match(/(^|\n)(`{3,}|~{3,})/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    const lastFence = fenceMatches[fenceMatches.length - 1]!.trim();
    const fenceChar = lastFence[0] === "~" ? "~~~" : "```";
    out = `${out}\n${fenceChar}`;
    return out;
  }

  // Close an unclosed inline bold (**) marker outside of code blocks
  const doubleStarCount = (out.match(/\*\*/g) || []).length;
  if (doubleStarCount % 2 === 1 && !out.endsWith("*")) {
    out = `${out}**`;
  }

  return out;
}
