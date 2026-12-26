BEGIN;
-- Settings bridge (D19): app_runtime reads only what the public apps need, never contact addresses or partner links.
-- platform_disabled_features() stays for app versions still running during a rollout.
CREATE FUNCTION public.platform_runtime_settings()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce(jsonb_object_agg(s.key, s.value), '{}'::jsonb) FROM public."PlatformSetting" s
    WHERE s.key IN ('features.disabled', 'cms.maintenance', 'site.defaults')
$$;
REVOKE ALL ON FUNCTION public.platform_runtime_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.platform_runtime_settings() TO app_runtime;
-- PostgreSQL requires CREATE on the schema for an ownership transfer; revoke it in this transaction.
GRANT CREATE ON SCHEMA public TO app_platform;
ALTER FUNCTION public.platform_runtime_settings() OWNER TO app_platform;
REVOKE CREATE ON SCHEMA public FROM app_platform;
COMMIT;
