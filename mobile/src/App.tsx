import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AppState,
  type AppStateStatus,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import type * as SQLite from "expo-sqlite";
import {
  getMeta,
  initializeLocalDatabase,
  listLocalAccounts,
  listLocalTransactions,
  pruneLocalTransactions,
  setMeta,
  wipeAllUserData,
  type LocalAccountRecord,
  type LocalTransactionRecord,
} from "./db/sqlite";
import {
  clearSecureSession,
  loadSecureSession,
  saveSecureSession,
} from "./lib/secure-store";
import {
  ApiError,
  DEFAULT_API_BASE_URL,
  executeAccountPurge,
  executeBulkAction,
  fetchBackendHealth,
  getPurgePreview,
  listTrash,
  loginMobile,
  purgeTrash,
  restoreTrash,
  type HealthResponse,
  type MobileTrashItem,
  type PurgePreviewResponse,
} from "./lib/api-client";
import {
  formatBulkSummary,
  handleSelectionBack,
  selectAllIds,
  toggleSelection,
} from "./lib/bulk-helpers";
import { GlobalAICopilot } from "./components/GlobalAICopilot";
import { subscribeMobileRealtimeSync, type MobileRealtimeStatus } from "./sync/realtime";
import {
  bulkMarkLocalTombstones,
  enqueueOfflineTransaction,
  runSyncCycle,
} from "./sync/sync-engine";
import { getThemeColors, radii, spacing, type ThemeColors } from "./theme/tokens";

type MobileTab = "home" | "ledger" | "add" | "accounts" | "more";
type TxFilter = "all" | "pending" | "synced";
type EntryType = "expense" | "income" | "transfer";

const BRAND_ICON = require("../assets/icon.png");

function formatCurrency(val: number, currency = "INR"): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(val);
  } catch {
    return `${val.toFixed(2)} ${currency}`;
  }
}

