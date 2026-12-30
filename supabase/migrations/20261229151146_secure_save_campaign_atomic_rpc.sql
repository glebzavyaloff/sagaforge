ALTER FUNCTION public.save_campaign_atomic(uuid, text, text, jsonb, jsonb, jsonb)
  SET search_path = pg_catalog, public, pg_temp;

REVOKE ALL ON FUNCTION public.save_campaign_atomic(uuid, text, text, jsonb, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_campaign_atomic(uuid, text, text, jsonb, jsonb, jsonb)
  TO service_role;
