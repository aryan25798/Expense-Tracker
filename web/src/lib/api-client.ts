import { clearTokens, getAccessToken, getRefreshToken, setTokens } from "./auth";
import { API_BASE_URL } from "./env";

export type GoalType =
  | "emergency_fund"
  | "retirement"
  | "travel"
  | "vehicle"
  | "home"
  | "education"
  | "custom";

export type GoalStatus = "active" | "achieved" | "paused";

export interface NetWorthSnapshotResponse {
  id: string;
  currency: string;
  snapshot_date: string;
  ledger_assets: string;
  investment_value: string;
  total_assets: string;
  total_liabilities: string;
  net_worth: string;
  created_at: string;
}

export interface GoalResponse {
  id: string;
  name: string;
  goal_type: GoalType;
  target_amount: string;
  saved_amount: string;
  current_amount: string;
  progress_source: "linked_account" | "manual";
  progress_pct: string;
  remaining_amount: string;
  months_remaining: number | null;
  monthly_required: string | null;
  currency: string;
  target_date: string | null;
  linked_account_id: string | null;
  linked_account_name: string | null;
  status: GoalStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface DashboardSectionsConfig {
  cash_flow: boolean;
  obligations: boolean;
  spending: boolean;
  investments: boolean;
  goals: boolean;
  accounts: boolean;
  recent: boolean;
}

export interface UserPreferences {
  density: "comfortable" | "compact";
  date_format: "DD MMM YYYY" | "DD/MM/YYYY" | "YYYY-MM-DD";
  number_locale: "en-IN" | "en-US" | "en-GB";
  dashboard_period_days: 30 | 90 | 365;
  dashboard_sections: DashboardSectionsConfig;
  default_source_account_id: string | null;
  default_expense_account_id: string | null;
  default_income_account_id: string | null;
  notify_bills: boolean;
  notify_budgets: boolean;
  notify_credit_cards: boolean;
  notify_insurance: boolean;
  push_enabled?: boolean;
  privacy_mask_previews?: boolean;
  quiet_hours_start?: string | null;
  quiet_hours_end?: string | null;
  reminder_days_ahead?: number;
}

export interface SearchResultItem {
  id: string;
  title: string;
  subtitle: string;
  amount: string | null;
  currency: string | null;
  target_tab: string;
}

export interface SearchResultGroup {
  type: string;
  label: string;
  items: SearchResultItem[];
}

export interface GlobalSearchResponse {
  query: string;
  groups: SearchResultGroup[];
}

export interface RealtimeConfigResponse {
  enabled: boolean;
  provider: "supabase";
  supabase_url: string | null;
  supabase_anon_key: string | null;
  channel: string | null;
  event: string;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    correlation_id?: string | null;
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId: string | null;

