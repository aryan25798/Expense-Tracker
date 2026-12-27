import { memo, useMemo } from "react";
import { marked, type Token, type Tokens } from "marked";
import { ScrollView, StyleSheet, Text, useColorScheme, View } from "react-native";
import { getThemeColors, radii, type ThemeColors } from "../theme/tokens";

function renderInlineTokens(tokens: Token[] | undefined, styles: ReturnType<typeof makeStyles>) {
  if (!tokens || tokens.length === 0) return null;
  return tokens.map((tok, i) => {
    switch (tok.type) {
      case "strong":
        return (
          <Text key={i} style={styles.bold}>
            {renderInlineTokens((tok as Tokens.Strong).tokens, styles)}
          </Text>
        );
      case "em":
        return (
          <Text key={i} style={styles.italic}>
            {renderInlineTokens((tok as Tokens.Em).tokens, styles)}
          </Text>
        );
      case "del":
        return (
          <Text key={i} style={styles.strike}>
            {renderInlineTokens((tok as Tokens.Del).tokens, styles)}
          </Text>
        );
      case "codespan":
        return (
          <Text key={i} style={styles.inlineCode}>
            {(tok as Tokens.Codespan).text}
          </Text>
        );
      case "link":
        return (
          <Text key={i} style={styles.link}>
            {renderInlineTokens((tok as Tokens.Link).tokens, styles)}
          </Text>
        );
      case "br":
        return "\n";
      default:
        return "text" in tok ? (tok as Tokens.Text).text : (tok as Tokens.Generic).raw;
    }
  });
}

/**
 * Renders GFM Markdown natively in React Native using `marked.lexer`
 * (headings, bold/italic/strikethrough, inline code, lists, blockquotes,
 * fenced code blocks, and scrollable tables). Falls back safely on errors.
 */
export const MarkdownMessage = memo(function MarkdownMessage({ content }: { content: string }) {
  const scheme = useColorScheme();
  const c = getThemeColors(scheme);
  const styles = useMemo(() => makeStyles(c), [c]);

  const tokens = useMemo(() => {
    try {
      return marked.lexer(content || "", { gfm: true, breaks: true });
    } catch {
      return null;
    }
  }, [content]);

  if (!content) return null;
  if (!tokens) {
    return (
      <Text selectable style={styles.body}>
        {content}
      </Text>
    );
  }

  return (
    <View style={styles.root}>
      {tokens.map((tok, idx) => {
        if (tok.type === "space") return null;

        if (tok.type === "heading") {
          const h = tok as Tokens.Heading;
          const hStyle =
            h.depth === 1 ? styles.h1 : h.depth === 2 ? styles.h2 : styles.h3;
          return (
            <Text key={idx} selectable style={hStyle}>
              {renderInlineTokens(h.tokens, styles)}
            </Text>
          );
        }

        if (tok.type === "paragraph") {
          const p = tok as Tokens.Paragraph;
          return (
            <Text key={idx} selectable style={styles.body}>
              {renderInlineTokens(p.tokens, styles)}
            </Text>
          );
        }

        if (tok.type === "list") {
          const list = tok as Tokens.List;
          return (
            <View key={idx} style={styles.list}>
              {list.items.map((item, li) => (
                <View key={li} style={styles.listItem}>
                  <Text style={styles.bullet}>
                    {list.ordered ? `${li + 1}.` : "•"}
                  </Text>
                  <Text selectable style={[styles.body, { flex: 1 }]}>
                    {renderInlineTokens(item.tokens, styles)}
                  </Text>
                </View>
              ))}
            </View>
          );
        }

        if (tok.type === "code") {
          const code = tok as Tokens.Code;
          return (
            <View key={idx} style={styles.codeBox}>
              <Text style={styles.codeLang}>{(code.lang || "text").toUpperCase()}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator>
                <Text selectable style={styles.codeText}>
                  {code.text}
                </Text>
              </ScrollView>
            </View>
          );
        }

        if (tok.type === "blockquote") {
          const bq = tok as Tokens.Blockquote;
          return (
            <View key={idx} style={styles.blockquote}>
              <Text selectable style={styles.blockquoteText}>
                {bq.text}
              </Text>
            </View>
          );
        }

        if (tok.type === "table") {
          const tbl = tok as Tokens.Table;
          return (
            <ScrollView
              key={idx}
              horizontal
              showsHorizontalScrollIndicator
              style={styles.tableWrap}
            >
              <View>
                <View style={styles.tableHeaderRow}>
                  {tbl.header.map((cell, ci) => (
                    <Text key={ci} style={[styles.tableCell, styles.tableHeaderCell]}>
                      {cell.text}
                    </Text>
                  ))}
                </View>
                {tbl.rows.map((row, ri) => (
                  <View key={ri} style={styles.tableRow}>
                    {row.map((cell, ci) => (
                      <Text key={ci} style={styles.tableCell}>
                        {cell.text}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          );
        }

        if (tok.type === "hr") {
          return <View key={idx} style={styles.hr} />;
        }

        return (
          <Text key={idx} selectable style={styles.body}>
            {"text" in tok ? String((tok as Tokens.Generic).text ?? tok.raw) : tok.raw}
          </Text>
        );
      })}
    </View>
  );
});

function makeStyles(c: ThemeColors) {
  return StyleSheet.create({
    root: { gap: 6 },
    body: { color: c.text, fontSize: 14, lineHeight: 20 },
    h1: { color: c.text, fontSize: 17, fontWeight: "700", lineHeight: 23, marginTop: 4 },
    h2: { color: c.text, fontSize: 15, fontWeight: "700", lineHeight: 21, marginTop: 4 },
    h3: { color: c.text, fontSize: 14, fontWeight: "700", lineHeight: 20, marginTop: 2 },
    bold: { fontWeight: "700" },
    italic: { fontStyle: "italic" },
    strike: { textDecorationLine: "line-through" },
    link: { color: c.accent, textDecorationLine: "underline" },
    inlineCode: {
      fontFamily: "monospace",
      fontSize: 12,
      backgroundColor: c.surfaceSubtle,
      color: c.text,
    },
    list: { gap: 4, paddingLeft: 2 },
    listItem: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
    bullet: { color: c.textSecondary, fontSize: 14, lineHeight: 20, minWidth: 16 },
    codeBox: {
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: radii.md,
      backgroundColor: c.surfaceSubtle,
      overflow: "hidden",
      marginVertical: 2,
    },
    codeLang: {
      fontSize: 10,
      fontWeight: "600",
      color: c.textSecondary,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    codeText: {
      fontFamily: "monospace",
      fontSize: 12,
      lineHeight: 18,
      color: c.text,
      padding: 10,
    },
    blockquote: {
      borderLeftWidth: 3,
      borderLeftColor: c.accent,
      paddingLeft: 10,
      marginVertical: 2,
    },
    blockquoteText: { color: c.textSecondary, fontSize: 13, fontStyle: "italic", lineHeight: 19 },
    tableWrap: {
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: radii.md,
      marginVertical: 2,
    },
    tableHeaderRow: {
      flexDirection: "row",
      backgroundColor: c.surfaceSubtle,
      borderBottomWidth: 1,
      borderBottomColor: c.borderStrong,
    },
    tableRow: {
      flexDirection: "row",
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    tableCell: {
      minWidth: 96,
      paddingHorizontal: 10,
      paddingVertical: 6,
      fontSize: 12,
      color: c.textSecondary,
    },
    tableHeaderCell: {
      fontWeight: "700",
      color: c.text,
    },
    hr: {
      height: 1,
      backgroundColor: c.border,
      marginVertical: 4,
    },
  });
}
