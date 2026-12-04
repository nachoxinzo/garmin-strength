-- ==============================================================================
-- MIGRACIÓN ADITIVA BIOMETRÍA, ENTRENADOR Y APPLE HEALTH WEBHOOK: IRONSYNC (SUPABASE)
-- SOLO ADITIVA: No modifica ni altera ninguna tabla existente (routines, workout_logs, etc.)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.bevel_user_state (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    profile JSONB NOT NULL DEFAULT '{}'::jsonb,
    days JSONB NOT NULL DEFAULT '[]'::jsonb,
    coach_messages JSONB NOT NULL DEFAULT '[]'::jsonb,
    sources_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    garmin_api_key_enc TEXT,
    garmin_region TEXT NOT NULL DEFAULT 'global',
    apple_webhook_token_hash TEXT UNIQUE,
    apple_webhook_last_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.bevel_user_state
    ADD COLUMN IF NOT EXISTS apple_webhook_token_hash TEXT UNIQUE;

ALTER TABLE public.bevel_user_state
    ADD COLUMN IF NOT EXISTS apple_webhook_last_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_bevel_user_state_updated
    ON public.bevel_user_state (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_bevel_user_state_apple_token
    ON public.bevel_user_state (apple_webhook_token_hash)
    WHERE apple_webhook_token_hash IS NOT NULL;

ALTER TABLE public.bevel_user_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bevel_user_state_owner_only" ON public.bevel_user_state;

CREATE POLICY "bevel_user_state_owner_only"
ON public.bevel_user_state
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

-- Funciones RPC seguras para el webhook automático de Apple Health (acceso acotado únicamente por hash SHA-256)
CREATE OR REPLACE FUNCTION public.get_bevel_state_by_apple_token(p_token_hash TEXT)
RETURNS TABLE (
    user_id UUID,
    profile JSONB,
    days JSONB,
    sources_meta JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT b.user_id, b.profile, b.days, b.sources_meta
    FROM public.bevel_user_state b
    WHERE b.apple_webhook_token_hash IS NOT NULL
      AND b.apple_webhook_token_hash = p_token_hash
    LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_bevel_state_by_apple_token(
    p_token_hash TEXT,
    p_days JSONB,
    p_sources_meta JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.bevel_user_state
    SET
        days = COALESCE(p_days, '[]'::jsonb),
        sources_meta = COALESCE(p_sources_meta, '{}'::jsonb),
        apple_webhook_last_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE apple_webhook_token_hash IS NOT NULL
      AND apple_webhook_token_hash = p_token_hash;

    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.get_bevel_state_by_apple_token(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_bevel_state_by_apple_token(TEXT, JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_bevel_state_by_apple_token(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_bevel_state_by_apple_token(TEXT, JSONB, JSONB) TO anon, authenticated;

-- Endurecer función trigger interna para evitar invocación directa desde RPC
DO $$
BEGIN
    IF to_regprocedure('public.handle_new_user_profile()') IS NOT NULL THEN
        REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated;
    END IF;
END
$$;
