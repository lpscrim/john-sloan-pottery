-- Run in Supabase -> SQL Editor BEFORE deploying the code that uses it.
-- Makes sure a cancelled checkout only ever puts its stock back once, even if
-- Stripe sends the same notification again.
-- Only adds new objects; safe to run twice.

BEGIN;

CREATE TABLE IF NOT EXISTS public.stock_restores (
  payment_intent_id text PRIMARY KEY,
  restored_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.stock_restores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_restores FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.stock_restores TO service_role;

-- Returns true if this call restored the stock, false if it had already been restored.
-- The record and the stock change are saved together, so a failure can safely be retried.
CREATE OR REPLACE FUNCTION public.restore_stock_once(p_payment_intent_id text, p_items jsonb)
RETURNS boolean
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  INSERT INTO public.stock_restores (payment_intent_id)
  VALUES (p_payment_intent_id)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.products AS p
  SET stock_level = p.stock_level + i.qty
  FROM (
    SELECT value->>'stripe_price_id' AS price_id, sum((value->>'qty')::integer)::integer AS qty
    FROM jsonb_array_elements(p_items)
    GROUP BY 1
  ) AS i
  WHERE p.stripe_price_id = i.price_id;

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.restore_stock_once(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_stock_once(text, jsonb) TO service_role;

COMMIT;

-- Check: should return one row, with rls_on = true and public_can_run = false
SELECT c.relrowsecurity AS rls_on,
       has_function_privilege('anon', 'public.restore_stock_once(text, jsonb)', 'EXECUTE') AS public_can_run
FROM pg_class c WHERE c.oid = 'public.stock_restores'::regclass;
