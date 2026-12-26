-- Running upgrade 0008_phase9_notifications -> 0009_goals_preferences

CREATE TABLE financial_goals (
    id UUID NOT NULL,
    user_id UUID NOT NULL,
    name VARCHAR(120) NOT NULL,
    goal_type VARCHAR(24) NOT NULL,
    target_amount NUMERIC(19, 4) NOT NULL,
    saved_amount NUMERIC(19, 4) DEFAULT '0' NOT NULL,
    currency VARCHAR(3) NOT NULL,
    target_date DATE,
    linked_account_id UUID,
    status VARCHAR(16) DEFAULT 'active' NOT NULL,
    notes VARCHAR(500),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_goals_target_positive CHECK (target_amount > 0),
    CONSTRAINT ck_goals_saved_nonneg CHECK (saved_amount >= 0),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(linked_account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL
);

CREATE INDEX ix_financial_goals_user_status ON financial_goals (user_id, status);

CREATE TABLE user_preferences (
    id UUID NOT NULL,
    user_id UUID NOT NULL,
    preferences JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (user_id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

UPDATE alembic_version SET version_num='0009_goals_preferences' WHERE alembic_version.version_num = '0008_phase9_notifications';

-- RLS lockdown + least-privilege pfcc_app server access
ALTER TABLE public.financial_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.financial_goals TO pfcc_app;
GRANT ALL ON public.user_preferences TO pfcc_app;

DROP POLICY IF EXISTS pfcc_app_server_access ON public.financial_goals;
CREATE POLICY pfcc_app_server_access ON public.financial_goals
    FOR ALL TO pfcc_app USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS pfcc_app_server_access ON public.user_preferences;
CREATE POLICY pfcc_app_server_access ON public.user_preferences
    FOR ALL TO pfcc_app USING (true) WITH CHECK (true);
