-- ==============================================================================
-- JUMBLE SALE — COMPLETE AUTOMATION SUITE (SAFE & IDEMPOTENT)
-- Never drops any table. Never deletes any user data.
-- Includes:
--   1. Auto-Expiry & Scheduled Deal Activation (process_deal_lifecycle)
--   2. Expiring Saved Deals Reminder (check_expiring_saved_deals)
--   3. Auto-Approve Trigger for Verified Brands (strict quality & spam checks)
--   4. New Deal Follower Notification Trigger (fires on INSERT & UPDATE)
--   5. Auto-Embedding Queue Table & Trigger for AI Recommendations & Bhai
--   6. pg_cron Schedules (safely skipped if extension is not enabled yet)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. SAFE HELPER COLUMNS & EMBEDDING QUEUE TABLE
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS notifications_enabled BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS original_price NUMERIC(10, 2);

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS discount_price NUMERIC(10, 2);

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS buy_url TEXT;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS website_url TEXT;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS promo_code TEXT;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS banner_url TEXT;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS auto_approved BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.deals
  ADD COLUMN IF NOT EXISTS moderation_note TEXT;

-- Permissive RLS policies on deals, brands & follows for live cross-device sync
ALTER TABLE public.deals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read active deals" ON public.deals;
CREATE POLICY "Public read active deals" ON public.deals FOR SELECT USING (true);
DROP POLICY IF EXISTS "Anyone can insert deals" ON public.deals;
CREATE POLICY "Anyone can insert deals" ON public.deals FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Anyone can update deals" ON public.deals;
CREATE POLICY "Anyone can update deals" ON public.deals FOR UPDATE USING (true);
DROP POLICY IF EXISTS "Anyone can delete deals" ON public.deals;
CREATE POLICY "Anyone can delete deals" ON public.deals FOR DELETE USING (true);

ALTER TABLE public.brands ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read brands" ON public.brands;
CREATE POLICY "Public read brands" ON public.brands FOR SELECT USING (true);
DROP POLICY IF EXISTS "Anyone can insert brands" ON public.brands;
CREATE POLICY "Anyone can insert brands" ON public.brands FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Anyone can update brands" ON public.brands;
CREATE POLICY "Anyone can update brands" ON public.brands FOR UPDATE USING (true);

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read follows" ON public.follows;
CREATE POLICY "Public read follows" ON public.follows FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public insert follows" ON public.follows;
CREATE POLICY "Public insert follows" ON public.follows FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Public delete follows" ON public.follows;
CREATE POLICY "Public delete follows" ON public.follows FOR DELETE USING (true);

CREATE TABLE IF NOT EXISTS public.deal_embedding_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id UUID NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.deal_embedding_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read embedding queue" ON public.deal_embedding_queue;
CREATE POLICY "Public read embedding queue" ON public.deal_embedding_queue FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public insert embedding queue" ON public.deal_embedding_queue;
CREATE POLICY "Public insert embedding queue" ON public.deal_embedding_queue FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Public update embedding queue" ON public.deal_embedding_queue;
CREATE POLICY "Public update embedding queue" ON public.deal_embedding_queue FOR UPDATE USING (true);

-- Ensure notifications table allows live cross-device sync
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read notifications" ON public.notifications;
CREATE POLICY "Public read notifications" ON public.notifications FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public insert notifications" ON public.notifications;
CREATE POLICY "Public insert notifications" ON public.notifications FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Public update notifications" ON public.notifications;
CREATE POLICY "Public update notifications" ON public.notifications FOR UPDATE USING (true);

-- ------------------------------------------------------------------------------
-- 2. AUTO-EXPIRY & SCHEDULED LIFECYCLE FUNCTION
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_deal_lifecycle()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_expired_count INT := 0;
  v_activated_count INT := 0;
