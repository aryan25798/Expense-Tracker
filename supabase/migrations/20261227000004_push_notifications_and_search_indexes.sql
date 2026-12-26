-- Running upgrade 0009_goals_preferences -> 0010_push_search_indexes
-- Adds push_devices, notification_deliveries, RLS lockdown, and pg_trgm search indexes.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE push_devices (
    id UUID NOT NULL,
    user_id UUID NOT NULL,
    platform VARCHAR(16) NOT NULL,
    device_label VARCHAR(120) DEFAULT 'Device' NOT NULL,
    endpoint VARCHAR(1024),
    p256dh VARCHAR(256),
    auth_secret VARCHAR(128),
    fcm_token VARCHAR(512),
    is_active BOOLEAN DEFAULT true NOT NULL,
    last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_push_devices_user_endpoint UNIQUE (user_id, endpoint),
    CONSTRAINT uq_push_devices_user_fcm UNIQUE (user_id, fcm_token),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_push_devices_user_active ON push_devices (user_id, is_active);

CREATE TABLE notification_deliveries (
    id UUID NOT NULL,
    user_id UUID NOT NULL,
    notification_id UUID NOT NULL,
    device_id UUID NOT NULL,
    channel VARCHAR(24) NOT NULL,
    status VARCHAR(24) DEFAULT 'pending' NOT NULL,
    attempt_count INTEGER DEFAULT '1' NOT NULL,
    error_reason VARCHAR(300),
    idempotency_key VARCHAR(128) NOT NULL,
    delivered_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (idempotency_key),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(notification_id) REFERENCES notifications (id) ON DELETE CASCADE,
    FOREIGN KEY(device_id) REFERENCES push_devices (id) ON DELETE CASCADE
);

CREATE INDEX ix_notif_deliveries_user_notif ON notification_deliveries (user_id, notification_id);

-- Trigram GIN indexes for fast universal partial/fuzzy search at scale
CREATE INDEX IF NOT EXISTS ix_tx_description_trgm ON public.transactions USING gin (description gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_tx_merchant_trgm ON public.transactions USING gin (merchant gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_accounts_name_trgm ON public.financial_accounts USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_docs_filename_trgm ON public.documents USING gin (filename gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_bills_title_trgm ON public.bills USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_goals_name_trgm ON public.financial_goals USING gin (name gin_trgm_ops);

UPDATE alembic_version SET version_num='0010_push_search_indexes' WHERE alembic_version.version_num = '0009_goals_preferences';

ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.push_devices TO pfcc_app;
GRANT ALL ON public.notification_deliveries TO pfcc_app;

DROP POLICY IF EXISTS pfcc_app_server_access ON public.push_devices;
CREATE POLICY pfcc_app_server_access ON public.push_devices
    FOR ALL TO pfcc_app USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS pfcc_app_server_access ON public.notification_deliveries;
CREATE POLICY pfcc_app_server_access ON public.notification_deliveries
    FOR ALL TO pfcc_app USING (true) WITH CHECK (true);
