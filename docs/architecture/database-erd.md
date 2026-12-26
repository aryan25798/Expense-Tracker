# Database Entity-Relationship Design (ERD)

PostgreSQL is the authoritative source of truth. All primary keys use `UUID`, all timestamps are timezone-aware UTC (`TIMESTAMPTZ`), and all monetary values use fixed-precision `NUMERIC(19, 4)`.

```mermaid
erDiagram
    users ||--o{ financial_accounts : owns
    users ||--o{ transactions : owns
    users ||--o{ ledger_journal_entries : owns
    users ||--o{ idempotency_keys : owns
    users ||--o{ audit_logs : generates
    users ||--o{ credit_cards : owns
    users ||--o{ subscriptions : owns
    users ||--o{ budgets : owns
    users ||--o{ financial_goals : owns
    users ||--o{ loans : owns
    users ||--o{ investments : owns
    users ||--o{ documents : uploads
    users ||--o{ ai_conversations : owns
    users ||--o{ agent_executions : triggers

    financial_accounts ||--o{ ledger_postings : records
    financial_accounts ||--o{ credit_cards : backs
    transactions ||--|| ledger_journal_entries : posts
    ledger_journal_entries ||--|{ ledger_postings : contains
    credit_cards ||--o{ card_statements : issues
    documents ||--o{ card_statements : evidences
    ai_conversations ||--o{ ai_messages : contains
    ai_conversations ||--o{ agent_executions : runs

    users {
        uuid id PK
        text email UK
        text display_name
        char3 base_currency
        text timezone
        timestamptz created_at
        timestamptz updated_at
    }

    financial_accounts {
        uuid id PK
        uuid user_id FK
        text name
        text account_type "asset|liability|equity|income|expense"
        char3 currency
        boolean is_active
        timestamptz created_at
    }

    transactions {
        uuid id PK
        uuid user_id FK
        text idempotency_key UK
        text tx_type
        numeric amount "NUMERIC(19,4)"
        char3 currency
        text description
        timestamptz occurred_at
        text status "pending|posted|reversed"
    }

    ledger_journal_entries {
        uuid id PK
        uuid user_id FK
        uuid transaction_id FK
        uuid reversal_of_entry_id FK
        text memo
        timestamptz posted_at
    }

    ledger_postings {
        uuid id PK
        uuid entry_id FK
        uuid account_id FK
        text direction "debit|credit"
        numeric amount "NUMERIC(19,4) > 0"
        char3 currency
    }

    idempotency_keys {
        uuid id PK
        uuid user_id FK
        text key UK
        text request_hash
        jsonb response_payload
        timestamptz expires_at
    }

    audit_logs {
        uuid id PK
        uuid user_id FK
        text correlation_id
        text action
        text resource_type
        uuid resource_id
        jsonb metadata
        timestamptz created_at
    }
```

## Schema Integrity Rules

1. **Balanced Entries**: Application domain service and DB verification enforce `SUM(debit) == SUM(credit)` per `entry_id` and per `currency`.
2. **Immutable History**: Posted `ledger_journal_entries` and `ledger_postings` are never mutated or hard-deleted; corrections append reversal entries referencing `reversal_of_entry_id`.
3. **Positive Posting Amounts**: `ledger_postings.amount` is strictly positive (`> 0`), with direction encoded in `direction` (`debit` | `credit`).
4. **Tenant Isolation**: Every user-owned table includes `user_id NOT NULL REFERENCES users(id)` and composite indexes beginning with `(user_id, ...)`.
5. **Idempotency**: Write endpoints accept an `Idempotency-Key` header enforced by a unique constraint on `(user_id, key)`.
