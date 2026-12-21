DELETE FROM "device_tokens" a USING "device_tokens" b WHERE a."id" < b."id" AND a."token" = b."token";--> statement-breakpoint
UPDATE "invitations" SET "email" = lower(btrim("email")) WHERE "email" <> lower(btrim("email"));--> statement-breakpoint
UPDATE "invitations" i SET "status" = 'revoked', "updated_at" = NOW() WHERE i."status" = 'pending' AND EXISTS (SELECT 1 FROM "invitations" newer WHERE newer."tenant_id" = i."tenant_id" AND lower(newer."email") = lower(i."email") AND newer."status" = 'pending' AND (newer."created_at" > i."created_at" OR (newer."created_at" = i."created_at" AND newer."id" > i."id")));--> statement-breakpoint
ALTER TABLE "device_tokens" DROP CONSTRAINT "device_tokens_user_token_unique";--> statement-breakpoint
DROP INDEX "users_pending_email_unique";--> statement-breakpoint
ALTER TABLE "files" ALTER COLUMN "file_size" SET DATA TYPE bigint;--> statement-breakpoint
CREATE INDEX "notification_batches_tenant_idx" ON "notification_batches" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invitations_pending_unique" ON "invitations" USING btree ("tenant_id",lower("email")) WHERE "invitations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "invitations_email_lower_idx" ON "invitations" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "users_password_reset_token_hash_idx" ON "users" USING btree ("password_reset_token_hash") WHERE "users"."password_reset_token_hash" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "users_email_verification_token_hash_idx" ON "users" USING btree ("email_verification_token_hash") WHERE "users"."email_verification_token_hash" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "users_email_change_token_hash_idx" ON "users" USING btree ("email_change_token_hash") WHERE "users"."email_change_token_hash" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "users_pending_email_unique" ON "users" USING btree (lower("pending_email")) WHERE "users"."pending_email" IS NOT NULL AND "users"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_token_unique" UNIQUE("token");--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_attempts_non_negative" CHECK ("outbox_events"."attempts" >= 0);--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_file_size_non_negative" CHECK ("files"."file_size" >= 0);--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_scan_attempts_non_negative" CHECK ("files"."scan_attempts" >= 0);--> statement-breakpoint
ALTER TABLE "notification_delivery_intents" ADD CONSTRAINT "notification_delivery_attempts_non_negative" CHECK ("notification_delivery_intents"."attempts" >= 0);--> statement-breakpoint
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_platform_valid" CHECK ("device_tokens"."platform" IN ('ios', 'android', 'web'));--> statement-breakpoint
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_provider_valid" CHECK ("device_tokens"."provider" IN ('expo'));--> statement-breakpoint
ALTER TABLE "dsr_requests" ADD CONSTRAINT "dsr_attempts_non_negative" CHECK ("dsr_requests"."attempts" >= 0);--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_email_normalized" CHECK ("invitations"."email" = lower(btrim("invitations"."email")));--> statement-breakpoint

-- Fix H-08: reject NULL retention periods and isolate GUC overrides to the function call frame.
CREATE OR REPLACE FUNCTION public.purge_audit_logs_older_than(days_to_keep INT) RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET app.system_scope = 'true'
SET app.audit_retention_purge = 'true'
AS $$
DECLARE
  total_deleted INT := 0;
  batch_deleted INT := 0;
  batch_limit INT := 1000;
  max_batches INT := 100;
  i INT := 0;
BEGIN
  IF days_to_keep IS NULL OR days_to_keep < 30 THEN
    RAISE EXCEPTION 'Retention period cannot be less than 30 days';
  END IF;

  WHILE i < max_batches LOOP
    DELETE FROM public.audit_logs
    WHERE id IN (
      SELECT id FROM public.audit_logs
      WHERE created_at < NOW() - make_interval(days => days_to_keep)
      ORDER BY created_at ASC
      LIMIT batch_limit
    );
    GET DIAGNOSTICS batch_deleted = ROW_COUNT;
    total_deleted := total_deleted + batch_deleted;
    IF batch_deleted < batch_limit THEN
      EXIT;
    END IF;
    i := i + 1;
  END LOOP;

  RETURN total_deleted;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.purge_audit_logs_older_than(INT) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.purge_audit_logs_older_than(INT) TO CURRENT_USER;--> statement-breakpoint

-- Fix C-06: split broad FOR ALL policies into command-specific RLS policies with role/scope checks.
DROP POLICY IF EXISTS tenant_isolation_organizations ON organizations;--> statement-breakpoint
CREATE POLICY organizations_select ON organizations
  FOR SELECT
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR id = NULLIF(current_setting('app.current_tenant', true), '')
    OR EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.tenant_id = organizations.id
        AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
    )
  );--> statement-breakpoint
CREATE POLICY organizations_insert ON organizations
  FOR INSERT
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      NULLIF(current_setting('app.current_user', true), '') IS NOT NULL
      AND created_by = NULLIF(current_setting('app.current_user', true), '')
    )
  );--> statement-breakpoint
CREATE POLICY organizations_update ON organizations
  FOR UPDATE
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = organizations.id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  )
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = organizations.id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  );--> statement-breakpoint
CREATE POLICY organizations_delete ON organizations
  FOR DELETE
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = organizations.id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role = 'owner'
      )
    )
  );--> statement-breakpoint

