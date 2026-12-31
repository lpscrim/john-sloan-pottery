-- Run in Supabase -> SQL Editor. Safe to run twice; changes permissions only, not data.
-- The browser only uses Supabase for admin login. All data access goes through the
-- server with the service-role key, which bypasses RLS, so the public (anon) and
-- logged-in (authenticated) roles need no access to these tables or functions.
-- (admin_otp is locked down in add-admin-otp.sql.)

BEGIN;

ALTER TABLE public.products       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.about_content  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_tracking ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.glazes         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mug_shapes     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mug_sizes      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.products, public.settings, public.about_content, public.order_tracking,
              public.glazes, public.mug_shapes, public.mug_sizes
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.products, public.settings, public.about_content, public.order_tracking,
     public.glazes, public.mug_shapes, public.mug_sizes
  TO service_role;

-- Postgres lets everyone run new functions by default
REVOKE EXECUTE ON FUNCTION public.reserve_stock(jsonb), public.restore_stock(jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_stock(jsonb), public.restore_stock(jsonb)
  TO service_role;

COMMIT;

-- Check: public_access should be false on every row
SELECT c.relname::text AS name,
       has_table_privilege('anon', c.oid, 'SELECT')
         OR has_table_privilege('anon', c.oid, 'INSERT')
         OR has_table_privilege('anon', c.oid, 'UPDATE')
         OR has_table_privilege('anon', c.oid, 'DELETE') AS public_access
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
UNION ALL
SELECT p.proname::text, has_function_privilege('anon', p.oid, 'EXECUTE')
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
ORDER BY 1;
