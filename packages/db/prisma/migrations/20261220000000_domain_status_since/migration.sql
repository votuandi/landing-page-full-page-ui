BEGIN;
ALTER TABLE public."Domain" ADD COLUMN "statusSince" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE FUNCTION public.domain_status_since() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW."statusSince" := CASE WHEN NEW.status <> OLD.status
    THEN clock_timestamp() AT TIME ZONE 'UTC' ELSE OLD."statusSince" END;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.domain_status_since() FROM PUBLIC;

GRANT CREATE ON SCHEMA public TO app_platform;
SET LOCAL ROLE app_platform;
-- Last update is a conservative lower bound on time spent in the current state.
UPDATE public."Domain" SET "statusSince" = "updatedAt";
DROP FUNCTION public.resolve_tenant_host(text);
CREATE FUNCTION public.resolve_tenant_host(hostname text)
RETURNS TABLE (hostname text, "tenantId" uuid, "siteId" uuid, status public."DomainStatus", "isPrimary" boolean,
  "tenantStatus" public."TenantStatus", "primaryHost" text, "statusSince" double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT d.hostname,d."tenantId",d."siteId",d.status,d."isPrimary",t.status,
    (SELECT p.hostname FROM public."Domain" p WHERE p."tenantId"=d."tenantId" AND p."siteId"=d."siteId"
     AND p."isPrimary" AND p.status IN ('verified','active') ORDER BY p.hostname LIMIT 1),
    (EXTRACT(epoch FROM d."statusSince") * 1000)::double precision
  FROM public."Domain" d JOIN public."Tenant" t ON t.id=d."tenantId" WHERE d.hostname=$1
$$;
REVOKE ALL ON FUNCTION public.resolve_tenant_host(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_tenant_host(text) TO app_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM app_platform;

CREATE TRIGGER domain_status_since BEFORE UPDATE ON public."Domain"
FOR EACH ROW EXECUTE FUNCTION public.domain_status_since();
COMMIT;
