import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import type * as SQLite from "expo-sqlite";
import { getMeta, setMeta } from "../db/sqlite";
import {
  acceptAgentMessage,
  cancelGeneration,
  createConversation,
  DEFAULT_API_BASE_URL,
  getConversation,
  getGenerationStatus,
  sendAgentMessage,
} from "../lib/api-client";
import {
  copilotMetaKey,
  createOptimisticMobileTurn,
  getCopilotLayoutMode,
  MODULE_CONTEXT_LABELS,
  MODULE_CONTEXT_PROMPTS,
  reconcileMobileMessages,
  type MobileChatMessage,
  type MobileTabId,
} from "../lib/copilot-helpers";
import { getThemeColors, radii, spacing, type ThemeColors } from "../theme/tokens";
import { MarkdownMessage } from "./MarkdownMessage";

const PAGE_SIZE = 20;

interface QueuedMobileTurn {
  content: string;
  clientMessageId: string;
  requestId: string;
}

function makeClientId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

interface GlobalAICopilotProps {
  activeTab: MobileTabId;
  userId: string;
  accessToken: string;
  db: SQLite.SQLiteDatabase | null;
  extraBottomOffset?: number;
}

/**
 * Globally mounted Android/iOS Ask AI pill & chat window with:
 * - Immediate synchronous optimistic user message + queued assistant placeholder
 * - Strict deterministic user-before-assistant ordering & sequence numbers
 * - Sequential per-conversation send queue for rapid consecutive messages
 * - Phase A fast acceptance + idempotency keys (no duplicate user messages on retry)
 * - Stop Generation backend cancellation & generation recovery on reopen
 */
