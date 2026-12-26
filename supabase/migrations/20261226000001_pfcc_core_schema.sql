BEGIN;

CREATE TABLE alembic_version (
    version_num VARCHAR(32) NOT NULL, 
    CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);

-- Running upgrade  -> 0001_phase1_core_ledger

CREATE TABLE users (
    id UUID NOT NULL, 
    email VARCHAR(320) NOT NULL, 
    password_hash VARCHAR(255) NOT NULL, 
    display_name VARCHAR(120) NOT NULL, 
    base_currency VARCHAR(3) NOT NULL, 
    timezone VARCHAR(64) NOT NULL, 
    is_active BOOLEAN DEFAULT true NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_users_email ON users (email);

CREATE TABLE refresh_sessions (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    token_hash VARCHAR(64) NOT NULL, 
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    revoked_at TIMESTAMP WITH TIME ZONE, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_refresh_sessions_user_id ON refresh_sessions (user_id);

CREATE UNIQUE INDEX ix_refresh_sessions_token_hash ON refresh_sessions (token_hash);

CREATE TABLE audit_logs (
    id UUID NOT NULL, 
    user_id UUID, 
    correlation_id VARCHAR(128), 
    action VARCHAR(100) NOT NULL, 
    resource_type VARCHAR(64) NOT NULL, 
    resource_id VARCHAR(64), 
    details JSONB NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_audit_logs_user_created ON audit_logs (user_id, created_at);

CREATE INDEX ix_audit_logs_resource ON audit_logs (resource_type, resource_id);

CREATE TABLE financial_accounts (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    name VARCHAR(120) NOT NULL, 
    account_type VARCHAR(20) NOT NULL, 
    subtype VARCHAR(32) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    institution VARCHAR(120), 
    is_active BOOLEAN DEFAULT true NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_financial_accounts_user_name UNIQUE (user_id, name), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_financial_accounts_user_type ON financial_accounts (user_id, account_type);

CREATE TABLE transactions (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    idempotency_key VARCHAR(128), 
    tx_type VARCHAR(32) NOT NULL, 
    amount NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    description VARCHAR(500) NOT NULL, 
    merchant VARCHAR(160), 
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    status VARCHAR(16) NOT NULL, 
    reversed_by_transaction_id UUID, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_transactions_amount_positive CHECK (amount > 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(reversed_by_transaction_id) REFERENCES transactions (id) ON DELETE RESTRICT
);

CREATE INDEX ix_transactions_occurred_at ON transactions (occurred_at);

CREATE INDEX ix_transactions_user_occurred_id ON transactions (user_id, occurred_at, id);

CREATE TABLE idempotency_records (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    key VARCHAR(128) NOT NULL, 
    endpoint VARCHAR(128) NOT NULL, 
    request_hash VARCHAR(64) NOT NULL, 
    status_code INTEGER NOT NULL, 
    response_body JSONB NOT NULL, 
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_idempotency_user_key_endpoint UNIQUE (user_id, key, endpoint), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE ledger_journal_entries (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    transaction_id UUID, 
    reversal_of_entry_id UUID, 
    memo VARCHAR(500) NOT NULL, 
    posted_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    UNIQUE (transaction_id), 
    FOREIGN KEY(transaction_id) REFERENCES transactions (id) ON DELETE RESTRICT, 
    FOREIGN KEY(reversal_of_entry_id) REFERENCES ledger_journal_entries (id) ON DELETE RESTRICT
);

CREATE INDEX ix_ledger_journal_entries_user_posted ON ledger_journal_entries (user_id, posted_at);

CREATE TABLE ledger_postings (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    entry_id UUID NOT NULL, 
    account_id UUID NOT NULL, 
    direction VARCHAR(6) NOT NULL, 
    amount NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_ledger_postings_amount_positive CHECK (amount > 0), 
    CONSTRAINT ck_ledger_postings_direction CHECK (direction IN ('debit', 'credit')), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(entry_id) REFERENCES ledger_journal_entries (id) ON DELETE CASCADE, 
    FOREIGN KEY(account_id) REFERENCES financial_accounts (id) ON DELETE RESTRICT
);

CREATE INDEX ix_ledger_postings_entry_id ON ledger_postings (entry_id);

CREATE INDEX ix_ledger_postings_account_id ON ledger_postings (account_id);

CREATE INDEX ix_ledger_postings_user_account ON ledger_postings (user_id, account_id);

INSERT INTO alembic_version (version_num) VALUES ('0001_phase1_core_ledger') RETURNING alembic_version.version_num;

-- Running upgrade 0001_phase1_core_ledger -> 0002_phase2_modules

CREATE TABLE credit_cards (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    account_id UUID NOT NULL, 
    issuer VARCHAR(120) NOT NULL, 
    card_name VARCHAR(120) NOT NULL, 
    last4 VARCHAR(4) NOT NULL, 
    credit_limit NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    billing_day INTEGER NOT NULL, 
    due_day INTEGER NOT NULL, 
    annual_fee NUMERIC(19, 4) NOT NULL, 
    reward_program VARCHAR(160), 
    is_active BOOLEAN DEFAULT true NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_credit_cards_limit_positive CHECK (credit_limit > 0), 
    CONSTRAINT ck_credit_cards_annual_fee_nonneg CHECK (annual_fee >= 0), 
    CONSTRAINT ck_credit_cards_billing_day CHECK (billing_day >= 1 AND billing_day <= 28), 
    CONSTRAINT ck_credit_cards_due_day CHECK (due_day >= 1 AND due_day <= 28), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    UNIQUE (account_id), 
    FOREIGN KEY(account_id) REFERENCES financial_accounts (id) ON DELETE RESTRICT
);

CREATE INDEX ix_credit_cards_user_active ON credit_cards (user_id, is_active);

CREATE TABLE credit_card_statements (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    card_id UUID NOT NULL, 
    period_start DATE NOT NULL, 
    period_end DATE NOT NULL, 
    due_date DATE NOT NULL, 
    statement_balance NUMERIC(19, 4) NOT NULL, 
    minimum_due NUMERIC(19, 4) NOT NULL, 
    paid_amount NUMERIC(19, 4) NOT NULL, 
    status VARCHAR(20) NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_cc_stmt_card_period UNIQUE (card_id, period_start, period_end), 
    CONSTRAINT ck_cc_stmt_balance_nonneg CHECK (statement_balance >= 0), 
    CONSTRAINT ck_cc_stmt_min_due_nonneg CHECK (minimum_due >= 0), 
    CONSTRAINT ck_cc_stmt_paid_nonneg CHECK (paid_amount >= 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(card_id) REFERENCES credit_cards (id) ON DELETE CASCADE
);

CREATE INDEX ix_cc_stmt_card_id ON credit_card_statements (card_id);

CREATE INDEX ix_cc_stmt_user_due ON credit_card_statements (user_id, due_date);

CREATE TABLE subscriptions (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    provider VARCHAR(120) NOT NULL, 
    plan_name VARCHAR(120), 
    amount NUMERIC(19, 4) NOT NULL, 
    last_amount NUMERIC(19, 4), 
    currency VARCHAR(3) NOT NULL, 
    billing_cycle VARCHAR(16) NOT NULL, 
    next_renewal_date DATE NOT NULL, 
    trial_ends_at DATE, 
    payment_account_id UUID, 
    expense_account_id UUID, 
    status VARCHAR(16) NOT NULL, 
    notes VARCHAR(500), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_subscriptions_amount_positive CHECK (amount > 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(payment_account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL, 
    FOREIGN KEY(expense_account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL
);

CREATE INDEX ix_subscriptions_next_renewal_date ON subscriptions (next_renewal_date);

CREATE INDEX ix_subscriptions_user_status_renewal ON subscriptions (user_id, status, next_renewal_date);

CREATE TABLE budgets (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    name VARCHAR(120) NOT NULL, 
    expense_account_id UUID, 
    amount_limit NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    period VARCHAR(16) NOT NULL, 
    start_date DATE NOT NULL, 
    end_date DATE NOT NULL, 
    is_active BOOLEAN DEFAULT true NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_budgets_limit_positive CHECK (amount_limit > 0), 
    CONSTRAINT ck_budgets_date_range CHECK (end_date >= start_date), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(expense_account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL
);

CREATE INDEX ix_budgets_user_active_dates ON budgets (user_id, is_active, start_date, end_date);

CREATE TABLE bills (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    title VARCHAR(160) NOT NULL, 
    category VARCHAR(24) NOT NULL, 
    amount NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    due_date DATE NOT NULL, 
    recurrence VARCHAR(16) NOT NULL, 
    status VARCHAR(16) NOT NULL, 
    paid_transaction_id UUID, 
    source_account_id UUID, 
    expense_account_id UUID, 
    notes VARCHAR(500), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_bills_amount_positive CHECK (amount > 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(paid_transaction_id) REFERENCES transactions (id) ON DELETE SET NULL, 
    FOREIGN KEY(source_account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL, 
    FOREIGN KEY(expense_account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL
);

CREATE INDEX ix_bills_due_date ON bills (due_date);

CREATE INDEX ix_bills_user_status_due ON bills (user_id, status, due_date);

UPDATE alembic_version SET version_num='0002_phase2_modules' WHERE alembic_version.version_num = '0001_phase1_core_ledger';

-- Running upgrade 0002_phase2_modules -> 0003_phase3_wealth

CREATE TABLE investment_holdings (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    account_id UUID, 
    name VARCHAR(160) NOT NULL, 
    symbol VARCHAR(40), 
    asset_class VARCHAR(32) NOT NULL, 
    quantity NUMERIC(19, 6) NOT NULL, 
    average_cost NUMERIC(19, 4) NOT NULL, 
    current_price NUMERIC(19, 4) NOT NULL, 
    valuation_source VARCHAR(24) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    realized_gain NUMERIC(19, 4) NOT NULL, 
    dividends_interest NUMERIC(19, 4) NOT NULL, 
    last_valued_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    notes VARCHAR(500), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_inv_holdings_qty_nonneg CHECK (quantity >= 0), 
    CONSTRAINT ck_inv_holdings_avg_cost_nonneg CHECK (average_cost >= 0), 
    CONSTRAINT ck_inv_holdings_curr_price_nonneg CHECK (current_price >= 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL
);

CREATE INDEX ix_inv_holdings_user_class ON investment_holdings (user_id, asset_class);

CREATE TABLE investment_transactions (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    holding_id UUID NOT NULL, 
    action VARCHAR(24) NOT NULL, 
    quantity NUMERIC(19, 6) NOT NULL, 
    unit_price NUMERIC(19, 4) NOT NULL, 
    total_amount NUMERIC(19, 4) NOT NULL, 
    fees NUMERIC(19, 4) NOT NULL, 
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    notes VARCHAR(500), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_inv_tx_qty_nonneg CHECK (quantity >= 0), 
    CONSTRAINT ck_inv_tx_unit_price_nonneg CHECK (unit_price >= 0), 
    CONSTRAINT ck_inv_tx_total_nonneg CHECK (total_amount >= 0), 
    CONSTRAINT ck_inv_tx_fees_nonneg CHECK (fees >= 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(holding_id) REFERENCES investment_holdings (id) ON DELETE CASCADE
);

CREATE INDEX ix_inv_tx_user_holding_date ON investment_transactions (user_id, holding_id, occurred_at);

CREATE TABLE loans (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    account_id UUID NOT NULL, 
    lender VARCHAR(120) NOT NULL, 
    loan_name VARCHAR(120) NOT NULL, 
    loan_type VARCHAR(24) NOT NULL, 
    principal_amount NUMERIC(19, 4) NOT NULL, 
    outstanding_principal NUMERIC(19, 4) NOT NULL, 
    annual_interest_rate NUMERIC(7, 4) NOT NULL, 
    tenure_months INTEGER NOT NULL, 
    emi_amount NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    start_date DATE NOT NULL, 
    maturity_date DATE NOT NULL, 
    status VARCHAR(16) NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_loans_principal_positive CHECK (principal_amount > 0), 
    CONSTRAINT ck_loans_outstanding_nonneg CHECK (outstanding_principal >= 0), 
    CONSTRAINT ck_loans_rate_nonneg CHECK (annual_interest_rate >= 0), 
    CONSTRAINT ck_loans_tenure_positive CHECK (tenure_months > 0), 
    CONSTRAINT ck_loans_emi_positive CHECK (emi_amount > 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    UNIQUE (account_id), 
    FOREIGN KEY(account_id) REFERENCES financial_accounts (id) ON DELETE RESTRICT
);

CREATE INDEX ix_loans_user_status ON loans (user_id, status);

CREATE TABLE loan_repayments (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    loan_id UUID NOT NULL, 
    payment_date DATE NOT NULL, 
    total_paid NUMERIC(19, 4) NOT NULL, 
    principal_component NUMERIC(19, 4) NOT NULL, 
    interest_component NUMERIC(19, 4) NOT NULL, 
    is_prepayment BOOLEAN DEFAULT false NOT NULL, 
    transaction_id UUID, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_loan_repay_total_positive CHECK (total_paid > 0), 
    CONSTRAINT ck_loan_repay_principal_nonneg CHECK (principal_component >= 0), 
    CONSTRAINT ck_loan_repay_interest_nonneg CHECK (interest_component >= 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(loan_id) REFERENCES loans (id) ON DELETE CASCADE, 
    FOREIGN KEY(transaction_id) REFERENCES transactions (id) ON DELETE SET NULL
);

CREATE INDEX ix_loan_repay_user_loan_date ON loan_repayments (user_id, loan_id, payment_date);

CREATE TABLE net_worth_snapshots (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    snapshot_date DATE NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    ledger_assets NUMERIC(19, 4) NOT NULL, 
    investment_value NUMERIC(19, 4) NOT NULL, 
    total_assets NUMERIC(19, 4) NOT NULL, 
    total_liabilities NUMERIC(19, 4) NOT NULL, 
    net_worth NUMERIC(19, 4) NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_nw_snapshot_user_date_ccy UNIQUE (user_id, snapshot_date, currency), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_nw_snapshots_user_date ON net_worth_snapshots (user_id, snapshot_date);

CREATE TABLE tax_records (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    financial_year VARCHAR(16) NOT NULL, 
    record_type VARCHAR(32) NOT NULL, 
    section VARCHAR(32), 
    title VARCHAR(160) NOT NULL, 
    amount NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    notes VARCHAR(500), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_tax_records_amount_nonneg CHECK (amount >= 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_tax_records_user_fy ON tax_records (user_id, financial_year);

CREATE TABLE insurance_policies (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    insurer VARCHAR(120) NOT NULL, 
    policy_name VARCHAR(160) NOT NULL, 
    policy_number_masked VARCHAR(40) NOT NULL, 
    policy_type VARCHAR(24) NOT NULL, 
    sum_assured NUMERIC(19, 4) NOT NULL, 
    premium_amount NUMERIC(19, 4) NOT NULL, 
    currency VARCHAR(3) NOT NULL, 
    premium_frequency VARCHAR(16) NOT NULL, 
    start_date DATE NOT NULL, 
    renewal_date DATE NOT NULL, 
    status VARCHAR(16) NOT NULL, 
    nominee VARCHAR(120), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT ck_ins_sum_assured_positive CHECK (sum_assured > 0), 
    CONSTRAINT ck_ins_premium_positive CHECK (premium_amount > 0), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_ins_renewal_date ON insurance_policies (renewal_date);

CREATE INDEX ix_ins_user_status_renewal ON insurance_policies (user_id, status, renewal_date);

UPDATE alembic_version SET version_num='0003_phase3_wealth' WHERE alembic_version.version_num = '0002_phase2_modules';

-- Running upgrade 0003_phase3_wealth -> 0004_phase4_ai_gateway

CREATE TABLE ai_provider_credentials (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    provider VARCHAR(24) NOT NULL, 
    key_hint VARCHAR(32) NOT NULL, 
    encrypted_secret VARCHAR(2048) NOT NULL, 
    secret_nonce VARCHAR(64) NOT NULL, 
    encrypted_dek VARCHAR(512) NOT NULL, 
    dek_nonce VARCHAR(64) NOT NULL, 
    key_version VARCHAR(32) NOT NULL, 
    is_verified BOOLEAN DEFAULT false NOT NULL, 
    last_verified_at TIMESTAMP WITH TIME ZONE, 
    is_active BOOLEAN DEFAULT true NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_ai_cred_user_provider UNIQUE (user_id, provider), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE ai_user_preferences (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    preferred_provider VARCHAR(24) NOT NULL, 
    preferred_model VARCHAR(80) NOT NULL, 
    fallback_provider VARCHAR(24), 
    fallback_model VARCHAR(80), 
    agent_model_overrides JSONB NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    UNIQUE (user_id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE ai_usage_logs (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    provider VARCHAR(24) NOT NULL, 
    model VARCHAR(80) NOT NULL, 
    agent_name VARCHAR(64), 
    input_tokens INTEGER NOT NULL, 
    output_tokens INTEGER NOT NULL, 
    total_tokens INTEGER NOT NULL, 
    estimated_cost_usd NUMERIC(19, 6) NOT NULL, 
    latency_ms INTEGER NOT NULL, 
    status VARCHAR(24) NOT NULL, 
    error_code VARCHAR(64), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_usage_logs_user_created ON ai_usage_logs (user_id, created_at);

UPDATE alembic_version SET version_num='0004_phase4_ai_gateway' WHERE alembic_version.version_num = '0003_phase3_wealth';

-- Running upgrade 0004_phase4_ai_gateway -> 0005_phase5_agents_memory

CREATE TABLE ai_conversations (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    title VARCHAR(200) NOT NULL, 
    is_archived BOOLEAN DEFAULT false NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_conversations_user_updated ON ai_conversations (user_id, updated_at);

CREATE TABLE ai_messages (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    conversation_id UUID NOT NULL, 
    role VARCHAR(16) NOT NULL, 
    content TEXT NOT NULL, 
    execution_id UUID, 
    metadata_json JSONB NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(conversation_id) REFERENCES ai_conversations (id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_messages_conv_created ON ai_messages (conversation_id, created_at);

CREATE TABLE ai_agent_executions (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    conversation_id UUID NOT NULL, 
    selected_agent VARCHAR(64) NOT NULL, 
    status VARCHAR(24) NOT NULL, 
    step_count INTEGER NOT NULL, 
    plan_summary VARCHAR(500), 
    error_message VARCHAR(500), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(conversation_id) REFERENCES ai_conversations (id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_executions_user_conv ON ai_agent_executions (user_id, conversation_id);

CREATE TABLE ai_tool_calls (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    execution_id UUID NOT NULL, 
    agent_name VARCHAR(64) NOT NULL, 
    tool_name VARCHAR(80) NOT NULL, 
    arguments_json JSONB NOT NULL, 
    result_json JSONB NOT NULL, 
    status VARCHAR(16) NOT NULL, 
    latency_ms INTEGER NOT NULL, 
    idempotency_key VARCHAR(128), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(execution_id) REFERENCES ai_agent_executions (id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_tool_calls_execution ON ai_tool_calls (execution_id);

CREATE TABLE ai_agent_checkpoints (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    execution_id UUID NOT NULL, 
    node_name VARCHAR(64) NOT NULL, 
    step_index INTEGER NOT NULL, 
    state_json JSONB NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(execution_id) REFERENCES ai_agent_executions (id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_checkpoints_execution_step ON ai_agent_checkpoints (execution_id, step_index);

CREATE TABLE ai_memories (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    category VARCHAR(24) NOT NULL, 
    key VARCHAR(120) NOT NULL, 
    content VARCHAR(500) NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_ai_memories_user_key UNIQUE (user_id, key), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

UPDATE alembic_version SET version_num='0005_phase5_agents_memory' WHERE alembic_version.version_num = '0004_phase4_ai_gateway';

-- Running upgrade 0005_phase5_agents_memory -> 0006_phase6_documents

CREATE TABLE documents (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    filename VARCHAR(255) NOT NULL, 
    content_type VARCHAR(120) NOT NULL, 
    file_format VARCHAR(16) NOT NULL, 
    size_bytes INTEGER NOT NULL, 
    sha256_hash VARCHAR(64) NOT NULL, 
    storage_key VARCHAR(512) NOT NULL, 
    document_category VARCHAR(40) NOT NULL, 
    malware_scan_status VARCHAR(24) NOT NULL, 
    status VARCHAR(24) NOT NULL, 
    extracted_row_count INTEGER NOT NULL, 
    imported_row_count INTEGER NOT NULL, 
    reconciliation_summary JSONB NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_documents_user_sha256 ON documents (user_id, sha256_hash);

CREATE INDEX ix_documents_user_created ON documents (user_id, created_at);

CREATE TABLE document_extracted_items (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    document_id UUID NOT NULL, 
    row_index INTEGER NOT NULL, 
    raw_evidence TEXT NOT NULL, 
    tx_type VARCHAR(32) NOT NULL, 
    occurred_at TIMESTAMP WITH TIME ZONE, 
    amount NUMERIC(19, 4), 
    currency VARCHAR(3) NOT NULL, 
    description VARCHAR(500) NOT NULL, 
    merchant VARCHAR(160), 
    confidence NUMERIC(5, 4) NOT NULL, 
    is_duplicate BOOLEAN DEFAULT false NOT NULL, 
    duplicate_of_transaction_id UUID, 
    review_status VARCHAR(24) NOT NULL, 
    imported_transaction_id UUID, 
    validation_notes VARCHAR(500), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE, 
    FOREIGN KEY(imported_transaction_id) REFERENCES transactions (id) ON DELETE SET NULL
);

CREATE INDEX ix_doc_items_doc_row ON document_extracted_items (document_id, row_index);

UPDATE alembic_version SET version_num='0006_phase6_documents' WHERE alembic_version.version_num = '0005_phase5_agents_memory';

-- Running upgrade 0006_phase6_documents -> 0007_phase7_mcp_automation

CREATE TABLE external_mcp_connections (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    name VARCHAR(120) NOT NULL, 
    base_url VARCHAR(500) NOT NULL, 
    is_approved BOOLEAN DEFAULT true NOT NULL, 
    is_active BOOLEAN DEFAULT true NOT NULL, 
    allowed_tools JSONB NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_ext_mcp_user_name UNIQUE (user_id, name), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE automation_rules (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    name VARCHAR(120) NOT NULL, 
    workflow_type VARCHAR(48) NOT NULL, 
    automation_level VARCHAR(24) NOT NULL, 
    schedule_cron VARCHAR(64) NOT NULL, 
    status VARCHAR(16) NOT NULL, 
    config_json JSONB NOT NULL, 
    last_run_at TIMESTAMP WITH TIME ZONE, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_automation_rules_user_status ON automation_rules (user_id, status);

CREATE TABLE automation_runs (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    rule_id UUID NOT NULL, 
    status VARCHAR(24) NOT NULL, 
    summary VARCHAR(500) NOT NULL, 
    result_json JSONB NOT NULL, 
    error_message VARCHAR(500), 
    started_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    completed_at TIMESTAMP WITH TIME ZONE, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(rule_id) REFERENCES automation_rules (id) ON DELETE CASCADE
);

CREATE INDEX ix_automation_runs_user_started ON automation_runs (user_id, started_at);

CREATE TABLE automation_approvals (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    run_id UUID NOT NULL, 
    action_type VARCHAR(64) NOT NULL, 
    description VARCHAR(500) NOT NULL, 
    proposed_payload JSONB NOT NULL, 
    status VARCHAR(16) NOT NULL, 
    decided_at TIMESTAMP WITH TIME ZONE, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(run_id) REFERENCES automation_runs (id) ON DELETE CASCADE
);

CREATE INDEX ix_automation_approvals_user_status ON automation_approvals (user_id, status);

UPDATE alembic_version SET version_num='0007_phase7_mcp_automation' WHERE alembic_version.version_num = '0006_phase6_documents';

-- Running upgrade 0007_phase7_mcp_automation -> 0008_phase9_notifications

CREATE TABLE notifications (
    id UUID NOT NULL, 
    user_id UUID NOT NULL, 
    category VARCHAR(32) NOT NULL, 
    severity VARCHAR(16) NOT NULL, 
    title VARCHAR(160) NOT NULL, 
    message VARCHAR(500) NOT NULL, 
    is_read BOOLEAN DEFAULT false NOT NULL, 
    read_at TIMESTAMP WITH TIME ZONE, 
    dedup_key VARCHAR(128), 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_notifications_user_dedup UNIQUE (user_id, dedup_key), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_notifications_user_read_created ON notifications (user_id, is_read, created_at);

UPDATE alembic_version SET version_num='0008_phase9_notifications' WHERE alembic_version.version_num = '0007_phase7_mcp_automation';

COMMIT;