DROP POLICY IF EXISTS tenant_isolation_memberships ON memberships;--> statement-breakpoint
CREATE POLICY memberships_select ON memberships
  FOR SELECT
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
    OR user_id = NULLIF(current_setting('app.current_user', true), '')
  );--> statement-breakpoint
CREATE POLICY memberships_insert ON memberships
  FOR INSERT
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = memberships.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  );--> statement-breakpoint
CREATE POLICY memberships_update ON memberships
  FOR UPDATE
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = memberships.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  )
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = memberships.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  );--> statement-breakpoint
CREATE POLICY memberships_delete ON memberships
  FOR DELETE
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = memberships.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  );--> statement-breakpoint

DROP POLICY IF EXISTS tenant_isolation_invitations ON invitations;--> statement-breakpoint
CREATE POLICY invitations_select ON invitations
  FOR SELECT
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
    OR lower(btrim(email)) = lower(btrim(NULLIF(current_setting('app.current_user_email', true), '')))
  );--> statement-breakpoint
CREATE POLICY invitations_insert ON invitations
  FOR INSERT
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = invitations.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  );--> statement-breakpoint
CREATE POLICY invitations_update ON invitations
  FOR UPDATE
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = invitations.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  )
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = invitations.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  );--> statement-breakpoint
CREATE POLICY invitations_delete ON invitations
  FOR DELETE
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.tenant_id = invitations.tenant_id
          AND m.user_id = NULLIF(current_setting('app.current_user', true), '')
          AND m.role IN ('owner', 'admin')
      )
    )
  );--> statement-breakpoint

DROP POLICY IF EXISTS subject_isolation_dsr_requests ON dsr_requests;--> statement-breakpoint
CREATE POLICY dsr_requests_select ON dsr_requests
  FOR SELECT
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      subject_user_id = NULLIF(current_setting('app.current_user', true), '')
      AND (
        tenant_id IS NULL
        OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
        OR type = 'ORGANIZATION_ERASURE'
      )
    )
  );--> statement-breakpoint
CREATE POLICY dsr_requests_insert ON dsr_requests
  FOR INSERT
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      subject_user_id = NULLIF(current_setting('app.current_user', true), '')
      AND status = 'REQUESTED'
    )
  );--> statement-breakpoint
CREATE POLICY dsr_requests_update ON dsr_requests
  FOR UPDATE
  USING (current_setting('app.system_scope', true) = 'true')
  WITH CHECK (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint
CREATE POLICY dsr_requests_delete ON dsr_requests
  FOR DELETE
  USING (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint

DROP POLICY IF EXISTS subject_isolation_notifications ON notifications;--> statement-breakpoint
CREATE POLICY notifications_select ON notifications
  FOR SELECT
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      user_id = NULLIF(current_setting('app.current_user', true), '')
      AND (
        tenant_id IS NULL
        OR (current_setting('app.tenancy_mode', true) = 'single' AND tenant_id IS NULL)
        OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      )
    )
  );--> statement-breakpoint
CREATE POLICY notifications_insert ON notifications
  FOR INSERT
  WITH CHECK (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint
CREATE POLICY notifications_update ON notifications
  FOR UPDATE
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      user_id = NULLIF(current_setting('app.current_user', true), '')
      AND (
        tenant_id IS NULL
        OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      )
    )
  )
  WITH CHECK (
    current_setting('app.system_scope', true) = 'true'
    OR (
      user_id = NULLIF(current_setting('app.current_user', true), '')
      AND (
        tenant_id IS NULL
        OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      )
    )
  );--> statement-breakpoint
CREATE POLICY notifications_delete ON notifications
  FOR DELETE
  USING (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint

DROP POLICY IF EXISTS subject_isolation_notification_delivery ON notification_delivery_intents;--> statement-breakpoint
CREATE POLICY notification_delivery_select ON notification_delivery_intents
  FOR SELECT
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      user_id = NULLIF(current_setting('app.current_user', true), '')
      AND (
        tenant_id IS NULL
        OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      )
    )
  );--> statement-breakpoint
CREATE POLICY notification_delivery_insert ON notification_delivery_intents
  FOR INSERT
  WITH CHECK (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint
CREATE POLICY notification_delivery_update ON notification_delivery_intents
  FOR UPDATE
  USING (current_setting('app.system_scope', true) = 'true')
  WITH CHECK (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint
CREATE POLICY notification_delivery_delete ON notification_delivery_intents
  FOR DELETE
  USING (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint

DROP POLICY IF EXISTS subject_isolation_notification_batches ON notification_batches;--> statement-breakpoint
CREATE POLICY notification_batches_select ON notification_batches
  FOR SELECT
  USING (
    current_setting('app.system_scope', true) = 'true'
    OR (
      user_id = NULLIF(current_setting('app.current_user', true), '')
      AND (
        tenant_id IS NULL
        OR tenant_id = NULLIF(current_setting('app.current_tenant', true), '')
      )
    )
  );--> statement-breakpoint
CREATE POLICY notification_batches_insert ON notification_batches
  FOR INSERT
  WITH CHECK (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint
CREATE POLICY notification_batches_update ON notification_batches
  FOR UPDATE
  USING (current_setting('app.system_scope', true) = 'true')
  WITH CHECK (current_setting('app.system_scope', true) = 'true');--> statement-breakpoint
CREATE POLICY notification_batches_delete ON notification_batches
  FOR DELETE
  USING (current_setting('app.system_scope', true) = 'true');