  constructor(status: number, code: string, message: string, correlationId: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
  }
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
}

export interface DependencyHealth {
  status: string;
  latency_ms?: number | null;
  error?: string;
}

export interface ReadinessResponse {
  status: "ready" | "degraded";
  service: string;
  version: string;
  dependencies: {
    postgres: DependencyHealth;
    redis: DependencyHealth;
    temporal: DependencyHealth;
  };
  resources?: {
    rss_mb: number | null;
    gc_counts: { gen0: number; gen1: number; gen2: number };
    concurrency: {
      agent_slots_available: number;
      agent_slots_max: number;
      doc_slots_available: number;
      doc_slots_max: number;
    };
    budgets: {
      max_document_bytes: number;
      max_tool_output_chars: number;
      max_history_msg_chars: number;
    };
    db_pool: Record<string, number | string>;
  };
}

export interface ModuleInfo {
  name: string;
  phase: number;
  status: string;
}

export interface MetaResponse {
  name: string;
  version: string;
  environment: string;
  phase: number;
  phase_label: string;
  default_currency: string;
  default_timezone: string;
  temporal_enabled: boolean;
  modules: ModuleInfo[];
}

export interface UserResponse {
  id: string;
  email: string;
  display_name: string;
  base_currency: string;
  timezone: string;
  is_active: boolean;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: UserResponse;
}

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";

export interface AccountResponse {
  id: string;
  name: string;
  account_type: AccountType;
  subtype: string;
  currency: string;
  institution: string | null;
  is_active: boolean;
  balance: string;
  created_at: string;
  updated_at: string;
}

export interface CurrencySummary {
  currency: string;
  total_assets: string;
  total_liabilities: string;
  net_worth: string;
}

export interface AccountsSummaryResponse {
  accounts: AccountResponse[];
  summaries: CurrencySummary[];
}

export interface PostingResponse {
  id: string;
  account_id: string;
  account_name: string;
  direction: "debit" | "credit";
  amount: string;
  currency: string;
}

export type TransactionType =
  | "expense"
  | "income"
  | "transfer"
  | "credit_card_purchase"
  | "credit_card_payment"
  | "refund"
  | "reversal"
  | "cash_deposit"
  | "cash_withdrawal"
  | "interest"
  | "fee";

export interface TransactionResponse {
  id: string;
  tx_type: TransactionType;
  amount: string;
  currency: string;
  description: string;
  merchant: string | null;
  occurred_at: string;
  status: "posted" | "reversed";
  reversed_by_transaction_id: string | null;
  journal_entry_id: string | null;
  postings: PostingResponse[];
  created_at: string;
}

export interface TransactionListResponse {
  items: TransactionResponse[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface TrialBalanceAccountRow {
  account_id: string;
  account_name: string;
  account_type: string;
  currency: string;
  total_debits: string;
  total_credits: string;
  balance: string;
}

export interface TrialBalanceResponse {
  currency: string;
  total_debits: string;
  total_credits: string;
  is_balanced: boolean;
  accounts: TrialBalanceAccountRow[];
}

export interface CreditCardResponse {
  id: string;
  account_id: string;
  issuer: string;
  card_name: string;
  last4: string;
  credit_limit: string;
  current_outstanding: string;
  available_credit: string;
  utilization_pct: string;
  currency: string;
  billing_day: number;
  due_day: number;
  annual_fee: string;
  reward_program: string | null;
  is_active: boolean;
  created_at: string;
}

export interface CreditCardsSummaryResponse {
  cards: CreditCardResponse[];
  total_limit: string;
  total_outstanding: string;
  overall_utilization_pct: string;
}

export interface StatementResponse {
  id: string;
  card_id: string;
  period_start: string;
  period_end: string;
  due_date: string;
  statement_balance: string;
  minimum_due: string;
  paid_amount: string;
  remaining_due: string;
  status: string;
  created_at: string;
}

export type BillingCycle = "weekly" | "monthly" | "quarterly" | "annual";
export type SubscriptionStatus = "active" | "paused" | "cancelled";

export interface SubscriptionResponse {
  id: string;
  provider: string;
  plan_name: string | null;
  amount: string;
  last_amount: string | null;
  price_changed: boolean;
  currency: string;
  billing_cycle: BillingCycle;
  monthly_equivalent: string;
  next_renewal_date: string;
  trial_ends_at: string | null;
  status: SubscriptionStatus;
  notes: string | null;
  created_at: string;
}

export interface SubscriptionsSummaryResponse {
  subscriptions: SubscriptionResponse[];
  active_count: number;
  monthly_total: string;
  annual_total: string;
}

export interface BudgetResponse {
  id: string;
  name: string;
  expense_account_id: string | null;
  amount_limit: string;
  spent_amount: string;
  remaining_amount: string;
  utilization_pct: string;
  is_over_budget: boolean;
  currency: string;
  period: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  created_at: string;
}

export interface BudgetsListResponse {
  budgets: BudgetResponse[];
}

export interface BillResponse {
  id: string;
  title: string;
  category: string;
  amount: string;
  currency: string;
  due_date: string;
  recurrence: string;
  status: string;
  paid_transaction_id: string | null;
  notes: string | null;
  created_at: string;
}

export interface BillsListResponse {
  bills: BillResponse[];
  upcoming_total: string;
  overdue_count: number;
}

export interface HoldingResponse {
  id: string;
  account_id: string | null;
  name: string;
  symbol: string | null;
  asset_class: string;
  quantity: string;
  average_cost: string;
  cost_basis: string;
  current_price: string;
  current_value: string;
  unrealized_gain: string;
  unrealized_gain_pct: string;
  realized_gain: string;
  dividends_interest: string;
  valuation_source: string;
  currency: string;
  last_valued_at: string;
}

export interface AllocationSlice {
  asset_class: string;
  value: string;
  percentage: string;
}

export interface PortfolioSummaryResponse {
  holdings: HoldingResponse[];
  total_cost_basis: string;
  total_current_value: string;
  total_unrealized_gain: string;
  total_realized_gain: string;
  total_dividends_interest: string;
  allocation: AllocationSlice[];
}

export interface LoanResponse {
  id: string;
  account_id: string;
  lender: string;
  loan_name: string;
  loan_type: string;
  principal_amount: string;
  outstanding_principal: string;
  annual_interest_rate: string;
  tenure_months: number;
  emi_amount: string;
  currency: string;
  start_date: string;
  maturity_date: string;
  status: string;
}

export interface LoansSummaryResponse {
  loans: LoanResponse[];
  total_outstanding: string;
  total_monthly_emi: string;
}

export interface NetWorthSummaryResponse {
  currency: string;
  snapshot_date: string;
  ledger_assets: string;
  investment_value: string;
  total_assets: string;
  total_liabilities: string;
  net_worth: string;
}

export interface TaxSummaryResponse {
  financial_year: string;
  rule_version: string;
  gross_income: string;
  deduction_80c_allowed: string;
  deduction_80d: string;
  deduction_nps_allowed: string;
  new_regime_tax: string;
  old_regime_tax: string;
  recommended_regime: string;
  tds_and_advance_paid: string;
  net_tax_payable: string;
}

export interface PolicyResponse {
  id: string;
  insurer: string;
  policy_name: string;
  policy_number_masked: string;
  policy_type: string;
  sum_assured: string;
  premium_amount: string;
  annualized_premium: string;
  currency: string;
  premium_frequency: string;
  renewal_date: string;
  status: string;
}

export interface PoliciesSummaryResponse {
  policies: PolicyResponse[];
  active_count: number;
  total_sum_assured: string;
  total_annual_premium: string;
  renewals_due_60d: number;
}

export type AIProvider = "openai" | "gemini";

export interface ModelSpecResponse {
  id: string;
  display_name: string;
  supports_tools: boolean;
  supports_structured_output: boolean;
  input_cost_per_1m_usd: string;
  output_cost_per_1m_usd: string;
}

export interface ProviderCatalogResponse {
  providers: Array<{ provider: AIProvider; models: ModelSpecResponse[] }>;
}

export interface CredentialResponse {
  id: string;
  provider: AIProvider;
  key_hint: string;
  key_version: string;
  is_verified: boolean;
  last_verified_at: string | null;
  is_active: boolean;
  updated_at: string;
}

export interface PreferencesResponse {
  preferred_provider: AIProvider;
  preferred_model: string;
  fallback_provider: AIProvider | null;
  fallback_model: string | null;
  agent_model_overrides: Record<string, { provider: string; model: string }>;
}

export interface UsageSummaryResponse {
  total_requests: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  total_estimated_cost_usd: string;
  recent_logs: Array<{
    id: string;
    provider: string;
    model: string;
    agent_name: string | null;
    total_tokens: number;
    estimated_cost_usd: string;
    latency_ms: number;
    status: string;
    error_code: string | null;
    created_at: string;
  }>;
}

export interface AgentSpecResponse {
  name: string;
  display_name: string;
  responsibility: string;
  allowed_tools: string[];
}

export interface ConversationResponse {
  id: string;
  title: string;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface AgentMessageResponse {
  id: string;
  role: string;
  content: string;
  execution_id: string | null;
  sequence_number?: number;
  client_message_id?: string | null;
  request_id?: string | null;
  parent_message_id?: string | null;
  status?: string;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

export interface MessageAcceptResponse {
  user_message: AgentMessageResponse;
  assistant_message: AgentMessageResponse;
  execution_id: string;
  request_id: string;
  deduplicated: boolean;
}

export interface GenerationStatusResponse {
  execution_id: string;
  request_id: string | null;
  status: string;
  selected_agent: string;
  error_message: string | null;
  user_message: AgentMessageResponse | null;
  assistant_message: AgentMessageResponse | null;
}

export interface GenerationCancelResponse {
  execution_id: string;
  status: string;
  assistant_message: AgentMessageResponse | null;
}

export interface ConversationDetailResponse {
  conversation: ConversationResponse;
  messages: AgentMessageResponse[];
  has_more?: boolean;
  total_messages?: number;
  oldest_message_id?: string | null;
}

export interface ChatTurnResponse {
  execution_id: string;
  selected_agent: string;
  status: string;
  plan_summary: string | null;
  user_message: AgentMessageResponse;
  assistant_message: AgentMessageResponse;
  tool_calls: Array<{
    id: string;
    agent_name: string;
    tool_name: string;
    status: string;
    latency_ms: number;
  }>;
}

export interface MemoryResponse {
  id: string;
  category: string;
  key: string;
  content: string;
  updated_at: string;
}

export interface DocumentResponse {
  id: string;
  filename: string;
  file_format: string;
  size_bytes: number;
  document_category: string;
  malware_scan_status: string;
  status: string;
  extracted_row_count: number;
  imported_row_count: number;
  reconciliation_summary: Record<string, unknown>;
  created_at: string;
}

export interface ExtractedItemResponse {
  id: string;
  row_index: number;
  raw_evidence: string;
  tx_type: string;
  amount: string | null;
  currency: string;
  description: string;
  confidence: string;
  is_duplicate: boolean;
  review_status: string;
  validation_notes: string | null;
}

export interface DocumentDetailResponse {
  document: DocumentResponse;
  items: ExtractedItemResponse[];
}

export interface AutomationRuleResponse {
  id: string;
  name: string;
  workflow_type: string;
  automation_level: string;
  schedule_cron: string;
  status: string;
  last_run_at: string | null;
}

export interface AutomationRunResponse {
  id: string;
  rule_id: string;
  status: string;
  summary: string;
  started_at: string;
}

export interface AutomationApprovalResponse {
  id: string;
  run_id: string;
  action_type: string;
  description: string;
  status: string;
  created_at: string;
}

export interface ExternalMCPResponse {
  id: string;
  name: string;
  base_url: string;
  is_approved: boolean;
  is_active: boolean;
}

export interface DashboardAnalyticsResponse {
  currency: string;
  period_days: number;
  period_income: string;
  period_expense: string;
  net_cash_flow: string;
  savings_rate_pct: string;
  net_worth: string;
  total_assets: string;
  total_liabilities: string;
  investment_value: string;
  credit_card_outstanding: string;
  credit_card_utilization_pct: string;
  monthly_subscriptions: string;
  upcoming_bills_total: string;
  overdue_bills_count: number;
  total_loan_outstanding: string;
  total_monthly_emi: string;
  over_budget_count: number;
  expense_breakdown: Array<{ account_name: string; amount: string; percentage: string }>;
  monthly_trend: Array<{ month: string; income: string; expense: string; net_cash_flow: string }>;
}

export interface NotificationResponse {
  id: string;
  category: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
  deep_link?: string | null;
}

export interface NotificationsListResponse {
  notifications: NotificationResponse[];
  unread_count: number;
  next_cursor?: string | null;
  has_more?: boolean;
}

export interface PushDeviceResponse {
  id: string;
  platform: string;
  device_label: string;
  is_active: boolean;
  last_seen_at: string;
  created_at: string;
}

export interface AmortizationRow {
  installment_number: number;
  payment_date: string;
  opening_balance: string;
  emi_amount: string;
  principal_component: string;
  interest_component: string;
  closing_balance: string;
}

export interface LoanScheduleResponse {
  loan_id: string;
  total_interest: string;
  total_payable: string;
  schedule: AmortizationRow[];
}

export interface TaxRecordResponse {
  id: string;
  financial_year: string;
  record_type: string;
  section: string | null;
  title: string;
  amount: string;
  currency: string;
  notes: string | null;
  created_at: string;
}

export interface AuditLogResponse {
  id: string;
  correlation_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export type BulkResourceType =
  | "transactions"
  | "accounts"
  | "credit_cards"
  | "loans"
  | "subscriptions"
  | "bills"
  | "budgets"
  | "goals"
  | "investments"
  | "tax_records"
  | "insurance_policies"
  | "documents"
  | "notifications"
  | "ai_conversations"
  | "ai_memories"
  | "automation_rules"
  | "net_worth_snapshots";

export type BulkActionType =
  | "delete"
  | "archive"
  | "restore"
  | "permanent_delete"
  | "reverse"
  | "mark_read";

export interface BulkPreviewResponse {
  resource_type: BulkResourceType;
  action: BulkActionType;
  strategy: "reverse" | "archive" | "soft_delete" | "permanent_delete" | "mark_read" | "restore";
  total_matched: number;
  eligible_count: number;
  ineligible_count: number;
  is_reversible: boolean;
  requires_typed_confirmation: boolean;
  explanation: string;
  warnings: string[];
}

export interface BulkItemResult {
  id: string;
  status: "succeeded" | "skipped" | "failed";
  reason: string | null;
  label: string | null;
}

export interface BulkActionResponse {
  job_id: string;
  status: "queued" | "processing" | "completed" | "partial_failure" | "failed";
  resource_type: string;
  action: string;
  strategy: string;
  total_count: number;
  succeeded_count: number;
  skipped_count: number;
  failed_count: number;
  results: BulkItemResult[];
  message: string;
}

export interface TrashItemResponse {
  id: string;
  resource_type: string;
  resource_id: string;
  display_title: string;
  display_subtitle: string | null;
  deleted_at: string;
  expires_at: string;
}

export interface TrashListResponse {
  items: TrashItemResponse[];
  total_count: number;
  next_cursor: string | null;
  has_more: boolean;
}

export interface FxRatesResponse {
  base: string;
  date: string;
  rates: Record<string, number>;
  source: string;
  stale: boolean;
}

export interface ScenarioSimulateResponse {
  final_nominal_corpus: string;
  final_real_corpus: string;
  total_contributed: string;
  total_growth: string;
  fire_target_today: string | null;
  projected_fire_year: number | null;
  points: Array<{
    year: number;
    nominal_corpus: string;
    real_corpus: string;
    total_contributed: string;
    fire_target_nominal: string | null;
  }>;
}

export interface AnalyticsInsightsResponse {
  currency: string;
  current_liquid_balance: string;
  upcoming_bills_30d: string;
  recurring_subscriptions_30d: string;
  projected_30d_balance: string;
  probable_recurring: Array<{
    merchant: string;
    estimated_amount: string;
    occurrences: number;
    avg_interval_days: number;
  }>;
  spend_anomalies: Array<{
    category: string;
    current_30d: string;
    previous_30d: string;
    delta_pct: string;
  }>;
}

function generateId(prefix = "web"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

let refreshInFlight: Promise<boolean> | null = null;

function notifyAuthExpired(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("pfcc:auth-expired"));
  }
}

export async function tryRefreshTokens(): Promise<boolean> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) {
      clearTokens();
      notifyAuthExpired();
      return false;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (!res.ok) {
        clearTokens();
        notifyAuthExpired();
        return false;
      }
      const data = (await res.json()) as TokenResponse;
      setTokens(data.access_token, data.refresh_token);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    auth?: boolean;
    idempotencyKey?: string;
    timeoutMs?: number;
    allowStatuses?: number[];
    _retried?: boolean;
  } = {},
): Promise<{ data: T; status: number; correlationId: string | null }> {
  const {
    method = "GET",
    body,
    auth = false,
    idempotencyKey,
    timeoutMs = 10000,
    allowStatuses = [],
    _retried = false,
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const correlationId = generateId("web");

  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Correlation-ID": correlationId,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }
  if (auth) {
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: controller.signal,
    });

    if (response.status === 401 && auth && !_retried) {
      const refreshed = await tryRefreshTokens();
      if (refreshed) {
        return await apiFetch<T>(path, { ...options, _retried: true });
      }
    }

    const echoedCid = response.headers.get("X-Correlation-ID") ?? correlationId;

    if (!response.ok && !allowStatuses.includes(response.status)) {
      let code = "HTTP_ERROR";
      let message = `Request failed with status ${response.status}.`;
      try {
        const errBody = (await response.json()) as Partial<ApiErrorEnvelope>;
        if (errBody.error?.code) code = errBody.error.code;
        if (errBody.error?.message) message = errBody.error.message;
      } catch {
        // Keep generic HTTP error message if response is non-JSON.
      }
      if (code === "ACCOUNT_PURGED") {
        clearTokens();
        notifyAuthExpired();
      }
      throw new ApiError(response.status, code, message, echoedCid);
    }

    if (response.status === 204) {
      return { data: undefined as T, status: 204, correlationId: echoedCid };
    }

    const data = (await response.json()) as T;
    return { data, status: response.status, correlationId: echoedCid };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(504, "TIMEOUT", `Request to ${path} timed out after ${timeoutMs}ms.`, correlationId);
    }
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      `Unable to reach API at ${API_BASE_URL}. Confirm the backend service is running.`,
      correlationId,
    );
  } finally {
    clearTimeout(timer);
  }
}

