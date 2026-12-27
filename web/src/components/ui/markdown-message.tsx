"use client";

import React, { Component, memo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { sanitizeUrl, stabilizeStreamingMarkdown } from "@/lib/markdown-utils";

const SANITIZE_SCHEMA = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), "className"],
    span: [...(defaultSchema.attributes?.span ?? []), "className"],
    th: [...(defaultSchema.attributes?.th ?? []), "align"],
    td: [...(defaultSchema.attributes?.td ?? []), "align"],
    input: [...(defaultSchema.attributes?.input ?? []), "type", "checked", "disabled"],
  },
};

class MarkdownErrorBoundary extends Component<
  { fallback: string; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { fallback: string }) {
    if (prevProps.fallback !== this.props.fallback && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <p className="copilot-message-content whitespace-pre-wrap">{this.props.fallback}</p>
      );
    }
    return this.props.children;
  }
}

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (React.isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const langMatch = /language-([\w-]+)/.exec(className ?? "");
  const language = langMatch?.[1] ?? "text";
  const rawCode = extractText(children).replace(/\n$/, "");

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(rawCode).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      });
    }
  };

  return (
    <div
      className="my-2.5 overflow-hidden rounded-lg border"
      style={{
        borderColor: "var(--border-strong)",
        backgroundColor: "var(--surface)",
      }}
    >
      <div
        className="flex items-center justify-between border-b px-3 py-1.5 text-[11px]"
        style={{
          borderColor: "var(--border)",
          backgroundColor: "var(--surface-subtle)",
          color: "var(--text-secondary)",
        }}
      >
        <span className="font-code font-medium uppercase tracking-wide">{language}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${language} code`}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:opacity-80 cursor-pointer"
          style={{ color: copied ? "var(--pos-text)" : "var(--text-secondary)" }}
        >
          {copied ? (
            <>
              <Check className="h-3 w-3" strokeWidth={1.75} />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" strokeWidth={1.75} />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="copilot-code-block overflow-x-auto p-3 text-[12px] leading-relaxed font-code">
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}

export const MarkdownMessage = memo(function MarkdownMessage({
  content,
  isStreaming = false,
}: {
  content: string;
  isStreaming?: boolean;
}) {
  if (!content) return null;
  const stabilized = stabilizeStreamingMarkdown(content, isStreaming);

  return (
    <MarkdownErrorBoundary fallback={content}>
      <div className="meridian-markdown copilot-message-content min-w-0">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[[rehypeSanitize, SANITIZE_SCHEMA], rehypeHighlight]}
          urlTransform={sanitizeUrl}
          components={{
            h1: ({ children }) => (
              <h1 className="mt-3 mb-1.5 text-base font-semibold tracking-tight first:mt-0">
                {children}
              </h1>
            ),
            h2: ({ children }) => (
              <h2 className="mt-3 mb-1.5 text-[15px] font-semibold tracking-tight first:mt-0">
                {children}
              </h2>
            ),
            h3: ({ children }) => (
              <h3 className="mt-2.5 mb-1 text-sm font-semibold first:mt-0">{children}</h3>
            ),
            h4: ({ children }) => (
              <h4 className="mt-2 mb-1 text-[13px] font-semibold first:mt-0">{children}</h4>
            ),
            p: ({ children }) => <p className="my-1.5 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
            ul: ({ children }) => (
              <ul className="my-1.5 list-disc space-y-1 pl-5 first:mt-0 last:mb-0">{children}</ul>
            ),
            ol: ({ children }) => (
              <ol className="my-1.5 list-decimal space-y-1 pl-5 first:mt-0 last:mb-0">{children}</ol>
            ),
            li: ({ children }) => <li className="leading-relaxed">{children}</li>,
            strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
            em: ({ children }) => <em className="italic">{children}</em>,
            blockquote: ({ children }) => (
              <blockquote
                className="my-2 border-l-2 pl-3 italic"
                style={{
                  borderColor: "var(--accent)",
                  color: "var(--text-secondary)",
                }}
              >
                {children}
              </blockquote>
            ),
            hr: () => (
              <hr className="my-3 border-0 border-t" style={{ borderColor: "var(--border)" }} />
            ),
            a: ({ href, children }) => {
              const safeHref = href ? sanitizeUrl(href) : "";
              if (!safeHref) {
                return <span className="underline">{children}</span>;
              }
              return (
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-1 underline-offset-2 hover:opacity-80"
                  style={{ color: "var(--accent)" }}
                >
                  {children}
                </a>
              );
            },
            table: ({ children }) => (
              <div
                className="copilot-code-block my-2.5 overflow-x-auto rounded-lg border"
                style={{ borderColor: "var(--border-strong)" }}
              >
                <table className="w-full border-collapse text-left text-[12px] num-tabular">
                  {children}
                </table>
              </div>
            ),
            thead: ({ children }) => (
              <thead style={{ backgroundColor: "var(--surface-subtle)" }}>{children}</thead>
            ),
            th: ({ children }) => (
              <th
                className="border-b px-3 py-2 font-semibold whitespace-nowrap"
                style={{ borderColor: "var(--border-strong)", color: "var(--text)" }}
              >
                {children}
              </th>
            ),
            td: ({ children }) => (
              <td
                className="border-t px-3 py-1.5 align-top whitespace-nowrap"
                style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
              >
                {children}
              </td>
            ),
            pre: ({ children }) => {
              const child = React.Children.toArray(children)[0];
              if (React.isValidElement<{ className?: string; children?: ReactNode }>(child)) {
                return (
                  <CodeBlock className={child.props.className}>
                    {child.props.children}
                  </CodeBlock>
                );
              }
              return <CodeBlock>{children}</CodeBlock>;
            },
            code: ({ className, children }) => {
              const isBlock = Boolean(className?.includes("language-"));
              if (isBlock) {
                return <code className={className}>{children}</code>;
              }
              return (
                <code
                  className="rounded px-1.5 py-0.5 text-[12px] font-code"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    color: "var(--text)",
                    border: "1px solid var(--border)",
                  }}
                >
                  {children}
                </code>
              );
            },
          }}
        >
          {stabilized}
        </ReactMarkdown>
      </div>
    </MarkdownErrorBoundary>
  );
});
