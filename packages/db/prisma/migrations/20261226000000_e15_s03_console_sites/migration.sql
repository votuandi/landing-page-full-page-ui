-- Set only on a former platform subdomain: it keeps redirecting (308) until this time, then the worker releases it.
ALTER TABLE "Domain" ADD COLUMN "redirectUntil" TIMESTAMP(3);
CREATE INDEX "Domain_redirectUntil_idx" ON "Domain"("redirectUntil");
-- The console reads the audit log across tenants, newest first.
CREATE INDEX "AuditLog_createdAt_id_idx" ON "AuditLog"("createdAt", "id");