export const GlobalAICopilot = memo(function GlobalAICopilot({
  activeTab,
  userId,
  accessToken,
  db,
  extraBottomOffset = 0,
}: GlobalAICopilotProps) {
  const scheme = useColorScheme();
  const c = getThemeColors(scheme);
  const { width, height } = useWindowDimensions();
  const layout = useMemo(() => getCopilotLayoutMode(width, height), [width, height]);
  const styles = useMemo(() => makeStyles(c), [c]);

  const [open, setOpen] = useState(false);
  const [convId, setConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MobileChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [oldestId, setOldestId] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);

  const scrollRef = useRef<ScrollView | null>(null);
  const convIdRef = useRef<string | null>(null);
  const loadedConvRef = useRef<string | null>(null);
  const restoredUserRef = useRef<string | null>(null);
  const orderCounterRef = useRef(1000);
  const queueRef = useRef<QueuedMobileTurn[]>([]);
  const processingRef = useRef(false);
  const activeReqIdRef = useRef<string | null>(null);
  const activeExecIdRef = useRef<string | null>(null);
  const cancelledReqsRef = useRef<Set<string>>(new Set());
  const lastSendSigRef = useRef<{ text: string; at: number } | null>(null);

  useEffect(() => {
    convIdRef.current = convId;
  }, [convId]);

  const moduleLabel = MODULE_CONTEXT_LABELS[activeTab] ?? "Home";
  const suggestions = MODULE_CONTEXT_PROMPTS[activeTab] ?? MODULE_CONTEXT_PROMPTS.home;

  useEffect(() => {
    if (!db || !userId || restoredUserRef.current === userId) return;
    restoredUserRef.current = userId;
    loadedConvRef.current = null;
    queueRef.current = [];
    setMessages([]);
    setConvId(null);
    setHasMore(false);
    setOldestId(null);
    setError(null);
    setPrompt("");

    let cancelled = false;
    void Promise.all([
      getMeta(db, copilotMetaKey(userId, "draft")),
      getMeta(db, copilotMetaKey(userId, "conv")),
    ]).then(([savedDraft, savedConv]) => {
      if (cancelled) return;
      if (savedDraft) setPrompt(savedDraft);
      if (savedConv) setConvId(savedConv);
    });
    return () => {
      cancelled = true;
    };
  }, [db, userId]);

  useEffect(() => {
    if (!db || !userId || restoredUserRef.current !== userId) return;
    const t = setTimeout(() => {
      void setMeta(db, copilotMetaKey(userId, "draft"), prompt);
    }, 300);
    return () => clearTimeout(t);
  }, [db, userId, prompt]);

  useEffect(() => {
    if (!open || !convId || !accessToken) return;
    if (loadedConvRef.current === convId || messages.length > 0) return;

    loadedConvRef.current = convId;
    setLoadingHistory(true);
    setError(null);
    void getConversation(convId, accessToken, { limit: PAGE_SIZE }, DEFAULT_API_BASE_URL)
      .then((res) => {
        setMessages((prev) => reconcileMobileMessages(prev, res.messages));
        setHasMore(Boolean(res.has_more));
        setOldestId(res.oldest_message_id ?? res.messages[0]?.id ?? null);

        const inProgress = res.messages.find(
          (m) =>
            m.role === "assistant" &&
            m.execution_id &&
            (m.status === "queued" || m.status === "thinking" || m.status === "streaming"),
        );
        if (inProgress?.execution_id) {
          void getGenerationStatus(convId, inProgress.execution_id, accessToken, DEFAULT_API_BASE_URL)
            .then((st) => {
              const recovered = [st.user_message, st.assistant_message].filter(
                (x): x is NonNullable<typeof x> => Boolean(x),
              );
              if (recovered.length > 0) {
                setMessages((prev) => reconcileMobileMessages(prev, recovered));
              }
            })
            .catch(() => undefined);
        }
        requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
      })
      .catch((err) => {
        loadedConvRef.current = null;
        setError(err instanceof Error ? err.message : "Could not load conversation.");
      })
      .finally(() => setLoadingHistory(false));
  }, [open, convId, accessToken, messages.length]);

  const handleLoadEarlier = useCallback(async () => {
    if (!convId || !oldestId || loadingHistory || !hasMore) return;
    setLoadingHistory(true);
    setError(null);
    try {
      const res = await getConversation(
        convId,
        accessToken,
        { limit: PAGE_SIZE, beforeId: oldestId },
        DEFAULT_API_BASE_URL,
      );
      setMessages((prev) => reconcileMobileMessages(prev, res.messages));
      setHasMore(Boolean(res.has_more));
      setOldestId(res.oldest_message_id ?? res.messages[0]?.id ?? oldestId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load earlier messages.");
    } finally {
      setLoadingHistory(false);
    }
  }, [convId, oldestId, loadingHistory, hasMore, accessToken]);

  const handleNewChat = useCallback(() => {
    queueRef.current = [];
    setConvId(null);
    loadedConvRef.current = null;
    setMessages([]);
    setHasMore(false);
    setOldestId(null);
    setError(null);
    if (db && userId) {
      void setMeta(db, copilotMetaKey(userId, "conv"), "");
    }
  }, [db, userId]);

  const processTurn = useCallback(
    async (turn: QueuedMobileTurn) => {
      const { content, clientMessageId, requestId } = turn;
      if (cancelledReqsRef.current.has(requestId)) return;
      activeReqIdRef.current = requestId;
      activeExecIdRef.current = null;
      let userAcked = false;

      try {
        let activeId = convIdRef.current;
        if (!activeId) {
          const created = await createConversation(
            `${moduleLabel} chat`,
            accessToken,
            DEFAULT_API_BASE_URL,
          );
          activeId = created.id;
          convIdRef.current = activeId;
          setConvId(activeId);
          loadedConvRef.current = activeId;
          if (db && userId) {
            void setMeta(db, copilotMetaKey(userId, "conv"), activeId);
          }
        }

        // Phase A: fast acceptance & durable persistence
        const accepted = await acceptAgentMessage(
          activeId,
          content,
          { clientMessageId, requestId, pageContext: { active_module: activeTab, platform: "android" } },
          accessToken,
          DEFAULT_API_BASE_URL,
        );
        userAcked = true;
        activeExecIdRef.current = accepted.execution_id;
        setMessages((prev) =>
          reconcileMobileMessages(prev, [accepted.user_message, accepted.assistant_message]),
        );

        if (cancelledReqsRef.current.has(requestId)) return;

        // Phase B: execute turn (idempotent on same clientMessageId + requestId)
        const result = await sendAgentMessage(
          activeId,
          content,
          { active_module: activeTab, platform: "android" },
          accessToken,
          DEFAULT_API_BASE_URL,
          { clientMessageId, requestId },
        );
        if (cancelledReqsRef.current.has(requestId)) return;
        setMessages((prev) =>
          reconcileMobileMessages(prev, [result.user_message, result.assistant_message]),
        );
        requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
      } catch (err) {
        if (cancelledReqsRef.current.has(requestId)) return;
        const msg = err instanceof Error ? err.message : "Unable to reach Ask AI Copilot.";
        setError(msg);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.requestId !== requestId) return m;
            if (m.role === "user") {
              return { ...m, status: userAcked ? "sent" : "failed", error: userAcked ? null : msg };
            }
            return { ...m, status: "failed", error: msg };
          }),
        );
      } finally {
        if (activeReqIdRef.current === requestId) {
          activeReqIdRef.current = null;
          activeExecIdRef.current = null;
        }
      }
    },
    [activeTab, moduleLabel, accessToken, db, userId],
  );

  const drainQueue = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    setSending(true);
    try {
      while (queueRef.current.length > 0) {
        const next = queueRef.current.shift()!;
        await processTurn(next);
      }
    } finally {
      processingRef.current = false;
      setSending(false);
    }
  }, [processTurn]);

  const handleSend = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const now = Date.now();
      const last = lastSendSigRef.current;
      if (last && last.text === clean && now - last.at < 200) return;
      lastSendSigRef.current = { text: clean, at: now };

      const clientMessageId = makeClientId("mob-cmsg");
      const requestId = makeClientId("mob-req");
      const baseOrder = orderCounterRef.current;
      orderCounterRef.current += 2;

      const pair = createOptimisticMobileTurn({
        content: clean,
        clientMessageId,
        requestId,
        baseOrder,
        nowIso: new Date().toISOString(),
      });

      setError(null);
      setPrompt("");
      if (db && userId) void setMeta(db, copilotMetaKey(userId, "draft"), "");
      setMessages((prev) => [...prev, pair.userMessage, pair.assistantMessage]);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));

      queueRef.current.push({ content: clean, clientMessageId, requestId });
      void drainQueue();
    },
    [drainQueue, db, userId],
  );

  const handleRetry = useCallback(
    (requestId: string) => {
      const userMsg = messages.find((m) => m.requestId === requestId && m.role === "user");
      if (!userMsg) return;
      cancelledReqsRef.current.delete(requestId);
      setError(null);
      setMessages((prev) =>
        prev.map((m) => {
          if (m.requestId !== requestId) return m;
          if (m.role === "user") return { ...m, status: "retrying", error: null };
          return { ...m, content: "", status: "queued", error: null };
        }),
      );
      queueRef.current.push({
        content: userMsg.content,
        clientMessageId: userMsg.clientMessageId ?? makeClientId("mob-cmsg"),
        requestId,
      });
      void drainQueue();
    },
    [messages, drainQueue],
  );

  const handleStop = useCallback(() => {
    const reqId = activeReqIdRef.current;
    const execId = activeExecIdRef.current;
    const activeConv = convIdRef.current;
    if (reqId) {
      cancelledReqsRef.current.add(reqId);
      setMessages((prev) =>
        prev.map((m) =>
          m.role === "assistant" && m.requestId === reqId ? { ...m, status: "cancelled" } : m,
        ),
      );
    }
    if (activeConv && execId) {
      void cancelGeneration(activeConv, execId, accessToken, DEFAULT_API_BASE_URL).catch(
        () => undefined,
      );
    }
  }, [accessToken]);

  const bottomOffset = (Platform.OS === "ios" ? 84 : 74) + extraBottomOffset;
  const androidTopInset = Platform.OS === "android" ? (RNStatusBar.currentHeight ?? 24) : 0;

  return (
    <>
      {!open && (
        <Pressable
          onPress={() => setOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Ask AI — Open Meridian Copilot"
          style={({ pressed }) => [
            styles.pill,
            layout.pillMode === "icon" ? styles.pillIconOnly : styles.pillLabeled,
            { bottom: bottomOffset, opacity: pressed ? 0.9 : 1 },
          ]}
        >
          <View style={styles.pillGlyph} />
          {layout.pillMode === "pill" && <Text style={styles.pillLabel}>Ask AI</Text>}
          {messages.length > 0 && (
            <View style={styles.pillBadge}>
              <Text style={styles.pillBadgeText}>
                {messages.length > 99 ? "99+" : messages.length}
              </Text>
            </View>
          )}
        </Pressable>
      )}

      <Modal
        visible={open}
        animationType="slide"
        transparent={layout.modalMode === "sheet"}
        onRequestClose={() => setOpen(false)}
      >
        <View
          style={
            layout.modalMode === "sheet" ? styles.sheetBackdrop : styles.fullscreenRoot
          }
        >
          <SafeAreaView
            style={[
              styles.modalContainer,
              layout.modalMode === "sheet"
                ? {
                    width: layout.sheetMaxWidth,
                    maxHeight: Math.round(height * 0.92),
                    borderRadius: radii.xl,
                    borderWidth: 1,
                    borderColor: c.borderStrong,
                    overflow: "hidden",
                  }
                : { flex: 1, paddingTop: androidTopInset },
            ]}
          >
            <KeyboardAvoidingView
              style={{ flex: 1 }}
              behavior={Platform.OS === "ios" ? "padding" : "height"}
              keyboardVerticalOffset={Platform.OS === "ios" ? 8 : 0}
            >
              <View style={styles.header}>
                <View style={styles.headerLeft}>
                  <View style={styles.headerGlyph} />
                  <Text style={styles.headerTitle} numberOfLines={1}>
                    Ask AI
                  </Text>
                  <View style={styles.contextBadge}>
                    <Text style={styles.contextBadgeText} numberOfLines={1}>
                      {moduleLabel}
                    </Text>
                  </View>
                </View>

                <View style={styles.headerActions}>
                  {messages.length > 0 && (
                    <Pressable
                      onPress={handleNewChat}
                      accessibilityRole="button"
                      accessibilityLabel="New conversation"
                      style={styles.headerBtn}
                    >
                      <Text style={styles.headerBtnLink}>New</Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() => setOpen(false)}
                    accessibilityRole="button"
                    accessibilityLabel="Close Ask AI"
                    style={styles.headerBtn}
                  >
                    <Text style={styles.headerCloseText}>Close</Text>
                  </Pressable>
                </View>
              </View>

              <ScrollView
                ref={scrollRef}
                style={styles.messagesScroll}
                contentContainerStyle={styles.messagesContent}
                keyboardShouldPersistTaps="handled"
              >
                {loadingHistory && messages.length === 0 ? (
                  <View style={styles.centerState}>
                    <ActivityIndicator color={c.accent} />
                    <Text style={styles.mutedText}>Loading conversation…</Text>
                  </View>
                ) : messages.length === 0 ? (
                  <View style={styles.emptyState}>
                    <Text style={styles.emptyText}>
                      Ask about your {moduleLabel} data, cash flow, or verified ledger entries.
                    </Text>
                    <View style={styles.suggestionList}>
                      {suggestions.map((s) => (
                        <Pressable
                          key={s}
                          style={styles.suggestionChip}
                          onPress={() => handleSend(s)}
                        >
                          <Text style={styles.suggestionText}>{s}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <Text style={styles.disclaimerText}>
                      Uses your configured BYOK provider. Figures come from verified ledger tools.
                    </Text>
                  </View>
                ) : (
                  <>
                    {hasMore && (
                      <Pressable
                        onPress={() => void handleLoadEarlier()}
                        disabled={loadingHistory}
                        style={styles.loadEarlierBtn}
                      >
                        {loadingHistory ? (
                          <ActivityIndicator size="small" color={c.accent} />
                        ) : (
                          <Text style={styles.loadEarlierText}>Load earlier messages</Text>
                        )}
                      </Pressable>
                    )}

                    {messages.map((m) => {
                      const isUser = m.role === "user";
                      return (
                        <View
                          key={m.localKey}
                          style={[
                            styles.bubbleRow,
                            isUser ? styles.bubbleRowUser : styles.bubbleRowAssistant,
                          ]}
                        >
                          <View
                            style={[
                              styles.bubble,
                              isUser ? styles.bubbleUser : styles.bubbleAssistant,
                            ]}
                          >
                            {isUser ? (
                              <Text
                                selectable
                                style={[styles.bubbleText, styles.bubbleTextUser]}
                              >
                                {m.content}
                              </Text>
                            ) : m.content ? (
                              <MarkdownMessage content={m.content} />
                            ) : m.status === "queued" || m.status === "thinking" ? (
                              <View style={styles.thinkingRow}>
                                <ActivityIndicator size="small" color={c.accent} />
                                <Text style={styles.mutedText}>
                                  {m.status === "queued" ? "Queued…" : "Thinking…"}
                                </Text>
                              </View>
                            ) : m.status === "cancelled" ? (
                              <Text style={styles.mutedText}>Generation stopped.</Text>
                            ) : m.status === "failed" ? (
                              <Text style={styles.errorText}>
                                {m.error ?? "Failed to generate response."}
                              </Text>
                            ) : null}
                          </View>
                          {isUser && m.status === "sending" && (
                            <Text style={styles.metaText}>Sending…</Text>
                          )}
                          {isUser && m.status === "retrying" && (
                            <Text style={styles.metaText}>Retrying…</Text>
                          )}
                          {m.status === "failed" && (
                            <Pressable onPress={() => handleRetry(m.requestId)}>
                              <Text style={styles.retryLink}>Retry</Text>
                            </Pressable>
                          )}
                          {!isUser && m.status === "cancelled" && m.content ? (
                            <Text style={styles.metaText}>Stopped</Text>
                          ) : null}
                        </View>
                      );
                    })}

                    {error && messages.every((m) => m.status !== "failed") && (
                      <View style={styles.errorBox}>
                        <Text style={styles.errorText}>{error}</Text>
                      </View>
                    )}
                  </>
                )}
              </ScrollView>

              <View style={styles.composerBar}>
                <View style={styles.composerRow}>
                  <TextInput
                    style={styles.composerInput}
                    value={prompt}
                    onChangeText={setPrompt}
                    placeholder={`Ask about ${moduleLabel.toLowerCase()}…`}
                    placeholderTextColor={c.textMuted}
                    multiline
                    accessibilityLabel="Message Ask AI Copilot"
                  />
                  {sending && (
                    <Pressable
                      onPress={handleStop}
                      accessibilityRole="button"
                      accessibilityLabel="Stop generation"
                      style={styles.stopBtn}
                    >
                      <Text style={styles.stopBtnText}>Stop</Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() => handleSend(prompt)}
                    disabled={!prompt.trim()}
                    accessibilityRole="button"
                    accessibilityLabel="Send message"
                    style={[styles.sendBtn, !prompt.trim() && { opacity: 0.45 }]}
                  >
                    <Text style={styles.sendBtnText}>Send</Text>
                  </Pressable>
                </View>
              </View>
            </KeyboardAvoidingView>
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
});

function makeStyles(c: ThemeColors) {
  return StyleSheet.create({
    pill: {
      position: "absolute",
      right: 14,
      zIndex: 40,
      minHeight: 46,
      minWidth: 46,
      borderRadius: radii.pill,
      backgroundColor: c.navy,
      borderWidth: 1,
      borderColor: "rgba(148, 163, 184, 0.25)",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      elevation: 6,
      shadowColor: "#0b1f3a",
      shadowOpacity: 0.28,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
    },
    pillIconOnly: { width: 48, height: 48, paddingHorizontal: 0 },
    pillLabeled: { paddingHorizontal: 16 },
    pillGlyph: { width: 10, height: 10, borderRadius: 5, backgroundColor: "#60a5fa" },
    pillLabel: { color: c.navyText, fontSize: 13, fontWeight: "600" },
    pillBadge: {
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: c.accent,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 5,
    },
    pillBadgeText: {
      color: c.accentFg,
      fontSize: 10,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    fullscreenRoot: { flex: 1, backgroundColor: c.surface },
    sheetBackdrop: {
      flex: 1,
      backgroundColor: "rgba(11, 31, 58, 0.48)",
      alignItems: "center",
      justifyContent: "center",
      padding: 16,
    },
    modalContainer: { backgroundColor: c.surface },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: spacing.lg,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
      backgroundColor: c.surface,
      minHeight: 54,
    },
    headerLeft: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
    headerGlyph: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
    headerTitle: { color: c.text, fontSize: 15, fontWeight: "600" },
    contextBadge: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingHorizontal: 8,
      paddingVertical: 3,
      flexShrink: 1,
    },
    contextBadgeText: { color: c.textSecondary, fontSize: 11, fontWeight: "500" },
    headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
    headerBtn: {
      minHeight: 40,
      paddingHorizontal: 10,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.md,
    },
    headerBtnLink: { color: c.accent, fontSize: 13, fontWeight: "600" },
    headerCloseText: { color: c.textSecondary, fontSize: 13, fontWeight: "600" },
    messagesScroll: { flex: 1, backgroundColor: c.bg },
    messagesContent: { padding: spacing.lg, gap: 10, flexGrow: 1 },
    centerState: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingVertical: 32,
    },
    emptyState: { flex: 1, justifyContent: "space-between", gap: 16 },
    emptyText: { color: c.textSecondary, fontSize: 14, lineHeight: 20 },
    suggestionList: { gap: 8 },
    suggestionChip: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 44,
      justifyContent: "center",
    },
    suggestionText: { color: c.text, fontSize: 13, fontWeight: "500" },
    disclaimerText: { color: c.textMuted, fontSize: 11, lineHeight: 16 },
    loadEarlierBtn: {
      alignSelf: "center",
      backgroundColor: c.surface,
      borderColor: c.borderStrong,
      borderWidth: 1,
      borderRadius: radii.pill,
      paddingHorizontal: 14,
      paddingVertical: 8,
      marginBottom: 4,
      minHeight: 36,
      justifyContent: "center",
    },
    loadEarlierText: { color: c.textSecondary, fontSize: 12, fontWeight: "500" },
    bubbleRow: { width: "100%", gap: 2 },
    bubbleRowUser: { alignItems: "flex-end" },
    bubbleRowAssistant: { alignItems: "flex-start" },
    bubble: {
      maxWidth: "88%",
      borderRadius: radii.lg,
      paddingHorizontal: 13,
      paddingVertical: 9,
      flexShrink: 1,
    },
    bubbleUser: { backgroundColor: c.accent },
    bubbleAssistant: { backgroundColor: c.surface, borderColor: c.border, borderWidth: 1 },
    bubbleText: { fontSize: 14, lineHeight: 20 },
    bubbleTextUser: { color: c.accentFg },
    bubbleTextAssistant: { color: c.text },
    thinkingRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    mutedText: { color: c.textMuted, fontSize: 13 },
    metaText: { color: c.textMuted, fontSize: 10, paddingHorizontal: 4 },
    retryLink: { color: c.accent, fontSize: 11, fontWeight: "600", paddingHorizontal: 4 },
    errorBox: { backgroundColor: c.negativeBg, borderRadius: radii.md, padding: 12 },
    errorText: { color: c.negativeText, fontSize: 13, lineHeight: 18 },
    composerBar: {
      borderTopWidth: 1,
      borderTopColor: c.border,
      backgroundColor: c.surface,
      paddingHorizontal: 12,
      paddingTop: 10,
      paddingBottom: Platform.OS === "ios" ? 12 : 10,
    },
    composerRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
    composerInput: {
      flex: 1,
      minHeight: 44,
      maxHeight: 112,
      backgroundColor: c.surfaceSubtle,
      borderColor: c.borderStrong,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: c.text,
      fontSize: 14,
      lineHeight: 20,
    },
    stopBtn: {
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: radii.md,
      backgroundColor: c.text,
      alignItems: "center",
      justifyContent: "center",
    },
    stopBtnText: { color: c.surface, fontSize: 13, fontWeight: "600" },
    sendBtn: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: radii.md,
      backgroundColor: c.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    sendBtnText: { color: c.accentFg, fontSize: 14, fontWeight: "600" },
  });
}
