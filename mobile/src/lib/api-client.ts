export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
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

export interface TrialBalanceResponse {
  currency: string;
  total_debits: string;
  total_credits: string;
  is_balanced: boolean;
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
  is_active: boolean;
}

export interface SubscriptionResponse {
  id: string;
  provider: string;
  amount: string;
  last_amount: string | null;
  price_changed: boolean;
  currency: string;
  billing_cycle: "weekly" | "monthly" | "quarterly" | "annual";
  monthly_equivalent: string;
  next_renewal_date: string;
  status: "active" | "paused" | "cancelled";
}

export interface BudgetResponse {
  id: string;
  name: string;
  amount_limit: string;
  spent_amount: string;
  remaining_amount: string;
  utilization_pct: string;
  is_over_budget: boolean;
  currency: string;
  period: string;
  start_date: string;
  end_date: string;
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
}

export interface HoldingResponse {
  id: string;
  name: string;
  asset_class: string;
  quantity: string;
  average_cost: string;
  current_value: string;
  unrealized_gain: string;
  valuation_source: string;
  currency: string;
}

export interface LoanResponse {
  id: string;
  lender: string;
  loan_name: string;
  outstanding_principal: string;
  emi_amount: string;
  status: string;
}

export interface NetWorthSummaryResponse {
  currency: string;
  snapshot_date: string;
  total_assets: string;
  total_liabilities: string;
  net_worth: string;
}

export interface TaxSummaryResponse {
  financial_year: string;
  rule_version: string;
  new_regime_tax: string;
  old_regime_tax: string;
  recommended_regime: string;
}

export interface PolicyResponse {
  id: string;
  insurer: string;
  policy_name: string;
  sum_assured: string;
  annualized_premium: string;
  renewal_date: string;
  status: string;
}

export type AIProvider = "openai" | "gemini";

export interface CredentialResponse {
  id: string;
  provider: AIProvider;
  key_hint: string;
  is_verified: boolean;
  is_active: boolean;
}

export interface PreferencesResponse {
  preferred_provider: AIProvider;
  preferred_model: string;
  fallback_provider: AIProvider | null;
  fallback_model: string | null;
}

export interface UsageSummaryResponse {
  total_requests: number;
  total_tokens: number;
  total_estimated_cost_usd: string;
}

export interface ConversationResponse {
  id: string;
  title: string;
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

export interface MemoryResponse {
  id: string;
  category: string;
  key: string;
  content: string;
}

export interface DocumentResponse {
  id: string;
  filename: string;
  file_format: string;
  status: string;
  extracted_row_count: number;
  imported_row_count: number;
}

export interface AutomationRuleResponse {
  id: string;
  name: string;
  workflow_type: string;
  automation_level: string;
  status: string;
}

export interface AutomationApprovalResponse {
  id: string;
  action_type: string;
  description: string;
  status: string;
}

export interface SyncPushItem {
  client_mutation_id: string;
  idempotency_key: string;
  entity_type: "transaction";
  operation: "create" | "reverse";
  payload: Record<string, unknown>;
}

export interface SyncPushAck {
  client_mutation_id: string;
  idempotency_key: string;
  status: "acked" | "conflict" | "error";
  server_entity_id: string | null;
  conflict_reason: string | null;
}

export interface SyncPushResponse {
  server_timestamp: string;
  results: SyncPushAck[];
}

export interface SyncPullResponse {
  server_timestamp: string;
  accounts: AccountResponse[];
  summaries: CurrencySummary[];
  transactions: TransactionResponse[];
  has_more: boolean;
}

export interface DashboardAnalyticsResponse {
  currency: string;
  period_income: string;
  period_expense: string;
  net_cash_flow: string;
  savings_rate_pct: string;
  net_worth: string;
}

export interface NotificationResponse {
  id: string;
  category: string;
  severity: string;
  title: string;
  message: string;
  is_read: boolean;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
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

export const DEFAULT_API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL || "http://10.0.2.2:8000";

export interface BulkActionResult {
  job_id: string;
  status: string;
  resource_type: string;
  action: string;
  strategy: string;
  total_count: number;
  succeeded_count: number;
  skipped_count: number;
  failed_count: number;
  message: string;
}

export interface MobileTrashItem {
  id: string;
  resource_type: string;
  resource_id: string;
  display_title: string;
  display_subtitle: string | null;
  deleted_at: string;
  expires_at: string;
}

export async function executeBulkAction(
  payload: {
    resource_type: string;
    action: "delete" | "archive" | "reverse" | "mark_read" | "restore" | "permanent_delete";
    ids: string[];
    reason?: string;
    confirm_permanent?: boolean;
  },
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<BulkActionResult> {
  const res = await fetch(`${baseUrl}/api/v1/bulk/execute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "Idempotency-Key": `mob-bulk-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Bulk action failed (HTTP ${res.status})`);
  return (await res.json()) as BulkActionResult;
}

export async function listTrash(
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<{ items: MobileTrashItem[]; total_count: number }> {
  const res = await fetch(`${baseUrl}/api/v1/trash?limit=30`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Could not load Trash (HTTP ${res.status})`);
  return (await res.json()) as { items: MobileTrashItem[]; total_count: number };
}

export async function restoreTrash(
  trashIds: string[],
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<BulkActionResult> {
  const res = await fetch(`${baseUrl}/api/v1/trash/restore`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ trash_ids: trashIds }),
  });
  if (!res.ok) throw new Error(`Restore failed (HTTP ${res.status})`);
  return (await res.json()) as BulkActionResult;
}

export async function purgeTrash(
  trashIds: string[],
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<BulkActionResult> {
  const res = await fetch(`${baseUrl}/api/v1/trash/purge`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ trash_ids: trashIds, confirm_permanent: true }),
  });
  if (!res.ok) throw new Error(`Permanent delete failed (HTTP ${res.status})`);
  return (await res.json()) as BulkActionResult;
}

