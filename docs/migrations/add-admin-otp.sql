-- Run in Supabase -> SQL Editor BEFORE deploying the code that uses it.
-- Holds the pending admin sign-in code, so tries are counted on the server.
-- Only adds new objects; safe to run twice.

BEGIN;

CREATE TABLE IF NOT EXISTS public.admin_otp (
  email             text PRIMARY KEY,
  code_hash         text,                 -- null once used or after too many tries
  expires_at        timestamptz NOT NULL,
  attempts          integer NOT NULL DEFAULT 0,
  codes_sent        integer NOT NULL DEFAULT 1,
  window_started_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_otp ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_otp FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_otp TO service_role;

-- Stores a new code (valid 10 minutes), replacing any earlier one.
-- Returns false once 5 codes have been requested within an hour.
CREATE OR REPLACE FUNCTION public.issue_admin_otp(p_email text, p_code_hash text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  INSERT INTO public.admin_otp AS o (email, code_hash, expires_at)
  VALUES (lower(p_email), p_code_hash, now() + interval '10 minutes')
  ON CONFLICT (email) DO UPDATE SET
    code_hash  = excluded.code_hash,
    expires_at = excluded.expires_at,
    attempts   = 0,
    codes_sent = CASE WHEN o.window_started_at <= now() - interval '1 hour'
                      THEN 1 ELSE o.codes_sent + 1 END,
    window_started_at = CASE WHEN o.window_started_at <= now() - interval '1 hour'
                             THEN now() ELSE o.window_started_at END
  WHERE o.codes_sent < 5 OR o.window_started_at <= now() - interval '1 hour';
  RETURN FOUND;
END;
$$;

-- Checks a code and counts the try. The row is locked, so simultaneous guesses are
-- counted one at a time. Returns the tries left after a wrong code (0 = code cancelled),
-- -1 if there is no usable code, or 100 if the code is correct (it can't be used again).
CREATE OR REPLACE FUNCTION public.check_admin_otp(p_email text, p_code_hash text)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  pending public.admin_otp%ROWTYPE;
BEGIN
  SELECT * INTO pending FROM public.admin_otp WHERE email = lower(p_email) FOR UPDATE;

  IF NOT FOUND OR pending.code_hash IS NULL OR pending.expires_at <= now() THEN
    RETURN -1;
  END IF;

  IF pending.code_hash = p_code_hash THEN
    DELETE FROM public.admin_otp WHERE email = pending.email;
    RETURN 100;
  END IF;

  UPDATE public.admin_otp
  SET attempts  = pending.attempts + 1,
      code_hash = CASE WHEN pending.attempts + 1 >= 5 THEN NULL ELSE pending.code_hash END
  WHERE email = pending.email;
  RETURN greatest(5 - (pending.attempts + 1), 0);
END;
$$;

-- Postgres lets everyone run new functions by default
REVOKE EXECUTE ON FUNCTION public.issue_admin_otp(text, text), public.check_admin_otp(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_admin_otp(text, text), public.check_admin_otp(text, text)
  TO service_role;

COMMIT;

-- Check: rowsecurity should be true
SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'admin_otp';
