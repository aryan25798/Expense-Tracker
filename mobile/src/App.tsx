import { useCallback, useEffect, useState } from "react";
import {
  AppState,
  type AppStateStatus,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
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
  fetchBackendHealth,
  loginMobile,
  type HealthResponse,
} from "./lib/api-client";
import { subscribeMobileRealtimeSync, type MobileRealtimeStatus } from "./sync/realtime";
import { enqueueOfflineTransaction, runSyncCycle } from "./sync/sync-engine";
import { colors, radii, spacing } from "./theme/tokens";

export default function App() {
  const [db, setDb] = useState<SQLite.SQLiteDatabase | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [accounts, setAccounts] = useState<LocalAccountRecord[]>([]);
  const [transactions, setTransactions] = useState<LocalTransactionRecord[]>([]);
  const [biometricEnabled, setBiometricEnabled] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<MobileRealtimeStatus>("disabled");
  const [appIsActive, setAppIsActive] = useState(AppState.currentState === "active");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [expenseDesc, setExpenseDesc] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  async function handleLogin() {
    setBusy(true);
    setError(null);
    try {
      const tokens = await loginMobile(DEFAULT_API_BASE_URL, email.trim(), password);
      await saveSecureSession({
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        userId: tokens.user.id,
      });
      setAccessToken(tokens.access_token);
      setPassword("");
      setStatusMessage(`Signed in as ${tokens.user.display_name}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    if (!db || !accessToken) {
      setError("Sign in first to sync local outbox with the backend.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await runSyncCycle(db, { baseUrl: DEFAULT_API_BASE_URL, accessToken });
      setStatusMessage(
        `Synced: ${res.acked} acked, ${res.conflicts} conflicts, ${res.pulledAccounts} accounts.`,
      );
      await refreshLocal();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sync failed; outbox preserved.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOfflineExpense() {
    if (!db || !expenseDesc.trim() || !expenseAmount.trim()) return;
    const asset = accounts.find((a) => a.account_type === "asset");
    const expense = accounts.find((a) => a.account_type === "expense");
    if (!asset || !expense) {
      setError("Sync once to cache your accounts before offline entry.");
      return;
    }
    await enqueueOfflineTransaction(db, {
      txType: "expense",
      amount: expenseAmount.trim(),
      currency: asset.currency,
      sourceAccountId: asset.id,
      destinationAccountId: expense.id,
      description: expenseDesc.trim(),
    });
    setExpenseDesc("");
    setExpenseAmount("");
    setStatusMessage("Saved offline to SQLite outbox.");
    await refreshLocal();
  }

  async function handleSignOut() {
    await clearSecureSession();
    setAccessToken(null);
    if (db) {
      await wipeAllUserData(db);
    }
    setStatusMessage("Signed out and local device cache cleared.");
    await refreshLocal();
  }

  async function toggleBiometric(next: boolean) {
    setBiometricEnabled(next);
    if (db) await setMeta(db, "biometric_lock", next ? "true" : "false");
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>PHASE 8 · OFFLINE-FIRST ANDROID</Text>
        <Text style={styles.title}>Personal Finance Command Center</Text>

        {error && <Text style={styles.errorText}>{error}</Text>}
        {statusMessage && <Text style={styles.okText}>{statusMessage}</Text>}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Sync Status</Text>
          <Text style={styles.valueText}>
            Outbox: {pendingCount} pending · {conflictCount} conflicts
          </Text>
          <Text style={styles.mutedText}>
            API: {health ? `${health.status.toUpperCase()} v${health.version}` : "Offline"} ·
            Realtime: {realtimeStatus}
          </Text>
          <View style={styles.rowBetween}>
            <Text style={styles.mutedText}>Biometric app lock</Text>
            <Switch value={biometricEnabled} onValueChange={(v) => void toggleBiometric(v)} />
          </View>
          <Pressable style={styles.button} onPress={() => void handleSync()} disabled={busy}>
            <Text style={styles.buttonText}>{busy ? "Working..." : "Sync Now"}</Text>
          </Pressable>
          {accessToken && (
            <Pressable
              style={[styles.button, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderStrong, borderWidth: 1 }]}
              onPress={() => void handleSignOut()}
            >
              <Text style={[styles.buttonText, { color: colors.text }]}>Sign Out & Wipe Local Cache</Text>
            </Pressable>
          )}
        </View>

        {!accessToken && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Sign In</Text>
            <TextInput
              style={styles.input}
              placeholder="Email"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
            />
            <TextInput
              style={styles.input}
              placeholder="Password"
              placeholderTextColor={colors.textMuted}
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />
            <Pressable style={styles.button} onPress={() => void handleLogin()} disabled={busy}>
              <Text style={styles.buttonText}>Sign In</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Quick Offline Expense</Text>
          <TextInput
            style={styles.input}
            placeholder="Description"
            placeholderTextColor={colors.textMuted}
            value={expenseDesc}
            onChangeText={setExpenseDesc}
          />
          <TextInput
            style={styles.input}
            placeholder="Amount"
            placeholderTextColor={colors.textMuted}
            keyboardType="decimal-pad"
            value={expenseAmount}
            onChangeText={setExpenseAmount}
          />
          <Pressable style={styles.button} onPress={() => void handleOfflineExpense()}>
            <Text style={styles.buttonText}>Queue Offline</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Cached Transactions ({transactions.length})</Text>
          {transactions.slice(0, 10).map((tx) => (
            <View key={tx.local_id} style={styles.rowBetween}>
              <Text style={styles.mutedText}>
                {tx.description} ({tx.sync_state})
              </Text>
              <Text style={styles.valueText}>
                {tx.amount} {tx.currency}
              </Text>
            </View>
          ))}
          {transactions.length === 0 && (
            <Text style={styles.mutedText}>No cached transactions yet.</Text>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.xl, gap: 14 },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: "500" },
  title: { color: colors.text, fontSize: 22, fontWeight: "600", letterSpacing: -0.4, marginBottom: 4 },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: 14,
    gap: spacing.sm,
  },
  cardTitle: { color: colors.textSecondary, fontSize: 13, fontWeight: "600" },
  valueText: { color: colors.text, fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  mutedText: { color: colors.textMuted, fontSize: 13 },
  errorText: { color: colors.negativeText, fontSize: 13 },
  okText: { color: colors.positiveText, fontSize: 13 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderColor: colors.borderStrong,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
  },
  button: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  buttonText: { color: colors.accentFg, fontSize: 14, fontWeight: "600" },
});