function makeCorrelationId(): string {
  return `android-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function apiRequest<T>(
  path: string,
  options: {
    baseUrl?: string;
    method?: string;
    body?: unknown;
    accessToken?: string;
    idempotencyKey?: string;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const {
    baseUrl = DEFAULT_API_BASE_URL,
    method = "GET",
    body,
    accessToken,
    idempotencyKey,
    timeoutMs = 10000,
  } = options;
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const correlationId = makeCorrelationId();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Correlation-ID": correlationId,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  try {
    const response = await fetch(`${normalizedBase}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const echoedCid = response.headers.get("X-Correlation-ID") ?? correlationId;

    if (!response.ok) {
      let code = "HTTP_ERROR";
      let message = `Backend returned HTTP ${response.status}.`;
      try {
        const errBody = (await response.json()) as Partial<ApiErrorEnvelope>;
        if (errBody.error?.code) code = errBody.error.code;
        if (errBody.error?.message) message = errBody.error.message;
      } catch {
        // Keep generic message.
      }
      throw new ApiError(response.status, code, message, echoedCid);
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      `Unable to reach API at ${normalizedBase}.`,
      correlationId,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBackendHealth(
  baseUrl: string = DEFAULT_API_BASE_URL,
  timeoutMs = 8000,
): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/health", { baseUrl, timeoutMs });
}

export async function loginMobile(
  baseUrl: string,
  email: string,
  password: string,
): Promise<TokenResponse> {
  return apiRequest<TokenResponse>("/api/v1/auth/login", {
    baseUrl,
    method: "POST",
    body: { email, password },
  });
}

export async function syncPush(
  baseUrl: string,
  accessToken: string,
  items: SyncPushItem[],
): Promise<SyncPushResponse> {
  return apiRequest<SyncPushResponse>("/api/v1/sync/push", {
    baseUrl,
    method: "POST",
    accessToken,
    body: { items },
  });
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
  user_message: AgentMessageResponse;
  assistant_message: AgentMessageResponse;
}

export async function listConversations(
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<ConversationResponse[]> {
  return apiRequest<ConversationResponse[]>("/api/v1/agents/conversations", {
    baseUrl,
    accessToken,
  });
}

export async function createConversation(
  title: string,
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<ConversationResponse> {
  return apiRequest<ConversationResponse>("/api/v1/agents/conversations", {
    baseUrl,
    method: "POST",
    accessToken,
    body: { title },
  });
}

export async function getConversation(
  conversationId: string,
  accessToken: string,
  opts?: { limit?: number; beforeId?: string },
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<ConversationDetailResponse> {
  const params: string[] = [];
  if (opts?.limit !== undefined) params.push(`limit=${encodeURIComponent(String(opts.limit))}`);
  if (opts?.beforeId) params.push(`before_id=${encodeURIComponent(opts.beforeId)}`);
  const suffix = params.length > 0 ? `?${params.join("&")}` : "";
  return apiRequest<ConversationDetailResponse>(
    `/api/v1/agents/conversations/${conversationId}${suffix}`,
    {
      baseUrl,
      accessToken,
    },
  );
}

export async function acceptAgentMessage(
  conversationId: string,
  content: string,
  opts: {
    clientMessageId?: string;
    requestId?: string;
    pageContext?: Record<string, unknown>;
  },
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<MessageAcceptResponse> {
  return apiRequest<MessageAcceptResponse>(
    `/api/v1/agents/conversations/${conversationId}/messages/accept`,
    {
      baseUrl,
      method: "POST",
      accessToken,
      body: {
        content,
        ...(opts.pageContext ? { page_context: opts.pageContext } : {}),
        ...(opts.clientMessageId ? { client_message_id: opts.clientMessageId } : {}),
        ...(opts.requestId ? { request_id: opts.requestId } : {}),
      },
      timeoutMs: 12000,
    },
  );
}

export async function sendAgentMessage(
  conversationId: string,
  content: string,
  pageContext: Record<string, unknown>,
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
  opts?: { clientMessageId?: string; requestId?: string },
): Promise<ChatTurnResponse> {
  return apiRequest<ChatTurnResponse>(
    `/api/v1/agents/conversations/${conversationId}/messages`,
    {
      baseUrl,
      method: "POST",
      accessToken,
      body: {
        content,
        page_context: pageContext,
        ...(opts?.clientMessageId ? { client_message_id: opts.clientMessageId } : {}),
        ...(opts?.requestId ? { request_id: opts.requestId } : {}),
      },
      timeoutMs: 45000,
    },
  );
}

export async function getGenerationStatus(
  conversationId: string,
  executionId: string,
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<GenerationStatusResponse> {
  return apiRequest<GenerationStatusResponse>(
    `/api/v1/agents/conversations/${conversationId}/generations/${executionId}`,
    { baseUrl, accessToken },
  );
}

export async function cancelGeneration(
  conversationId: string,
  executionId: string,
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<GenerationCancelResponse> {
  return apiRequest<GenerationCancelResponse>(
    `/api/v1/agents/conversations/${conversationId}/generations/${executionId}/cancel`,
    { baseUrl, method: "POST", accessToken },
  );
}

export interface PurgePreviewResponse {
  confirmation_phrase: string;
  total_records: number;
  categories: Array<{ key: string; label: string; count: number; tables: string[] }>;
  storage_object_count: number;
  retained_notice: string[];
  external_notice: string[];
  backup_notice: string;
}

export interface PurgeJobResponse {
  job_id: string;
  status: string;
  current_stage: string;
  verification_passed: boolean;
  stages: Array<{ stage: string; label: string; status: string; deleted_count: number; note?: string | null }>;
  deleted_counts: Record<string, number>;
  retained_summary: Record<string, unknown>;
  error_message?: string | null;
}

export async function getPurgePreview(
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<PurgePreviewResponse> {
  return apiRequest<PurgePreviewResponse>("/api/v1/account/purge/preview", {
    baseUrl,
    accessToken,
  });
}

export async function executeAccountPurge(
  payload: { password: string; confirmation_phrase: string; idempotency_key?: string },
  accessToken: string,
  baseUrl: string = DEFAULT_API_BASE_URL,
): Promise<PurgeJobResponse> {
  return apiRequest<PurgeJobResponse>("/api/v1/account/purge", {
    baseUrl,
    method: "POST",
    accessToken,
    body: payload,
    timeoutMs: 60000,
  });
}

export async function syncPull(
  baseUrl: string,
  accessToken: string,
  since?: string | null,
): Promise<SyncPullResponse> {
  const qs = since ? `?since=${encodeURIComponent(since)}` : "";
  return apiRequest<SyncPullResponse>(`/api/v1/sync/pull${qs}`, {
    baseUrl,
    accessToken,
  });
}