BEGIN
  -- A. Expire active deals whose end_date has passed
  WITH expired_rows AS (
    UPDATE public.deals
    SET status = 'expired',
        updated_at = NOW()
    WHERE status = 'active'
      AND end_date < NOW()
    RETURNING id
  )
  SELECT COUNT(*) INTO v_expired_count FROM expired_rows;

  -- B. Auto-activate safe, scheduled pending deals from verified active brands
  WITH activated_rows AS (
    UPDATE public.deals d
    SET status = 'active',
        auto_approved = true,
        moderation_note = 'Auto-activated on scheduled start_date',
        updated_at = NOW()
    WHERE d.status = 'pending'
      AND d.start_date <= NOW()
      AND d.end_date > NOW()
      AND d.discount_pct BETWEEN 5 AND 80
      AND char_length(trim(COALESCE(d.title, ''))) >= 5
      AND char_length(trim(COALESCE(d.description, ''))) >= 10
      AND COALESCE(cardinality(d.image_urls), 0) >= 1
      AND (
        NULLIF(to_jsonb(d)->>'original_price', '') IS NULL
        OR NULLIF(to_jsonb(d)->>'discount_price', '') IS NULL
        OR (
          (to_jsonb(d)->>'original_price')::NUMERIC > 0
          AND (to_jsonb(d)->>'discount_price')::NUMERIC > 0
          AND (to_jsonb(d)->>'original_price')::NUMERIC > (to_jsonb(d)->>'discount_price')::NUMERIC
        )
      )
      AND NOT (lower(d.title || ' ' || d.description) ~ '(scam|fake money|free money|asdfgh|lorem ipsum)')
      AND EXISTS (
        SELECT 1 FROM public.brands b
        WHERE b.id = d.brand_id
          AND b.status = 'active'
          AND b.is_verified = true
      )
    RETURNING d.id
  )
  SELECT COUNT(*) INTO v_activated_count FROM activated_rows;

  RETURN jsonb_build_object(
    'success', true,
    'expired_deals', v_expired_count,
    'activated_deals', v_activated_count,
    'timestamp', NOW()
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 3. CHECK EXPIRING SAVED DEALS (< 24 HOURS LEFT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_expiring_saved_deals()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_notifs_sent INT := 0;
BEGIN
  WITH expiring AS (
    SELECT
      sd.user_id,
      d.id AS deal_id,
      d.title AS deal_title
    FROM public.saved_deals sd
    JOIN public.deals d ON d.id = sd.deal_id
    JOIN public.profiles p ON p.id = sd.user_id
    WHERE d.status = 'active'
      AND d.end_date > NOW()
      AND d.end_date <= (NOW() + INTERVAL '24 hours')
      AND COALESCE(p.is_active, true) = true
      AND COALESCE(p.notifications_enabled, true) = true
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.user_id = sd.user_id
          AND n.deal_id = d.id
          AND n.title LIKE '%Expiring Soon%'
          AND n.created_at >= (NOW() - INTERVAL '24 hours')
      )
  ),
  inserted_notifs AS (
    INSERT INTO public.notifications (user_id, title, body, deal_id)
    SELECT
      user_id,
      'Deal Expiring Soon!',
      'Hurry! Your saved deal "' || deal_title || '" expires in less than 24 hours.',
      deal_id
    FROM expiring
    RETURNING id
  )
  SELECT COUNT(*) INTO v_notifs_sent FROM inserted_notifs;

  RETURN jsonb_build_object(
    'success', true,
    'expiring_notifications_sent', v_notifs_sent,
    'timestamp', NOW()
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. AUTO-APPROVE TRUSTED VERIFIED BRAND DEALS (BEFORE INSERT OR UPDATE)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_auto_approve_deal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_brand_verified BOOLEAN := false;
  v_text TEXT;
  v_json JSONB;
  v_orig NUMERIC;
  v_disc NUMERIC;
BEGIN
  -- Only evaluate deals submitted as pending
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  -- Check brand is active and verified
  SELECT EXISTS (
    SELECT 1 FROM public.brands b
    WHERE b.id = NEW.brand_id
      AND b.status = 'active'
      AND b.is_verified = true
  ) INTO v_brand_verified;

  IF NOT v_brand_verified THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Queued for Admin: brand not yet verified/active';
    RETURN NEW;
  END IF;

  -- Guard dates
  IF NEW.end_date <= NOW() OR NEW.end_date <= NEW.start_date THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Queued for Admin: invalid start/end dates';
    RETURN NEW;
  END IF;

  -- Guard discount range (5% - 80% auto-approves; higher goes to Admin review)
  IF NEW.discount_pct < 5 OR NEW.discount_pct > 80 THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Queued for Admin: extreme discount requires manual review';
    RETURN NEW;
  END IF;

  -- Guard title & description quality
  IF char_length(trim(COALESCE(NEW.title, ''))) < 5
     OR char_length(trim(COALESCE(NEW.description, ''))) < 10 THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Queued for Admin: title or description too short';
    RETURN NEW;
  END IF;

  -- Guard spam/placeholder keywords
  v_text := lower(COALESCE(NEW.title, '') || ' ' || COALESCE(NEW.description, ''));
  IF v_text ~ '(scam|fake money|free money|asdfgh|lorem ipsum)' THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Queued for Admin: flagged content keywords';
    RETURN NEW;
  END IF;

  -- Guard cover image presence
  IF COALESCE(cardinality(NEW.image_urls), 0) < 1 THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Queued for Admin: missing cover image';
    RETURN NEW;
  END IF;

  -- Guard pricing consistency safely via jsonb (works with any column setup)
  v_json := to_jsonb(NEW);
  IF (v_json ? 'original_price') AND (v_json ? 'discount_price')
     AND NULLIF(v_json->>'original_price', '') IS NOT NULL
     AND NULLIF(v_json->>'discount_price', '') IS NOT NULL THEN
    v_orig := (v_json->>'original_price')::NUMERIC;
    v_disc := (v_json->>'discount_price')::NUMERIC;
    IF v_orig <= 0 OR v_disc <= 0 OR v_disc >= v_orig THEN
      NEW.auto_approved := false;
      NEW.moderation_note := 'Queued for Admin: invalid original/discount price ratio';
      RETURN NEW;
    END IF;
  END IF;

  -- Auto-approve immediately if start_date has already started
  IF NEW.start_date <= NOW() THEN
    NEW.status := 'active';
    NEW.auto_approved := true;
    NEW.rejection_reason := NULL;
    NEW.moderation_note := 'Auto-approved (verified brand + quality checks passed)';
  ELSE
    NEW.auto_approved := false;
    NEW.moderation_note := 'Verified & scheduled — will auto-activate on start_date';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_approve_verified_deal ON public.deals;
CREATE TRIGGER trg_auto_approve_verified_deal
  BEFORE INSERT OR UPDATE OF status, title, description, discount_pct, image_urls, start_date, end_date
  ON public.deals
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_auto_approve_deal();

-- ------------------------------------------------------------------------------
-- 5. NEW DEAL FOLLOWER NOTIFICATION TRIGGER (INSERT OR UPDATE -> ACTIVE)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_brand_followers_on_deal_approval(p_deal_id UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_brand_id UUID;
  v_brand_name TEXT;
  v_deal_title TEXT;
  v_discount NUMERIC;
  v_notifs_count INT := 0;
BEGIN
  SELECT brand_id, title, discount_pct INTO v_brand_id, v_deal_title, v_discount
  FROM public.deals
  WHERE id = p_deal_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  SELECT name INTO v_brand_name
  FROM public.brands
  WHERE id = v_brand_id;

  WITH followers_notified AS (
    INSERT INTO public.notifications (user_id, title, body, deal_id)
    SELECT
      f.user_id,
      'New Deal from ' || COALESCE(v_brand_name, 'Brand') || ' (' || ROUND(COALESCE(v_discount, 0)) || '% OFF)',
      COALESCE(v_brand_name, 'A followed brand') || ' just posted: "' || v_deal_title || '". Tap to view!',
      p_deal_id
    FROM public.follows f
    JOIN public.profiles p ON p.id = f.user_id
    WHERE f.brand_id = v_brand_id
      AND COALESCE(p.is_active, true) = true
      AND COALESCE(p.notifications_enabled, true) = true
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.user_id = f.user_id
          AND n.deal_id = p_deal_id
      )
    RETURNING id
  )
  SELECT COUNT(*) INTO v_notifs_count FROM followers_notified;

  RETURN v_notifs_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.trigger_deal_approved_notify_followers()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    PERFORM public.notify_brand_followers_on_deal_approval(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_followers_on_deal_approval ON public.deals;
CREATE TRIGGER trg_notify_followers_on_deal_approval
  AFTER INSERT OR UPDATE OF status ON public.deals
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_deal_approved_notify_followers();

-- ------------------------------------------------------------------------------
-- 6. AUTO-EMBEDDING QUEUE TRIGGER (AI INDEXING FOR RECOMMENDATIONS & BHAI)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_queue_deal_embedding()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_json JSONB;
  v_needs_embed BOOLEAN := false;
BEGIN
  IF NEW.status <> 'active' THEN
    RETURN NEW;
  END IF;

  v_json := to_jsonb(NEW);

  IF TG_OP = 'INSERT' THEN
    v_needs_embed := true;
  ELSIF OLD.status IS DISTINCT FROM 'active'
     OR OLD.title IS DISTINCT FROM NEW.title
     OR OLD.description IS DISTINCT FROM NEW.description THEN
    v_needs_embed := true;
  ELSIF (v_json ? 'embedding') AND (v_json->>'embedding') IS NULL THEN
    v_needs_embed := true;
  END IF;

  IF v_needs_embed THEN
    INSERT INTO public.deal_embedding_queue (deal_id, status, updated_at)
    VALUES (NEW.id, 'pending', NOW())
    ON CONFLICT (deal_id) DO UPDATE SET
      status = 'pending',
      updated_at = NOW();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_queue_deal_embedding ON public.deals;
CREATE TRIGGER trg_queue_deal_embedding
  AFTER INSERT OR UPDATE OF status, title, description ON public.deals
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_queue_deal_embedding();

-- Backfill existing active deals into embedding queue safely
INSERT INTO public.deal_embedding_queue (deal_id, status, updated_at)
SELECT id, 'pending', NOW()
FROM public.deals
WHERE status = 'active'
ON CONFLICT (deal_id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 7. SAFE PG_CRON SCHEDULES (AUTO-EXPIRY + EXPIRING ALERTS)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'deal-lifecycle-job') THEN
      PERFORM cron.unschedule('deal-lifecycle-job');
    END IF;
    PERFORM cron.schedule('deal-lifecycle-job', '*/15 * * * *', 'SELECT public.process_deal_lifecycle()');

    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expiring-saved-deals-job') THEN
      PERFORM cron.unschedule('expiring-saved-deals-job');
    END IF;
    PERFORM cron.schedule('expiring-saved-deals-job', '0 * * * *', 'SELECT public.check_expiring_saved_deals()');
  ELSE
    RAISE NOTICE 'pg_cron extension not enabled — enable it in Supabase Dashboard > Database > Extensions to activate automatic cron schedules.';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipping pg_cron scheduling: %', SQLERRM;
END $$;

-- Run one safe pass immediately to expire any overdue deals right now
GRANT EXECUTE ON FUNCTION public.process_deal_lifecycle() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_expiring_saved_deals() TO anon, authenticated, service_role;
SELECT public.process_deal_lifecycle();
