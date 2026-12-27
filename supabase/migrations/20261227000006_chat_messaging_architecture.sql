-- Deterministic chat message ordering, idempotency, lifecycle status, and cancellation support

ALTER TABLE public.ai_messages
  ADD COLUMN IF NOT EXISTS sequence_number INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS client_message_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS request_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS parent_message_id UUID REFERENCES public.ai_messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'completed';

-- Backfill sequence_number monotonically per conversation (user before assistant on ties)
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY conversation_id
      ORDER BY created_at ASC, CASE WHEN role = 'user' THEN 0 ELSE 1 END ASC, id ASC
    ) AS seq
  FROM public.ai_messages
  WHERE sequence_number = 0
)
UPDATE public.ai_messages AS m
SET sequence_number = r.seq
FROM ranked AS r
WHERE m.id = r.id;

CREATE INDEX IF NOT EXISTS ix_ai_messages_conv_seq
  ON public.ai_messages (conversation_id, sequence_number);

CREATE INDEX IF NOT EXISTS ix_ai_messages_conv_client
  ON public.ai_messages (conversation_id, client_message_id);

CREATE INDEX IF NOT EXISTS ix_ai_messages_conv_req
  ON public.ai_messages (conversation_id, request_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_messages_conv_client_id
  ON public.ai_messages (conversation_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

ALTER TABLE public.ai_agent_executions
  ADD COLUMN IF NOT EXISTS request_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS user_message_id UUID,
  ADD COLUMN IF NOT EXISTS assistant_message_id UUID,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS ix_ai_executions_conv_req
  ON public.ai_agent_executions (conversation_id, request_id);