export const apiClient = {
  getHealth: () => apiFetch<HealthResponse>("/health"),
  getReadiness: () => apiFetch<ReadinessResponse>("/ready", { allowStatuses: [503] }),
  getMeta: () => apiFetch<MetaResponse>("/api/v1/meta"),

  register: (payload: {
    email: string;
    password: string;
    display_name: string;
    base_currency?: string;
    timezone?: string;
  }) =>
    apiFetch<TokenResponse>("/api/v1/auth/register", { method: "POST", body: payload }),

  login: (payload: { email: string; password: string }) =>
    apiFetch<TokenResponse>("/api/v1/auth/login", { method: "POST", body: payload }),

  logout: (refreshToken: string) =>
    apiFetch<void>("/api/v1/auth/logout", {
      method: "POST",
      body: { refresh_token: refreshToken },
    }),

  me: () => apiFetch<UserResponse>("/api/v1/auth/me", { auth: true }),

  listAccounts: () => apiFetch<AccountsSummaryResponse>("/api/v1/accounts", { auth: true }),

  createAccount: (payload: {
    name: string;
    account_type: AccountType;
    subtype: string;
    currency: string;
    institution?: string | null;
    opening_balance?: string | null;
  }) => apiFetch<AccountResponse>("/api/v1/accounts", { method: "POST", body: payload, auth: true }),

  listTransactions: (
    params: {
      limit?: number;
      cursor?: string | null;
      search?: string;
      tx_type?: TransactionType;
      account_id?: string;
      status?: "posted" | "reversed";
    } = {},
  ) => {
    const qs = new URLSearchParams();
    qs.set("limit", String(params.limit ?? 20));
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    if (params.tx_type) qs.set("tx_type", params.tx_type);
    if (params.account_id) qs.set("account_id", params.account_id);
    if (params.status) qs.set("status", params.status);
    return apiFetch<TransactionListResponse>(`/api/v1/transactions?${qs.toString()}`, { auth: true });
  },

  createTransaction: (
    payload: {
      tx_type: TransactionType;
      amount: string;
      currency: string;
      source_account_id: string;
      destination_account_id?: string | null;
      splits?: Array<{ destination_account_id: string; amount: string }>;
      description: string;
      merchant?: string | null;
      occurred_at?: string;
    },
    idempotencyKey?: string,
  ) =>
    apiFetch<TransactionResponse>("/api/v1/transactions", {
      method: "POST",
      body: payload,
      auth: true,
      idempotencyKey: idempotencyKey ?? generateId("idem"),
    }),

  updateAccount: (
    accountId: string,
    payload: { name?: string; institution?: string | null; is_active?: boolean },
  ) =>
    apiFetch<AccountResponse>(`/api/v1/accounts/${accountId}`, {
      method: "PATCH",
      body: payload,
      auth: true,
    }),

  listTransactionReceipts: (transactionId: string) =>
    apiFetch<DocumentResponse[]>(`/api/v1/transactions/${transactionId}/receipts`, { auth: true }),

  attachTransactionReceipt: async (
    transactionId: string,
    file: File,
    _retried = false,
  ): Promise<DocumentResponse> => {
    const token = getAccessToken();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_BASE_URL}/api/v1/transactions/${transactionId}/receipt`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
    });
    if (res.status === 401 && !_retried) {
      const refreshed = await tryRefreshTokens();
      if (refreshed) {
        return apiClient.attachTransactionReceipt(transactionId, file, true);
      }
    }
    if (!res.ok) {
      let msg = `Receipt upload failed (${res.status}).`;
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        if (body.error?.message) msg = body.error.message;
      } catch {
        // fallback message
      }
      throw new ApiError(res.status, "UPLOAD_ERROR", msg);
    }
    return (await res.json()) as DocumentResponse;
  },

  getDocumentSignedUrl: (documentId: string) =>
    apiFetch<{ signed_url: string | null; available: boolean }>(
      `/api/v1/documents/${documentId}/signed-url`,
      { auth: true },
    ),

  updateCreditCard: (
    cardId: string,
    payload: { credit_limit?: string; billing_day?: number; due_day?: number; is_active?: boolean },
  ) =>
    apiFetch<CreditCardResponse>(`/api/v1/credit-cards/${cardId}`, {
      method: "PATCH",
      body: payload,
      auth: true,
    }),

  deleteSubscription: (id: string) =>
    apiFetch<void>(`/api/v1/subscriptions/${id}`, { method: "DELETE", auth: true }),

  deleteBudget: (id: string) =>
    apiFetch<void>(`/api/v1/budgets/${id}`, { method: "DELETE", auth: true }),

  deleteBill: (id: string) =>
    apiFetch<void>(`/api/v1/bills/${id}`, { method: "DELETE", auth: true }),

  deleteHolding: (id: string) =>
    apiFetch<void>(`/api/v1/investments/holdings/${id}`, { method: "DELETE", auth: true }),

  refreshHoldingPrice: (id: string) =>
    apiFetch<HoldingResponse>(`/api/v1/investments/holdings/${id}/refresh-price`, {
      method: "POST",
      auth: true,
    }),

  deleteTaxRecord: (id: string) =>
    apiFetch<void>(`/api/v1/tax/records/${id}`, { method: "DELETE", auth: true }),

  deletePolicy: (id: string) =>
    apiFetch<void>(`/api/v1/insurance/policies/${id}`, { method: "DELETE", auth: true }),

  getFxRates: (base?: string) => {
    const qs = base ? `?base=${encodeURIComponent(base)}` : "";
    return apiFetch<FxRatesResponse>(`/api/v1/market/fx${qs}`, { auth: true });
  },

  previewBulkAction: (payload: {
    resource_type: BulkResourceType;
    action: BulkActionType;
    ids?: string[];
    select_all_matching?: boolean;
    filters?: Record<string, unknown>;
  }) => apiFetch<BulkPreviewResponse>("/api/v1/bulk/preview", { method: "POST", body: payload, auth: true }),

  executeBulkAction: (
    payload: {
      resource_type: BulkResourceType;
      action: BulkActionType;
      ids?: string[];
      select_all_matching?: boolean;
      filters?: Record<string, unknown>;
      reason?: string | null;
      confirm_permanent?: boolean;
    },
    idempotencyKey?: string,
  ) =>
    apiFetch<BulkActionResponse>("/api/v1/bulk/execute", {
      method: "POST",
      body: payload,
      auth: true,
      idempotencyKey: idempotencyKey ?? generateId("bulk"),
    }),

  getBulkJob: (jobId: string) =>
    apiFetch<BulkActionResponse>(`/api/v1/bulk/jobs/${jobId}`, { auth: true }),

  listTrash: (params: {
    resource_type?: string;
    search?: string;
    cursor?: string | null;
    limit?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.resource_type) qs.set("resource_type", params.resource_type);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    if (params.cursor) qs.set("cursor", params.cursor);
    qs.set("limit", String(params.limit ?? 30));
    return apiFetch<TrashListResponse>(`/api/v1/trash?${qs.toString()}`, { auth: true });
  },

  restoreTrash: (trashIds: string[]) =>
    apiFetch<BulkActionResponse>("/api/v1/trash/restore", {
      method: "POST",
      body: { trash_ids: trashIds },
      auth: true,
    }),

  purgeTrash: (trashIds: string[], confirmPermanent: boolean) =>
    apiFetch<BulkActionResponse>("/api/v1/trash/purge", {
      method: "POST",
      body: { trash_ids: trashIds, confirm_permanent: confirmPermanent },
      auth: true,
    }),

  emptyTrash: (confirm: boolean) =>
    apiFetch<BulkActionResponse>(`/api/v1/trash/empty?confirm=${confirm ? "true" : "false"}`, {
      method: "DELETE",
      auth: true,
    }),

  simulateScenario: (payload: {
    current_net_worth: string;
    monthly_contribution: string;
    annual_return_pct: string;
    inflation_pct: string;
    years: number;
    monthly_expenses_today?: string | null;
  }) =>
    apiFetch<ScenarioSimulateResponse>("/api/v1/analytics/simulate", {
      method: "POST",
      body: payload,
      auth: true,
    }),

  reverseTransaction: (id: string, reason = "Manual reversal") =>
    apiFetch<TransactionResponse>(`/api/v1/transactions/${id}/reverse`, {
      method: "POST",
      body: { reason },
      auth: true,
    }),

  getTrialBalance: (currency?: string) => {
    const qs = currency ? `?currency=${encodeURIComponent(currency)}` : "";
    return apiFetch<TrialBalanceResponse>(`/api/v1/ledger/trial-balance${qs}`, { auth: true });
  },

  listCreditCards: () =>
    apiFetch<CreditCardsSummaryResponse>("/api/v1/credit-cards", { auth: true }),

  createCreditCard: (payload: {
    issuer: string;
    card_name: string;
    last4: string;
    credit_limit: string;
    currency: string;
    billing_day: number;
    due_day: number;
    annual_fee?: string;
  }) => apiFetch<CreditCardResponse>("/api/v1/credit-cards", { method: "POST", body: payload, auth: true }),

  listStatements: (cardId: string) =>
    apiFetch<StatementResponse[]>(`/api/v1/credit-cards/${cardId}/statements`, { auth: true }),

  createStatement: (
    cardId: string,
    payload: {
      period_start: string;
      period_end: string;
      due_date: string;
      statement_balance: string;
      minimum_due?: string;
    },
  ) =>
    apiFetch<StatementResponse>(`/api/v1/credit-cards/${cardId}/statements`, {
      method: "POST",
      body: payload,
      auth: true,
    }),

  payStatement: (cardId: string, statementId: string, payload: { source_account_id: string; amount: string }) =>
    apiFetch<StatementResponse>(`/api/v1/credit-cards/${cardId}/statements/${statementId}/pay`, {
      method: "POST",
      body: payload,
      auth: true,
    }),

  listSubscriptions: () =>
    apiFetch<SubscriptionsSummaryResponse>("/api/v1/subscriptions", { auth: true }),

  createSubscription: (payload: {
    provider: string;
    plan_name?: string | null;
    amount: string;
    currency: string;
    billing_cycle: BillingCycle;
    next_renewal_date: string;
  }) =>
    apiFetch<SubscriptionResponse>("/api/v1/subscriptions", {
      method: "POST",
      body: payload,
      auth: true,
    }),

  updateSubscription: (
    id: string,
    payload: { status?: SubscriptionStatus; amount?: string },
  ) =>
    apiFetch<SubscriptionResponse>(`/api/v1/subscriptions/${id}`, {
      method: "PATCH",
      body: payload,
      auth: true,
    }),

  listBudgets: () => apiFetch<BudgetsListResponse>("/api/v1/budgets", { auth: true }),

  createBudget: (payload: {
    name: string;
    expense_account_id?: string | null;
    amount_limit: string;
    currency: string;
    period: "weekly" | "monthly" | "annual" | "custom";
    start_date: string;
    end_date: string;
  }) => apiFetch<BudgetResponse>("/api/v1/budgets", { method: "POST", body: payload, auth: true }),

  listBills: () => apiFetch<BillsListResponse>("/api/v1/bills", { auth: true }),

  createBill: (payload: {
    title: string;
    category: string;
    amount: string;
    currency: string;
    due_date: string;
    recurrence: "one_time" | "monthly" | "quarterly" | "annual";
  }) => apiFetch<BillResponse>("/api/v1/bills", { method: "POST", body: payload, auth: true }),

  payBill: (billId: string, payload: { source_account_id: string; expense_account_id: string }) =>
    apiFetch<BillResponse>(`/api/v1/bills/${billId}/pay`, {
      method: "POST",
      body: payload,
      auth: true,
    }),

  listHoldings: () => apiFetch<PortfolioSummaryResponse>("/api/v1/investments/holdings", { auth: true }),

  createHolding: (payload: {
    name: string;
    symbol?: string | null;
    asset_class: string;
    quantity: string;
    average_cost: string;
    current_price: string;
    valuation_source: string;
    currency: string;
  }) =>
    apiFetch<HoldingResponse>("/api/v1/investments/holdings", {
      method: "POST",
      body: payload,
      auth: true,
    }),

  listLoans: () => apiFetch<LoansSummaryResponse>("/api/v1/loans", { auth: true }),

  createLoan: (payload: {
    lender: string;
    loan_name: string;
    loan_type: string;
    principal_amount: string;
    annual_interest_rate: string;
    tenure_months: number;
    currency: string;
    start_date: string;
  }) => apiFetch<LoanResponse>("/api/v1/loans", { method: "POST", body: payload, auth: true }),

  getCurrentNetWorth: (currency?: string) => {
    const qs = currency ? `?currency=${encodeURIComponent(currency)}` : "";
    return apiFetch<NetWorthSummaryResponse>(`/api/v1/net-worth/current${qs}`, { auth: true });
  },

  captureNetWorthSnapshot: (currency?: string) => {
    const qs = currency ? `?currency=${encodeURIComponent(currency)}` : "";
    return apiFetch<NetWorthSummaryResponse>(`/api/v1/net-worth/snapshots${qs}`, {
      method: "POST",
      auth: true,
    });
  },

  getTaxSummary: (fy = "FY2025-26") =>
    apiFetch<TaxSummaryResponse>(`/api/v1/tax/summary?financial_year=${encodeURIComponent(fy)}`, {
      auth: true,
    }),

  createTaxRecord: (payload: {
    financial_year: string;
    record_type: string;
    title: string;
    amount: string;
    currency: string;
  }) => apiFetch<unknown>("/api/v1/tax/records", { method: "POST", body: payload, auth: true }),

  listPolicies: () => apiFetch<PoliciesSummaryResponse>("/api/v1/insurance/policies", { auth: true }),

  createPolicy: (payload: {
    insurer: string;
    policy_name: string;
    policy_number_masked: string;
    policy_type: string;
    sum_assured: string;
    premium_amount: string;
    premium_frequency: string;
    start_date: string;
    renewal_date: string;
    currency: string;
  }) =>
    apiFetch<PolicyResponse>("/api/v1/insurance/policies", {
      method: "POST",
      body: payload,
      auth: true,
    }),

  getAIProviders: () => apiFetch<ProviderCatalogResponse>("/api/v1/ai/providers", { auth: true }),

  listAICredentials: () => apiFetch<CredentialResponse[]>("/api/v1/ai/credentials", { auth: true }),

  saveAICredential: (provider: AIProvider, apiKey: string) =>
    apiFetch<CredentialResponse>("/api/v1/ai/credentials", {
      method: "POST",
      body: { provider, api_key: apiKey },
      auth: true,
    }),

  verifyAICredential: (provider: AIProvider) =>
    apiFetch<{ provider: string; is_verified: boolean; last_verified_at: string | null }>(
      `/api/v1/ai/credentials/${provider}/verify`,
      { method: "POST", auth: true },
    ),

  revokeAICredential: (provider: AIProvider) =>
    apiFetch<void>(`/api/v1/ai/credentials/${provider}`, { method: "DELETE", auth: true }),

  getAIPreferences: () => apiFetch<PreferencesResponse>("/api/v1/ai/preferences", { auth: true }),

  updateAIPreferences: (payload: {
    preferred_provider: AIProvider;
    preferred_model: string;
    fallback_provider: AIProvider | null;
    fallback_model: string | null;
  }) =>
    apiFetch<PreferencesResponse>("/api/v1/ai/preferences", {
      method: "PUT",
      body: payload,
      auth: true,
    }),

  getAIUsage: () => apiFetch<UsageSummaryResponse>("/api/v1/ai/usage", { auth: true }),

  listAgents: () => apiFetch<AgentSpecResponse[]>("/api/v1/agents/catalog", { auth: true }),

  listConversations: () =>
    apiFetch<ConversationResponse[]>("/api/v1/agents/conversations", { auth: true }),

  createConversation: (title: string) =>
    apiFetch<ConversationResponse>("/api/v1/agents/conversations", {
      method: "POST",
      body: { title },
      auth: true,
    }),

  getConversation: (id: string, opts?: { limit?: number; beforeId?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.limit !== undefined) qs.set("limit", String(opts.limit));
    if (opts?.beforeId) qs.set("before_id", opts.beforeId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<ConversationDetailResponse>(`/api/v1/agents/conversations/${id}${suffix}`, {
      auth: true,
    });
  },

  acceptAgentMessage: (
    conversationId: string,
    content: string,
    opts?: {
      pageContext?: Record<string, unknown>;
      clientMessageId?: string;
      requestId?: string;
    },
  ) =>
    apiFetch<MessageAcceptResponse>(`/api/v1/agents/conversations/${conversationId}/messages/accept`, {
      method: "POST",
      body: {
        content,
        ...(opts?.pageContext ? { page_context: opts.pageContext } : {}),
        ...(opts?.clientMessageId ? { client_message_id: opts.clientMessageId } : {}),
        ...(opts?.requestId ? { request_id: opts.requestId } : {}),
      },
      auth: true,
    }),

  sendAgentMessage: (
    conversationId: string,
    content: string,
    pageContext?: Record<string, unknown>,
    opts?: {
      clientMessageId?: string;
      requestId?: string;
    },
  ) =>
    apiFetch<ChatTurnResponse>(`/api/v1/agents/conversations/${conversationId}/messages`, {
      method: "POST",
      body: {
        content,
        ...(pageContext ? { page_context: pageContext } : {}),
        ...(opts?.clientMessageId ? { client_message_id: opts.clientMessageId } : {}),
        ...(opts?.requestId ? { request_id: opts.requestId } : {}),
      },
      auth: true,
      timeoutMs: 60000,
    }),

  getGenerationStatus: (conversationId: string, executionId: string) =>
    apiFetch<GenerationStatusResponse>(
      `/api/v1/agents/conversations/${conversationId}/generations/${executionId}`,
      { auth: true },
    ),

  cancelGeneration: (conversationId: string, executionId: string) =>
    apiFetch<GenerationCancelResponse>(
      `/api/v1/agents/conversations/${conversationId}/generations/${executionId}/cancel`,
      { method: "POST", auth: true },
    ),

  listMemories: () => apiFetch<MemoryResponse[]>("/api/v1/agents/memories", { auth: true }),

  saveMemory: (payload: { category: string; key: string; content: string }) =>
    apiFetch<MemoryResponse>("/api/v1/agents/memories", {
      method: "POST",
      body: payload,
      auth: true,
    }),

  deleteMemory: (id: string) =>
    apiFetch<void>(`/api/v1/agents/memories/${id}`, { method: "DELETE", auth: true }),

  listDocuments: () => apiFetch<DocumentResponse[]>("/api/v1/documents", { auth: true }),

  getDocument: (id: string) =>
    apiFetch<DocumentDetailResponse>(`/api/v1/documents/${id}`, { auth: true }),

  uploadDocument: async (
    file: File,
    category = "bank_statement",
    _retried = false,
  ): Promise<DocumentDetailResponse> => {
    const form = new FormData();
    form.append("file", file);
    form.append("document_category", category);
    const token = getAccessToken();
    const res = await fetch(`${API_BASE_URL}/api/v1/documents/upload`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "X-Correlation-ID": generateId("web"),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: form,
    });
    if (res.status === 401 && !_retried) {
      const refreshed = await tryRefreshTokens();
      if (refreshed) {
        return apiClient.uploadDocument(file, category, true);
      }
    }
    if (!res.ok) {
      let message = `Upload failed (${res.status}).`;
      let code = "UPLOAD_ERROR";
      try {
        const body = (await res.json()) as Partial<ApiErrorEnvelope>;
        if (body.error?.message) message = body.error.message;
        if (body.error?.code) code = body.error.code;
      } catch {
        // Keep fallback message.
      }
      throw new ApiError(res.status, code, message);
    }
    return (await res.json()) as DocumentDetailResponse;
  },

  reviewDocumentItem: (
    documentId: string,
    itemId: string,
    payload: { review_status: "pending" | "approved" | "rejected"; amount?: string },
  ) =>
    apiFetch<ExtractedItemResponse>(`/api/v1/documents/${documentId}/items/${itemId}`, {
      method: "PATCH",
      body: payload,
      auth: true,
    }),

  importDocument: (
    documentId: string,
    payload: { asset_account_id: string; expense_account_id: string; income_account_id: string },
  ) =>
    apiFetch<{ imported_count: number; skipped_count: number; status: string }>(
      `/api/v1/documents/${documentId}/import`,
      { method: "POST", body: payload, auth: true },
    ),

  listAutomationRules: () =>
    apiFetch<AutomationRuleResponse[]>("/api/v1/automations/rules", { auth: true }),

  createAutomationRule: (payload: {
    name: string;
    workflow_type: string;
    automation_level: string;
    schedule_cron?: string;
  }) =>
    apiFetch<AutomationRuleResponse>("/api/v1/automations/rules", {
      method: "POST",
      body: payload,
      auth: true,
    }),

  toggleAutomationRule: (ruleId: string, status: "active" | "paused") =>
    apiFetch<AutomationRuleResponse>(`/api/v1/automations/rules/${ruleId}`, {
      method: "PATCH",
      body: { status },
      auth: true,
    }),

  runAutomationRule: (ruleId: string) =>
    apiFetch<AutomationRunResponse>(`/api/v1/automations/rules/${ruleId}/run`, {
      method: "POST",
      auth: true,
    }),

  listAutomationRuns: () =>
    apiFetch<AutomationRunResponse[]>("/api/v1/automations/runs", { auth: true }),

  listAutomationApprovals: () =>
    apiFetch<AutomationApprovalResponse[]>("/api/v1/automations/approvals", { auth: true }),

  decideApproval: (approvalId: string, decision: "approved" | "rejected") =>
    apiFetch<AutomationApprovalResponse>(`/api/v1/automations/approvals/${approvalId}/decide`, {
      method: "POST",
      body: { decision },
      auth: true,
    }),

  listMCPConnections: () =>
    apiFetch<ExternalMCPResponse[]>("/api/v1/mcp/connections", { auth: true }),

  createMCPConnection: (name: string, baseUrl: string) =>
    apiFetch<ExternalMCPResponse>("/api/v1/mcp/connections", {
      method: "POST",
      body: { name, base_url: baseUrl },
      auth: true,
    }),

  deleteMCPConnection: (id: string) =>
    apiFetch<void>(`/api/v1/mcp/connections/${id}`, { method: "DELETE", auth: true }),

  getDashboardAnalytics: (periodDays = 30) =>
    apiFetch<DashboardAnalyticsResponse>(`/api/v1/analytics/dashboard?period_days=${periodDays}`, {
      auth: true,
    }),

  listNotifications: () =>
    apiFetch<NotificationsListResponse>("/api/v1/notifications", { auth: true }),

  listNotificationsPaged: (params: {
    limit?: number;
    cursor?: string | null;
    category?: string;
    unread_only?: boolean;
  }) => {
    const qs = new URLSearchParams();
    qs.set("limit", String(params.limit ?? 20));
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.category) qs.set("category", params.category);
    if (params.unread_only) qs.set("unread_only", "true");
    return apiFetch<NotificationsListResponse>(`/api/v1/notifications?${qs.toString()}`, {
      auth: true,
    });
  },

  dismissNotification: (id: string) =>
    apiFetch<void>(`/api/v1/notifications/${id}`, { method: "DELETE", auth: true }),

  getVapidPublicKey: () =>
    apiFetch<{ configured: boolean; public_key: string }>("/api/v1/notifications/vapid-public-key"),

  registerPushDevice: (payload: {
    platform: "web" | "android";
    device_label: string;
    endpoint?: string;
    p256dh?: string;
    auth_secret?: string;
    fcm_token?: string;
  }) =>
    apiFetch<PushDeviceResponse>("/api/v1/notifications/devices/register", {
      method: "POST",
      body: payload,
      auth: true,
    }),

  listPushDevices: () =>
    apiFetch<PushDeviceResponse[]>("/api/v1/notifications/devices", { auth: true }),

  removePushDevice: (id: string) =>
    apiFetch<void>(`/api/v1/notifications/devices/${id}`, { method: "DELETE", auth: true }),

  sendTestPush: () =>
    apiFetch<{ notification_id: string; deliveries: Array<Record<string, unknown>> }>(
      "/api/v1/notifications/test-push",
      { method: "POST", auth: true },
    ),

  generateReminders: () =>
    apiFetch<{ created_count: number; total_unread: number }>(
      "/api/v1/notifications/generate-reminders",
      { method: "POST", auth: true },
    ),

  markNotificationRead: (id: string) =>
    apiFetch<NotificationResponse>(`/api/v1/notifications/${id}/read`, {
      method: "POST",
      auth: true,
    }),

  markAllNotificationsRead: () =>
    apiFetch<{ marked_read: number }>("/api/v1/notifications/read-all", {
      method: "POST",
      auth: true,
    }),

  getRealtimeConfig: () =>
    apiFetch<RealtimeConfigResponse>("/api/v1/sync/realtime-config", { auth: true }),

  getNetWorthSnapshots: (currency?: string) => {
    const qs = currency ? `?currency=${encodeURIComponent(currency)}` : "";
    return apiFetch<NetWorthSnapshotResponse[]>(`/api/v1/net-worth/snapshots${qs}`, {
      auth: true,
    });
  },

  listGoals: () => apiFetch<GoalResponse[]>("/api/v1/goals", { auth: true }),

  createGoal: (payload: {
    name: string;
    goal_type: GoalType;
    target_amount: string;
    saved_amount?: string;
    currency?: string;
    target_date?: string | null;
    linked_account_id?: string | null;
    notes?: string | null;
  }) => apiFetch<GoalResponse>("/api/v1/goals", { method: "POST", body: payload, auth: true }),

  updateGoal: (
    goalId: string,
    payload: {
      name?: string;
      target_amount?: string;
      target_date?: string | null;
      status?: GoalStatus;
      notes?: string | null;
      clear_target_date?: boolean;
      clear_linked_account?: boolean;
    },
  ) =>
    apiFetch<GoalResponse>(`/api/v1/goals/${goalId}`, {
      method: "PATCH",
      body: payload,
      auth: true,
    }),

  contributeGoal: (goalId: string, amount: string) =>
    apiFetch<GoalResponse>(`/api/v1/goals/${goalId}/contributions`, {
      method: "POST",
      body: { amount },
      auth: true,
    }),

  deleteGoal: (goalId: string) =>
    apiFetch<void>(`/api/v1/goals/${goalId}`, { method: "DELETE", auth: true }),

  getPreferences: () => apiFetch<UserPreferences>("/api/v1/preferences", { auth: true }),

  updatePreferences: (payload: UserPreferences) =>
    apiFetch<UserPreferences>("/api/v1/preferences", {
      method: "PUT",
      body: payload,
      auth: true,
    }),

  getLoanSchedule: (loanId: string) =>
    apiFetch<LoanScheduleResponse>(`/api/v1/loans/${loanId}/schedule`, { auth: true }),

  recordLoanRepayment: (
    loanId: string,
    payload: {
      payment_date: string;
      principal_component: string;
      interest_component?: string;
      is_prepayment?: boolean;
      source_account_id?: string | null;
    },
  ) =>
    apiFetch<unknown>(`/api/v1/loans/${loanId}/repayments`, {
      method: "POST",
      body: payload,
      auth: true,
    }),

  recordInvestmentTx: (
    holdingId: string,
    payload: {
      action: "buy" | "sell" | "dividend" | "revalue";
      quantity?: string;
      unit_price?: string;
      total_amount?: string;
      fees?: string;
      valuation_source?: string;
      notes?: string | null;
    },
  ) =>
    apiFetch<HoldingResponse>(`/api/v1/investments/holdings/${holdingId}/transactions`, {
      method: "POST",
      body: payload,
      auth: true,
    }),

  listTaxRecords: (fy?: string) => {
    const qs = fy ? `?financial_year=${encodeURIComponent(fy)}` : "";
    return apiFetch<TaxRecordResponse[]>(`/api/v1/tax/records${qs}`, { auth: true });
  },

  listAuditLogs: (limit = 50) =>
    apiFetch<AuditLogResponse[]>(`/api/v1/governance/audit-logs?limit=${limit}`, { auth: true }),

  exportGovernanceData: () =>
    apiFetch<Record<string, unknown>>("/api/v1/governance/export", { auth: true }),

  getAnalyticsInsights: (currency?: string) => {
    const qs = currency ? `?currency=${encodeURIComponent(currency)}` : "";
    return apiFetch<AnalyticsInsightsResponse>(`/api/v1/analytics/insights${qs}`, { auth: true });
  },

  globalSearch: (
    q: string,
    limitPerGroup = 5,
    filters?: { module?: string; min_amount?: string },
  ) => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    qs.set("limit_per_group", String(limitPerGroup));
    if (filters?.module) qs.set("module", filters.module);
    if (filters?.min_amount) qs.set("min_amount", filters.min_amount);
    return apiFetch<GlobalSearchResponse>(`/api/v1/search?${qs.toString()}`, { auth: true });
  },

  getPurgePreview: () =>
    apiFetch<PurgePreviewResponse>("/api/v1/account/purge/preview", { auth: true }),

  executeAccountPurge: (payload: {
    password: string;
    confirmation_phrase: string;
    idempotency_key?: string;
  }) =>
    apiFetch<PurgeJobResponse>("/api/v1/account/purge", {
      method: "POST",
      auth: true,
      body: payload,
      timeoutMs: 60000,
    }),

  getPurgeJob: (jobId: string) =>
    apiFetch<PurgeJobResponse>(`/api/v1/account/purge/${jobId}`, { auth: true }),
};

export interface PurgeCategoryCount {
  key: string;
  label: string;
  count: number;
  tables: string[];
}

export interface PurgePreviewResponse {
  confirmation_phrase: string;
  total_records: number;
  categories: PurgeCategoryCount[];
  storage_object_count: number;
  retained_notice: string[];
  external_notice: string[];
  backup_notice: string;
}

export interface PurgeStageResult {
  stage: string;
  label: string;
  status: string;
  deleted_count: number;
  note?: string | null;
}

export interface PurgeJobResponse {
  job_id: string;
  status: string;
  current_stage: string;
  verification_passed: boolean;
  stages: PurgeStageResult[];
  deleted_counts: Record<string, number>;
  retained_summary: Record<string, unknown>;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}
