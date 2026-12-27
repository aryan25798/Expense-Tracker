import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeUrl, stabilizeStreamingMarkdown } from "../src/lib/markdown-utils.ts";

test("sanitizeUrl allows safe protocols and blocks XSS schemes", () => {
  assert.equal(sanitizeUrl("https://meridian.app/docs"), "https://meridian.app/docs");
  assert.equal(sanitizeUrl("http://example.com"), "http://example.com");
  assert.equal(sanitizeUrl("mailto:support@meridian.app"), "mailto:support@meridian.app");
  assert.equal(sanitizeUrl("#section-1"), "#section-1");
  assert.equal(sanitizeUrl("/accounts"), "/accounts");

  assert.equal(sanitizeUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeUrl("JAVASCRIPT:void(0)"), "");
  assert.equal(sanitizeUrl("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(sanitizeUrl("vbscript:msgbox(1)"), "");
});

test("stabilizeStreamingMarkdown closes incomplete code fences and bold markers during streaming", () => {
  const openFence = "```python\nx = 1";
  assert.equal(stabilizeStreamingMarkdown(openFence, true), "```python\nx = 1\n```");
  assert.equal(stabilizeStreamingMarkdown(openFence, false), openFence);

  const openBold = "Your **net worth";
  assert.equal(stabilizeStreamingMarkdown(openBold, true), "Your **net worth**");
  assert.equal(stabilizeStreamingMarkdown(openBold, false), openBold);

  const complete = "Your **net worth** is ₹1,00,000.";
  assert.equal(stabilizeStreamingMarkdown(complete, true), complete);
});
