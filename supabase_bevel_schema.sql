-- ==============================================================================
-- MIGRACIÓN ADITIVA BEVEL PANEL MULTIUSUARIO: IRONSYNC (SUPABASE)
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
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bevel_user_state_updated
    ON public.bevel_user_state (updated_at DESC);

ALTER TABLE public.bevel_user_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bevel_user_state_owner_only" ON public.bevel_user_state;

CREATE POLICY "bevel_user_state_owner_only"
ON public.bevel_user_state
FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);