export default function App() {
  const scheme = useColorScheme();
  const c = getThemeColors(scheme);
  const styles = useMemo(() => makeStyles(c), [c]);

  const [tab, setTab] = useState<MobileTab>("home");
  const [db, setDb] = useState<SQLite.SQLiteDatabase | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [accounts, setAccounts] = useState<LocalAccountRecord[]>([]);
  const [transactions, setTransactions] = useState<LocalTransactionRecord[]>([]);
  const [biometricEnabled, setBiometricEnabled] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string>("");
  const [realtimeStatus, setRealtimeStatus] = useState<MobileRealtimeStatus>("disabled");
  const [appIsActive, setAppIsActive] = useState(AppState.currentState === "active");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [txFilter, setTxFilter] = useState<TxFilter>("all");
  const [txSearch, setTxSearch] = useState("");

  const [entryType, setEntryType] = useState<EntryType>("expense");
  const [expenseDesc, setExpenseDesc] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [selectedDestId, setSelectedDestId] = useState<string>("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Bulk selection & Trash state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmBulkVisible, setConfirmBulkVisible] = useState(false);
  const [trashItems, setTrashItems] = useState<MobileTrashItem[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);

  // Account Data Purge modal state
  const [purgeVisible, setPurgeVisible] = useState(false);
  const [purgePreview, setPurgePreview] = useState<PurgePreviewResponse | null>(null);
  const [purgePassword, setPurgePassword] = useState("");
  const [purgePhrase, setPurgePhrase] = useState("");
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  // Hardware Android back button exits selection mode before leaving the app
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const res = handleSelectionBack(selectionMode);
      if (res.handled) {
        setSelectionMode(false);
        setSelectedIds(new Set());
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [selectionMode]);

  const loadTrashFromServer = useCallback(async () => {
    if (!accessToken) return;
    setTrashLoading(true);
    try {
      const res = await listTrash(accessToken);
      setTrashItems(res.items);
    } catch {
      // Offline or unreachable — leave local list as-is
    } finally {
      setTrashLoading(false);
    }
  }, [accessToken]);

  async function handleConfirmBulk() {
    if (!db || selectedIds.size === 0) return;
    setConfirmBulkVisible(false);
    setBusy(true);
    setError(null);
    const ids = Array.from(selectedIds);
    try {
      if (tab === "ledger") {
        const res = await bulkMarkLocalTombstones(db, ids, "Bulk reversal from Android");
        setStatusMessage(
          `Queued ${res.queued} reversal(s) for sync${res.cancelled ? `, cancelled ${res.cancelled} local draft(s)` : ""}.`,
        );
        if (accessToken) {
          await runSyncCycle(db, { baseUrl: DEFAULT_API_BASE_URL, accessToken }).catch(() => undefined);
        }
      } else if (tab === "accounts" && accessToken) {
        const res = await executeBulkAction(
          { resource_type: "accounts", action: "archive", ids },
          accessToken,
        );
        setStatusMessage(
          formatBulkSummary({
            succeeded: res.succeeded_count,
            skipped: res.skipped_count,
            failed: res.failed_count,
          }),
        );
        await runSyncCycle(db, { baseUrl: DEFAULT_API_BASE_URL, accessToken }).catch(() => undefined);
      } else {
        setError("Connect online to archive accounts in bulk.");
      }
      setSelectionMode(false);
      setSelectedIds(new Set());
      await refreshLocal();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk operation failed.");
    } finally {
      setBusy(false);
    }
  }

  const refreshLocal = useCallback(async () => {
    const init = await initializeLocalDatabase();
    setDb(init.db);
    setPendingCount(init.pendingOutboxCount);
    setConflictCount(init.conflictCount);
    setAccounts(await listLocalAccounts(init.db));
    setTransactions(await listLocalTransactions(init.db));
    setBiometricEnabled((await getMeta(init.db, "biometric_lock")) === "true");
    const saved = await loadSecureSession();
    if (saved.accessToken) {
      setAccessToken(saved.accessToken);
    }
    if (saved.userId) {
      setCurrentUserId(saved.userId);
    }

    try {
      setHealth(await fetchBackendHealth());
    } catch {
      setHealth(null);
    }
  }, []);

  useEffect(() => {
    void refreshLocal();
  }, [refreshLocal]);

  // Pause realtime & polling when backgrounded; resume + bounded sync on foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      const active = nextState === "active";
      setAppIsActive(active);
      if (active && db && accessToken) {
        void runSyncCycle(db, { baseUrl: DEFAULT_API_BASE_URL, accessToken })
          .then(() => pruneLocalTransactions(db))
          .then(() => refreshLocal())
          .catch(() => undefined);
      }
    });
    return () => {
      sub.remove();
    };
  }, [db, accessToken, refreshLocal]);

  useEffect(() => {
    if (!db || !accessToken || !appIsActive) {
      setRealtimeStatus("disabled");
      return;
    }
    return subscribeMobileRealtimeSync({
      baseUrl: DEFAULT_API_BASE_URL,
      accessToken,
      onStatusChange: setRealtimeStatus,
      onSyncEvent: () => {
        void runSyncCycle(db, { baseUrl: DEFAULT_API_BASE_URL, accessToken })
          .then(() => pruneLocalTransactions(db))
          .then(() => refreshLocal())
          .catch(() => undefined);
      },
    });
  }, [db, accessToken, appIsActive, refreshLocal]);

  const handleSyncNow = useCallback(async () => {
    if (!db || !accessToken) {
      setError("Sign in first to synchronize with the server.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await runSyncCycle(db, {
        baseUrl: DEFAULT_API_BASE_URL,
        accessToken,
      });
      await pruneLocalTransactions(db);
      setStatusMessage(
        `Sync complete: ${result.acked} confirmed, ${result.conflicts} conflicts, ${result.pulledTransactions} updated.`,
      );
      await refreshLocal();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setBusy(false);
    }
  }, [db, accessToken, refreshLocal]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (accessToken && db) {
        await handleSyncNow();
      } else {
        await refreshLocal();
      }
    } finally {
      setRefreshing(false);
    }
  }, [accessToken, db, handleSyncNow, refreshLocal]);

  async function handleLogin() {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const tokens = await loginMobile(DEFAULT_API_BASE_URL, email.trim(), password);
      await saveSecureSession({
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        userId: tokens.user.id,
      });
      setAccessToken(tokens.access_token);
      setCurrentUserId(tokens.user.id);
      setPassword("");
      setStatusMessage(`Signed in as ${tokens.user.display_name}`);
      if (db) {
        void runSyncCycle(db, { baseUrl: DEFAULT_API_BASE_URL, accessToken: tokens.access_token })
          .then(() => pruneLocalTransactions(db))
          .then(() => refreshLocal())
          .catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOfflineEntry() {
    if (!db) return;
    const amountNum = Number(expenseAmount);
    if (!expenseDesc.trim() || !Number.isFinite(amountNum) || amountNum <= 0) {
      setError("Enter a valid description and positive amount.");
      return;
    }
    setError(null);
    const defaultSource =
      selectedSourceId ||
      accounts.find((a) => a.account_type === "asset")?.id ||
      accounts[0]?.id ||
      "local-asset";
    const defaultDest =
      selectedDestId ||
      (entryType === "expense"
        ? accounts.find((a) => a.account_type === "expense")?.id ?? "local-expense"
        : entryType === "income"
          ? accounts.find((a) => a.account_type === "income")?.id ?? "local-income"
          : accounts.find((a) => a.account_type === "asset" && a.id !== defaultSource)?.id ??
            defaultSource);

    await enqueueOfflineTransaction(db, {
      txType: entryType,
      amount: amountNum.toFixed(2),
      currency: "INR",
      sourceAccountId: defaultSource,
      destinationAccountId: defaultDest,
      description: expenseDesc.trim(),
    });
    setExpenseDesc("");
    setExpenseAmount("");
    setStatusMessage("Queued safely in local SQLite outbox.");
    await refreshLocal();
    setTab("ledger");
  }

  async function toggleBiometric(val: boolean) {
    setBiometricEnabled(val);
    if (db) {
      await setMeta(db, "biometric_lock", val ? "true" : "false");
    }
  }

  async function handleSignOut() {
    await clearSecureSession();
    setAccessToken(null);
    setCurrentUserId("");
    if (db) {
      await wipeAllUserData(db);
    }
    setStatusMessage("Signed out and cleared local cached data.");
    setTab("home");
    await refreshLocal();
  }

  const totalAssets = useMemo(
    () =>
      accounts
        .filter((a) => a.account_type === "asset")
        .reduce((acc, a) => acc + (Number(a.balance) || 0), 0),
    [accounts],
  );
  const totalLiabilities = useMemo(
    () =>
      accounts
        .filter((a) => a.account_type === "liability")
        .reduce((acc, a) => acc + (Number(a.balance) || 0), 0),
    [accounts],
  );
  const netWorth = totalAssets - totalLiabilities;

  const filteredTransactions = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (txFilter === "pending" && tx.sync_state === "synced") return false;
      if (txFilter === "synced" && tx.sync_state !== "synced") return false;
      if (q && !tx.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [transactions, txFilter, txSearch]);

  const syncLabel =
    realtimeStatus === "connected"
      ? "Synced live"
      : pendingCount > 0
        ? `${pendingCount} pending`
        : conflictCount > 0
          ? `${conflictCount} conflict`
          : health
            ? "Online"
            : "Offline";

  const renderFeedback = () => (
    <>
      {error && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
      {statusMessage && (
        <View style={styles.okBanner}>
          <Text style={styles.okText}>{statusMessage}</Text>
        </View>
      )}
    </>
  );

  // Branded Auth Screen when signed out and no local queued work
  if (!accessToken && accounts.length === 0 && transactions.length === 0) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
            <View style={styles.brandRow}>
              <Image source={BRAND_ICON} style={styles.authLogo} accessibilityLabel="Meridian logo" />
              <View>
                <Text style={styles.authBrandTitle}>Meridian</Text>
                <Text style={styles.mutedText}>Personal Finance Command Center</Text>
              </View>
            </View>

            <View style={styles.heroBanner}>
              <Text style={styles.heroEyebrow}>Institutional wealth ledger</Text>
              <Text style={styles.heroHeading}>Your accounts, cash flow, and goals in sync.</Text>
              <Text style={styles.heroSub}>
                Offline-ready SQLite persistence with balanced double-entry accounting.
              </Text>
            </View>

            {renderFeedback()}

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Sign in to Meridian</Text>
              <Text style={styles.label}>Email address</Text>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                placeholderTextColor={c.textMuted}
                autoCapitalize="none"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
              />
              <Text style={styles.label}>Password</Text>
              <TextInput
                style={styles.input}
                placeholder="Enter your password"
                placeholderTextColor={c.textMuted}
                secureTextEntry
                value={password}
                onChangeText={setPassword}
              />
              <Pressable
                style={[styles.primaryBtn, busy && { opacity: 0.6 }]}
                onPress={() => void handleLogin()}
                disabled={busy}
                accessibilityRole="button"
              >
                <Text style={styles.primaryBtnText}>{busy ? "Signing in…" : "Sign in"}</Text>
              </Pressable>
            </View>

            <Text style={styles.footerCaption}>
              API: {health ? `Connected (v${health.version})` : "Offline mode"}
            </Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />

      {/* Top App Bar */}
      <View style={styles.topBar}>
        <View style={styles.brandRowSmall}>
          <Image source={BRAND_ICON} style={styles.topLogo} accessibilityLabel="Meridian logo" />
          <View>
            <Text style={styles.topTitle}>Meridian</Text>
            <Text style={styles.topSubtitle}>
              {tab === "home"
                ? "Overview"
                : tab === "ledger"
                  ? "Transactions"
                  : tab === "add"
                    ? "Quick Entry"
                    : tab === "accounts"
                      ? "Accounts"
                      : "Settings & Sync"}
            </Text>
          </View>
        </View>
        <View style={styles.syncPill}>
          <View
            style={[
              styles.syncDot,
              {
                backgroundColor:
                  pendingCount > 0 || conflictCount > 0
                    ? c.warningText
                    : health
                      ? c.positiveText
                      : c.negativeText,
              },
            ]}
          />
          <Text style={styles.syncPillText}>{syncLabel}</Text>
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={c.accent} />
          }
        >
          {renderFeedback()}

          {/* HOME TAB */}
          {tab === "home" && (
            <>
              <View style={styles.navyHero}>
                <Text style={styles.navyEyebrow}>Net worth (INR)</Text>
                <Text style={styles.navyValue}>{formatCurrency(netWorth)}</Text>
                <View style={styles.navyDivider} />
                <View style={styles.navyMetricsRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.navyMetricLabel}>Total assets</Text>
                    <Text style={[styles.navyMetricValue, { color: "#6ee7b7" }]}>
                      {formatCurrency(totalAssets)}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.navyMetricLabel}>Total liabilities</Text>
                    <Text style={[styles.navyMetricValue, { color: "#fca5a5" }]}>
                      {formatCurrency(totalLiabilities)}
                    </Text>
                  </View>
                </View>
              </View>

              <View style={styles.statGrid}>
                <View style={styles.statTile}>
                  <Text style={styles.statLabel}>Cached accounts</Text>
                  <Text style={styles.statValue}>{accounts.length}</Text>
                </View>
                <View style={styles.statTile}>
                  <Text style={styles.statLabel}>Pending sync</Text>
                  <Text style={styles.statValue}>{pendingCount}</Text>
                </View>
              </View>

              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>Recent transactions</Text>
                  <Pressable onPress={() => setTab("ledger")}>
                    <Text style={styles.linkText}>View all</Text>
                  </Pressable>
                </View>
                {transactions.length === 0 ? (
                  <Text style={styles.mutedText}>No cached transactions yet. Pull to refresh or add one.</Text>
                ) : (
                  transactions.slice(0, 5).map((tx) => (
                    <View key={tx.local_id} style={styles.listRow}>
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {tx.description}
                        </Text>
                        <Text style={styles.rowSub}>
                          {tx.tx_type} · {tx.sync_state}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.rowAmount,
                          {
                            color:
                              tx.tx_type === "income"
                                ? c.positiveText
                                : tx.tx_type === "expense"
                                  ? c.negativeText
                                  : c.text,
                          },
                        ]}
                      >
                        {formatCurrency(Number(tx.amount) || 0, tx.currency)}
                      </Text>
                    </View>
                  ))
                )}
              </View>
            </>
          )}

          {/* LEDGER TAB */}
          {tab === "ledger" && (
            <>
              <TextInput
                style={styles.input}
                placeholder="Search cached transactions…"
                placeholderTextColor={c.textMuted}
                value={txSearch}
                onChangeText={setTxSearch}
              />
              <View style={styles.filterRow}>
                {(["all", "pending", "synced"] as TxFilter[]).map((f) => (
                  <Pressable
                    key={f}
                    style={[
                      styles.filterChip,
                      txFilter === f && { backgroundColor: c.accent, borderColor: c.accent },
                    ]}
                    onPress={() => setTxFilter(f)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        txFilter === f && { color: c.accentFg },
                      ]}
                    >
                      {f === "all" ? "All" : f === "pending" ? "Pending" : "Synced"}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>
                    Transactions ({filteredTransactions.length})
                  </Text>
                  <Pressable
                    onPress={() => {
                      if (selectionMode) {
                        setSelectionMode(false);
                        setSelectedIds(new Set());
                      } else {
                        setSelectionMode(true);
                      }
                    }}
                  >
                    <Text style={styles.linkText}>{selectionMode ? "Done" : "Select"}</Text>
                  </Pressable>
                </View>
                {selectionMode && filteredTransactions.length > 0 && (
                  <View style={[styles.filterRow, { marginTop: 8 }]}>
                    <Pressable
                      style={styles.filterChip}
                      onPress={() =>
                        setSelectedIds(selectAllIds(filteredTransactions.map((t) => t.local_id)))
                      }
                    >
                      <Text style={styles.filterChipText}>Select all</Text>
                    </Pressable>
                    <Pressable
                      style={styles.filterChip}
                      onPress={() => setSelectedIds(new Set())}
                    >
                      <Text style={styles.filterChipText}>Clear ({selectedIds.size})</Text>
                    </Pressable>
                  </View>
                )}
                {filteredTransactions.length === 0 ? (
                  <Text style={styles.mutedText}>No matching transactions.</Text>
                ) : (
                  filteredTransactions.map((tx) => {
                    const checked = selectedIds.has(tx.local_id);
                    return (
                      <Pressable
                        key={tx.local_id}
                        style={[
                          styles.listRow,
                          checked && { backgroundColor: c.accentSoft },
                        ]}
                        onLongPress={() => {
                          setSelectionMode(true);
                          setSelectedIds((prev) => toggleSelection(prev, tx.local_id));
                        }}
                        onPress={() => {
                          if (selectionMode) {
                            setSelectedIds((prev) => toggleSelection(prev, tx.local_id));
                          }
                        }}
                      >
                        <View style={{ flex: 1, paddingRight: 10 }}>
                          <Text style={styles.rowTitle} numberOfLines={1}>
                            {selectionMode ? `${checked ? "[x]" : "[ ]"} ` : ""}
                            {tx.description}
                          </Text>
                          <Text style={styles.rowSub}>
                            {tx.tx_type} · {tx.sync_state} · {tx.occurred_at.slice(0, 10)}
                          </Text>
                        </View>
                        <Text style={styles.rowAmount}>
                          {formatCurrency(Number(tx.amount) || 0, tx.currency)}
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </View>
            </>
          )}

          {/* ADD TAB */}
          {tab === "add" && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Quick offline-ready entry</Text>
              <Text style={styles.mutedText}>
                Saved immediately to SQLite and synchronized automatically when online.
              </Text>
              <View style={styles.filterRow}>
                {(["expense", "income", "transfer"] as EntryType[]).map((t) => (
                  <Pressable
                    key={t}
                    style={[
                      styles.filterChip,
                      { flex: 1, alignItems: "center" },
                      entryType === t && { backgroundColor: c.accent, borderColor: c.accent },
                    ]}
                    onPress={() => setEntryType(t)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        entryType === t && { color: c.accentFg },
                      ]}
                    >
                      {t.charAt(0).toUpperCase() + t.slice(1)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.label}>Description</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Grocery run or salary"
                placeholderTextColor={c.textMuted}
                value={expenseDesc}
                onChangeText={setExpenseDesc}
              />
              <Text style={styles.label}>Amount (INR)</Text>
              <TextInput
                style={[styles.input, { fontVariant: ["tabular-nums"] }]}
                placeholder="0.00"
                placeholderTextColor={c.textMuted}
                keyboardType="decimal-pad"
                value={expenseAmount}
                onChangeText={setExpenseAmount}
              />
              {accounts.length > 0 && (
                <>
                  <Text style={styles.label}>Source account</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
                  >
                    {accounts.map((acc) => {
                      const active = (selectedSourceId || accounts.find((a) => a.account_type === "asset")?.id || accounts[0]?.id) === acc.id;
                      return (
                        <Pressable
                          key={`src-${acc.id}`}
                          style={[
                            styles.filterChip,
                            active && { backgroundColor: c.accent, borderColor: c.accent },
                          ]}
                          onPress={() => setSelectedSourceId(acc.id)}
                        >
                          <Text style={[styles.filterChipText, active && { color: c.accentFg }]}>
                            {acc.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                  <Text style={styles.label}>Destination account</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
                  >
                    {accounts.map((acc) => {
                      const fallbackDest =
                        entryType === "expense"
                          ? accounts.find((a) => a.account_type === "expense")?.id
                          : entryType === "income"
                            ? accounts.find((a) => a.account_type === "income")?.id
                            : accounts.find((a) => a.account_type === "asset" && a.id !== selectedSourceId)?.id;
                      const active = (selectedDestId || fallbackDest) === acc.id;
                      return (
                        <Pressable
                          key={`dst-${acc.id}`}
                          style={[
                            styles.filterChip,
                            active && { backgroundColor: c.accent, borderColor: c.accent },
                          ]}
                          onPress={() => setSelectedDestId(acc.id)}
                        >
                          <Text style={[styles.filterChipText, active && { color: c.accentFg }]}>
                            {acc.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </>
              )}
              <Pressable
                style={styles.primaryBtn}
                onPress={() => void handleOfflineEntry()}
                accessibilityRole="button"
              >
                <Text style={styles.primaryBtnText}>Save entry to outbox</Text>
              </Pressable>
            </View>
          )}

          {/* ACCOUNTS TAB */}
          {tab === "accounts" && (
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>Synced accounts ({accounts.length})</Text>
                <Pressable
                  onPress={() => {
                    if (selectionMode) {
                      setSelectionMode(false);
                      setSelectedIds(new Set());
                    } else {
                      setSelectionMode(true);
                    }
                  }}
                >
                  <Text style={styles.linkText}>{selectionMode ? "Done" : "Select"}</Text>
                </Pressable>
              </View>
              {accounts.length === 0 ? (
                <Text style={styles.mutedText}>No synced accounts yet. Sync from the More tab.</Text>
              ) : (
                accounts.map((acc) => {
                  const checked = selectedIds.has(acc.id);
                  return (
                    <Pressable
                      key={acc.id}
                      style={[styles.listRow, checked && { backgroundColor: c.accentSoft }]}
                      onLongPress={() => {
                        setSelectionMode(true);
                        setSelectedIds((prev) => toggleSelection(prev, acc.id));
                      }}
                      onPress={() => {
                        if (selectionMode) {
                          setSelectedIds((prev) => toggleSelection(prev, acc.id));
                        }
                      }}
                    >
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.rowTitle}>
                          {selectionMode ? `${checked ? "[x]" : "[ ]"} ` : ""}
                          {acc.name}
                        </Text>
                        <Text style={styles.rowSub}>
                          {acc.account_type} · {acc.subtype}
                        </Text>
                      </View>
                      <Text style={styles.rowAmount}>
                        {formatCurrency(Number(acc.balance) || 0, acc.currency)}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          )}

          {/* MORE TAB */}
          {tab === "more" && (
            <>
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Synchronization</Text>
                <View style={styles.rowBetween}>
                  <Text style={styles.mutedText}>Backend status</Text>
                  <Text style={styles.rowTitle}>
                    {health ? `${health.status} (v${health.version})` : "Offline"}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={styles.mutedText}>Realtime updates</Text>
                  <Text style={styles.rowTitle}>{realtimeStatus}</Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={styles.mutedText}>Pending / conflicts</Text>
                  <Text style={styles.rowAmount}>
                    {pendingCount} / {conflictCount}
                  </Text>
                </View>
                <Pressable
                  style={[styles.primaryBtn, busy && { opacity: 0.6 }]}
                  onPress={() => void handleSyncNow()}
                  disabled={busy}
                >
                  <Text style={styles.primaryBtnText}>{busy ? "Syncing…" : "Sync now"}</Text>
                </Pressable>
              </View>

              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.sectionTitle}>Trash ({trashItems.length})</Text>
                  <Pressable onPress={() => void loadTrashFromServer()}>
                    <Text style={styles.linkText}>{trashLoading ? "Loading…" : "Refresh"}</Text>
                  </Pressable>
                </View>
                {trashItems.length === 0 ? (
                  <Text style={styles.mutedText}>
                    Recently deleted items appear here for 30 days.
                  </Text>
                ) : (
                  trashItems.map((item) => (
                    <View key={item.id} style={styles.listRow}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {item.display_title}
                        </Text>
                        <Text style={styles.rowSub}>{item.resource_type.replace("_", " ")}</Text>
                      </View>
                      <View style={{ flexDirection: "row", gap: 10 }}>
                        <Pressable
                          onPress={() => {
                            if (!accessToken) return;
                            void restoreTrash([item.id], accessToken).then(() => {
                              setStatusMessage("Item restored.");
                              void loadTrashFromServer();
                            });
                          }}
                        >
                          <Text style={styles.linkText}>Restore</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            if (!accessToken) return;
                            void purgeTrash([item.id], accessToken).then(() => {
                              setStatusMessage("Permanently removed.");
                              void loadTrashFromServer();
                            });
                          }}
                        >
                          <Text style={[styles.linkText, { color: c.negativeText }]}>Purge</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))
                )}
              </View>

              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Security</Text>
                <View style={styles.rowBetween}>
                  <Text style={styles.mutedText}>Require biometric lock (native build)</Text>
                  <Switch
                    value={biometricEnabled}
                    onValueChange={(v) => void toggleBiometric(v)}
                    trackColor={{ false: c.borderStrong, true: c.accent }}
                  />
                </View>
                {accessToken && (
                  <Pressable
                    style={styles.secondaryBtn}
                    onPress={() => void handleSignOut()}
                  >
                    <Text style={styles.secondaryBtnText}>Sign out &amp; wipe local cache</Text>
                  </Pressable>
                )}
              </View>

              {accessToken && (
                <View style={[styles.card, { borderColor: c.negativeText }]}>
                  <Text style={[styles.sectionTitle, { color: c.negativeText }]}>
                    Data &amp; Privacy — Delete All Account Data
                  </Text>
                  <Text style={styles.mutedText}>
                    Permanently erase all financial records, documents, AI history, BYOK keys, and
                    local device data. Requires password reauthentication and typing{" "}
                    DELETE MY ACCOUNT DATA.
                  </Text>
                  <Pressable
                    style={[styles.primaryBtn, { backgroundColor: c.negativeText }]}
                    onPress={() => {
                      setPurgeError(null);
                      setPurgePassword("");
                      setPurgePhrase("");
                      setPurgeVisible(true);
                      void getPurgePreview(accessToken, DEFAULT_API_BASE_URL)
                        .then(setPurgePreview)
                        .catch((err) =>
                          setPurgeError(
                            err instanceof Error ? err.message : "Could not load summary.",
                          ),
                        );
                    }}
                  >
                    <Text style={styles.primaryBtnText}>Delete All Account Data</Text>
                  </Pressable>
                </View>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Contextual Bulk Action Bar (when selection mode has items) */}
      {selectionMode && selectedIds.size > 0 && (tab === "ledger" || tab === "accounts") && (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingVertical: 10,
            backgroundColor: "#0b1f3a",
          }}
        >
          <Text style={{ color: "#ffffff", fontWeight: "600", fontSize: 13 }}>
            {selectedIds.size} selected
          </Text>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <Pressable onPress={() => setConfirmBulkVisible(true)}>
              <Text style={{ color: "#fca5a5", fontWeight: "600", fontSize: 13 }}>
                {tab === "ledger" ? "Reverse" : "Archive"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setSelectionMode(false);
                setSelectedIds(new Set());
              }}
            >
              <Text style={{ color: "#cbd5e1", fontSize: 13 }}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Account Purge Confirmation Modal */}
      <Modal
        visible={purgeVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !purgeBusy && setPurgeVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "rgba(11,31,58,0.62)",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <View style={styles.card}>
            <Text style={[styles.sectionTitle, { color: c.negativeText }]}>
              Delete All Account Data
            </Text>
            <Text style={styles.mutedText}>
              {purgePreview
                ? `Total records to remove: ${purgePreview.total_records} (${purgePreview.storage_object_count} storage object(s)). This cannot be undone.`
                : "Loading account data summary…"}
            </Text>
            {purgeError ? <Text style={styles.errorText}>{purgeError}</Text> : null}
            <Text style={styles.label}>Current password</Text>
            <TextInput
              style={styles.input}
              secureTextEntry
              value={purgePassword}
              onChangeText={setPurgePassword}
              placeholder="Enter current password"
              placeholderTextColor={c.textMuted}
            />
            <Text style={styles.label}>Type DELETE MY ACCOUNT DATA</Text>
            <TextInput
              style={styles.input}
              autoCapitalize="characters"
              value={purgePhrase}
              onChangeText={setPurgePhrase}
              placeholder="DELETE MY ACCOUNT DATA"
              placeholderTextColor={c.textMuted}
            />
            <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
              <Pressable
                style={[styles.secondaryBtn, { flex: 1 }]}
                disabled={purgeBusy}
                onPress={() => setPurgeVisible(false)}
              >
                <Text style={[styles.secondaryBtnText, { color: c.text }]}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.primaryBtn,
                  {
                    flex: 1,
                    backgroundColor: c.negativeText,
                    opacity:
                      purgeBusy ||
                      !purgePassword ||
                      purgePhrase.trim() !== "DELETE MY ACCOUNT DATA"
                        ? 0.45
                        : 1,
                  },
                ]}
                disabled={
                  purgeBusy ||
                  !purgePassword ||
                  purgePhrase.trim() !== "DELETE MY ACCOUNT DATA"
                }
                onPress={() => {
                  if (!accessToken) return;
                  setPurgeBusy(true);
                  setPurgeError(null);
                  void executeAccountPurge(
                    {
                      password: purgePassword,
                      confirmation_phrase: purgePhrase.trim(),
                      idempotency_key: `mob-purge-${Date.now()}`,
                    },
                    accessToken,
                    DEFAULT_API_BASE_URL,
                  )
                    .then(async () => {
                      await clearSecureSession();
                      if (db) await wipeAllUserData(db);
                      setAccessToken(null);
                      setCurrentUserId("");
                      setPurgeVisible(false);
                      setStatusMessage("Account data permanently deleted.");
                    })
                    .catch((err) =>
                      setPurgeError(err instanceof Error ? err.message : "Purge failed."),
                    )
                    .finally(() => setPurgeBusy(false));
                }}
              >
                <Text style={styles.primaryBtnText}>
                  {purgeBusy ? "Purging…" : "Delete all"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Confirmation Modal */}
      <Modal
        visible={confirmBulkVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmBulkVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "rgba(11,31,58,0.55)",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {tab === "ledger"
                ? `Reverse ${selectedIds.size} transaction(s)?`
                : `Archive ${selectedIds.size} account(s)?`}
            </Text>
            <Text style={styles.mutedText}>
              {tab === "ledger"
                ? "Posted ledger entries are never hard-deleted. Synced items queue balanced reversals; local-only drafts are cancelled safely."
                : "Archived accounts keep full ledger history and can be restored anytime."}
            </Text>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
              <Pressable
                style={[styles.secondaryBtn, { flex: 1 }]}
                onPress={() => setConfirmBulkVisible(false)}
              >
                <Text style={styles.secondaryBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryBtn, { flex: 1, backgroundColor: c.negativeText }]}
                onPress={() => void handleConfirmBulk()}
              >
                <Text style={styles.primaryBtnText}>Confirm</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Global Floating Ask AI Pill & Responsive Chat Window */}
      {accessToken && (
        <GlobalAICopilot
          activeTab={tab}
          userId={currentUserId}
          accessToken={accessToken}
          db={db}
          extraBottomOffset={
            selectionMode && selectedIds.size > 0 && (tab === "ledger" || tab === "accounts")
              ? 46
              : 0
          }
        />
      )}

      {/* Bottom Tab Navigation (>=44dp touch targets) */}
      <View style={styles.tabBar}>
        {(
          [
            { id: "home", label: "Home" },
            { id: "ledger", label: "Ledger" },
            { id: "add", label: "+ Add" },
            { id: "accounts", label: "Accounts" },
            { id: "more", label: "More" },
          ] as Array<{ id: MobileTab; label: string }>
        ).map((item) => {
          const active = tab === item.id;
          return (
            <Pressable
              key={item.id}
              style={styles.tabItem}
              onPress={() => setTab(item.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              {active && <View style={styles.tabIndicator} />}
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

function makeStyles(c: ThemeColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    authContent: { padding: spacing.xl, gap: 16, paddingBottom: 40 },
    content: { padding: spacing.lg, gap: 14, paddingBottom: 28 },
    brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 8 },
    brandRowSmall: { flexDirection: "row", alignItems: "center", gap: 10 },
    authLogo: { width: 44, height: 44, borderRadius: 10 },
    topLogo: { width: 30, height: 30, borderRadius: 8 },
    authBrandTitle: { color: c.text, fontSize: 20, fontWeight: "700", letterSpacing: -0.4 },
    heroBanner: {
      backgroundColor: c.navy,
      borderRadius: radii.xl,
      padding: 20,
      gap: 6,
    },
    heroEyebrow: { color: "#60a5fa", fontSize: 12, fontWeight: "600" },
    heroHeading: { color: "#f8fafc", fontSize: 22, fontWeight: "600", lineHeight: 28, letterSpacing: -0.4 },
    heroSub: { color: "#cbd5e1", fontSize: 13, lineHeight: 19 },
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: spacing.lg,
      paddingVertical: 12,
      backgroundColor: c.surface,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    topTitle: { color: c.text, fontSize: 15, fontWeight: "600", letterSpacing: -0.2 },
    topSubtitle: { color: c.textMuted, fontSize: 11, fontWeight: "500" },
    syncPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: c.surfaceSubtle,
      borderRadius: radii.pill,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    syncDot: { width: 7, height: 7, borderRadius: 4 },
    syncPillText: { color: c.textSecondary, fontSize: 11, fontWeight: "600" },
    navyHero: {
      backgroundColor: c.navy,
      borderRadius: radii.xl,
      padding: 20,
    },
    navyEyebrow: { color: c.navyMuted, fontSize: 12, fontWeight: "500" },
    navyValue: {
      color: c.navyText,
      fontSize: 30,
      fontWeight: "600",
      letterSpacing: -0.6,
      fontVariant: ["tabular-nums"],
      marginTop: 4,
    },
    navyDivider: {
      height: 1,
      backgroundColor: "rgba(148, 163, 184, 0.22)",
      marginVertical: 14,
    },
    navyMetricsRow: { flexDirection: "row", gap: 16 },
    navyMetricLabel: { color: c.navyMuted, fontSize: 11, fontWeight: "500" },
    navyMetricValue: {
      fontSize: 15,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
      marginTop: 2,
    },
    statGrid: { flexDirection: "row", gap: 12 },
    statTile: {
      flex: 1,
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radii.lg,
      padding: 14,
    },
    statLabel: { color: c.textMuted, fontSize: 12, fontWeight: "500" },
    statValue: {
      color: c.text,
      fontSize: 20,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
      marginTop: 4,
    },
    card: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radii.lg,
      padding: 16,
      gap: 10,
    },
    sectionTitle: { color: c.text, fontSize: 15, fontWeight: "600", letterSpacing: -0.2 },
    label: { color: c.textSecondary, fontSize: 12, fontWeight: "500", marginTop: 2 },
    mutedText: { color: c.textMuted, fontSize: 13, lineHeight: 18 },
    linkText: { color: c.accent, fontSize: 12, fontWeight: "600" },
    listRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingVertical: 10,
      borderTopWidth: 1,
      borderTopColor: c.border,
    },
    rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    rowTitle: { color: c.text, fontSize: 14, fontWeight: "500" },
    rowSub: { color: c.textMuted, fontSize: 12, marginTop: 2 },
    rowAmount: { color: c.text, fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
    filterRow: { flexDirection: "row", gap: 8 },
    filterChip: {
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.surface,
      borderRadius: radii.md,
      paddingHorizontal: 14,
      paddingVertical: 9,
      minHeight: 40,
      justifyContent: "center",
    },
    filterChipText: { color: c.textSecondary, fontSize: 13, fontWeight: "500" },
    input: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.borderStrong,
      borderWidth: 1,
      borderRadius: radii.md,
      color: c.text,
      paddingHorizontal: 12,
      paddingVertical: 11,
      fontSize: 15,
      minHeight: 46,
    },
    primaryBtn: {
      backgroundColor: c.accent,
      borderRadius: radii.md,
      paddingVertical: 13,
      minHeight: 46,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 4,
    },
    primaryBtnText: { color: c.accentFg, fontSize: 14, fontWeight: "600" },
    secondaryBtn: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.borderStrong,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingVertical: 12,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    secondaryBtnText: { color: c.negativeText, fontSize: 14, fontWeight: "600" },
    errorBanner: {
      backgroundColor: c.negativeBg,
      borderRadius: radii.md,
      padding: 12,
    },
    errorText: { color: c.negativeText, fontSize: 13, fontWeight: "500" },
    okBanner: {
      backgroundColor: c.positiveBg,
      borderRadius: radii.md,
      padding: 12,
    },
    okText: { color: c.positiveText, fontSize: 13, fontWeight: "500" },
    footerCaption: { color: c.textMuted, fontSize: 12, textAlign: "center" },
    tabBar: {
      flexDirection: "row",
      backgroundColor: c.surface,
      borderTopWidth: 1,
      borderTopColor: c.border,
      paddingBottom: Platform.OS === "ios" ? 16 : 6,
      paddingTop: 4,
      minHeight: 60,
    },
    tabItem: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 48,
      position: "relative",
    },
    tabIndicator: {
      position: "absolute",
      top: -4,
      width: 28,
      height: 3,
      borderRadius: 2,
      backgroundColor: c.accent,
    },
    tabLabel: { color: c.textMuted, fontSize: 12, fontWeight: "500" },
    tabLabelActive: { color: c.accent, fontWeight: "600" },
  });
}
