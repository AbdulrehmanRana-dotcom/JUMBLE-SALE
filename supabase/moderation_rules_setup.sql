-- ==============================================================================
-- JUMBLE SALE — DYNAMIC ADMIN MODERATION & AUTO-APPROVE RULES
-- Safe & Idempotent: Never drops tables, never deletes existing user data.
--
-- Behavior:
--   • Banned words OR duplicate title (repetition) -> AUTO-REJECTED immediately
--     + automatic notification sent to the brand owner with rejection reason.
--   • Incomplete info (short title/desc, missing cover photo, missing online
--     buy_url, missing in-store city, bad price ratio), discount/duration out
--     of range, daily brand limit exceeded, unverified brand, or Auto-Approve
--     OFF -> queued as `pending` in Admin Deals Queue with exact reason chip.
--   • All checks passed -> AUTO-APPROVED (`active`) immediately (or scheduled
--     if start_date is in the future), triggering follower alerts & AI queue.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. ENSURE HELPER COLUMNS EXIST ON DEALS
-- ------------------------------------------------------------------------------
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS auto_approved BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS moderation_note TEXT;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS original_price NUMERIC(10, 2);
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS discount_price NUMERIC(10, 2);
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS buy_url TEXT;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS website_url TEXT;

-- ------------------------------------------------------------------------------
-- 2. DYNAMIC MODERATION SETTINGS TABLE (SINGLETON ROW id = 1)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.moderation_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  auto_approve_enabled BOOLEAN NOT NULL DEFAULT true,
  min_discount_pct NUMERIC(5, 2) NOT NULL DEFAULT 10,
  max_discount_pct NUMERIC(5, 2) NOT NULL DEFAULT 80,
  min_title_length INT NOT NULL DEFAULT 10,
  min_description_length INT NOT NULL DEFAULT 40,
  require_cover_photo BOOLEAN NOT NULL DEFAULT true,
  min_duration_days INT NOT NULL DEFAULT 1,
  max_duration_days INT NOT NULL DEFAULT 60,
  max_deals_per_brand_per_day INT NOT NULL DEFAULT 5,
  block_duplicates BOOLEAN NOT NULL DEFAULT true,
  duplicate_window_days INT NOT NULL DEFAULT 7,
  require_buy_link_online BOOLEAN NOT NULL DEFAULT true,
  require_city_in_store BOOLEAN NOT NULL DEFAULT true,
  banned_words TEXT[] NOT NULL DEFAULT ARRAY[
    'scam',
    'fake money',
    'free money',
    'asdfgh',
    'lorem ipsum'
  ]::TEXT[],
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.moderation_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.moderation_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read moderation_settings" ON public.moderation_settings;
CREATE POLICY "Public read moderation_settings" ON public.moderation_settings
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public insert moderation_settings" ON public.moderation_settings;
CREATE POLICY "Public insert moderation_settings" ON public.moderation_settings
  FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Public update moderation_settings" ON public.moderation_settings;
CREATE POLICY "Public update moderation_settings" ON public.moderation_settings
  FOR UPDATE USING (true);

-- ------------------------------------------------------------------------------
-- 3. DYNAMIC AUTO-APPROVE / AUTO-REJECT TRIGGER FUNCTION
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_auto_approve_deal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_s public.moderation_settings%ROWTYPE;
  v_brand_verified BOOLEAN := false;
  v_title_clean TEXT;
  v_desc_clean TEXT;
  v_combined TEXT;
  v_norm_title TEXT;
  v_word TEXT;
  v_dup_exists BOOLEAN := false;
  v_today_count INT := 0;
  v_duration_days NUMERIC := 0;
  v_buy_link TEXT;
  v_city TEXT;
  v_json JSONB;
  v_orig NUMERIC;
  v_disc NUMERIC;
BEGIN
  -- Manual Admin approve/reject or already-active/expired updates bypass this trigger
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  -- Load live rules from moderation_settings (fallback safely to defaults)
  SELECT * INTO v_s FROM public.moderation_settings WHERE id = 1;
  IF NOT FOUND THEN
    v_s.auto_approve_enabled := true;
    v_s.min_discount_pct := 10;
    v_s.max_discount_pct := 80;
    v_s.min_title_length := 10;
    v_s.min_description_length := 40;
    v_s.require_cover_photo := true;
    v_s.min_duration_days := 1;
    v_s.max_duration_days := 60;
    v_s.max_deals_per_brand_per_day := 5;
    v_s.block_duplicates := true;
    v_s.duplicate_window_days := 7;
    v_s.require_buy_link_online := true;
    v_s.require_city_in_store := true;
    v_s.banned_words := ARRAY['scam', 'fake money', 'free money', 'asdfgh', 'lorem ipsum']::TEXT[];
  END IF;

  v_title_clean := trim(COALESCE(NEW.title, ''));
  v_desc_clean := trim(COALESCE(NEW.description, ''));
  v_combined := lower(v_title_clean || ' ' || v_desc_clean);
  v_norm_title := regexp_replace(lower(v_title_clean), '\s+', ' ', 'g');
  v_json := to_jsonb(NEW);

  -- ── A. IMMEDIATE AUTO-REJECT: BANNED WORDS ──────────────────────────────────
  IF v_s.banned_words IS NOT NULL AND array_length(v_s.banned_words, 1) > 0 THEN
    FOREACH v_word IN ARRAY v_s.banned_words LOOP
      v_word := lower(trim(COALESCE(v_word, '')));
      IF char_length(v_word) >= 2 AND position(v_word IN v_combined) > 0 THEN
        NEW.status := 'rejected';
        NEW.auto_approved := false;
        NEW.rejection_reason := 'Auto-rejected: Your deal contains a banned word ("' || v_word || '"). Please remove it and resubmit.';
        NEW.moderation_note := 'Auto-rejected: banned word "' || v_word || '"';
        RETURN NEW;
      END IF;
    END LOOP;
  END IF;

  -- ── B. IMMEDIATE AUTO-REJECT: DUPLICATE / REPETITION ────────────────────────
  IF v_s.block_duplicates AND char_length(v_norm_title) > 0 THEN
    SELECT EXISTS (
      SELECT 1 FROM public.deals d
      WHERE d.brand_id = NEW.brand_id
        AND d.id IS DISTINCT FROM NEW.id
        AND d.status IN ('active', 'pending')
        AND regexp_replace(lower(trim(COALESCE(d.title, ''))), '\s+', ' ', 'g') = v_norm_title
        AND d.created_at >= (NOW() - (GREATEST(v_s.duplicate_window_days, 1) || ' days')::INTERVAL)
    ) INTO v_dup_exists;

    IF v_dup_exists THEN
      NEW.status := 'rejected';
      NEW.auto_approved := false;
      NEW.rejection_reason := 'Auto-rejected: Duplicate deal detected. You already posted a deal with this title in the last ' || GREATEST(v_s.duplicate_window_days, 1) || ' days.';
      NEW.moderation_note := 'Auto-rejected: duplicate title (last ' || GREATEST(v_s.duplicate_window_days, 1) || ' days)';
      RETURN NEW;
    END IF;
  END IF;

  -- ── C. MASTER SWITCH CHECK ──────────────────────────────────────────────────
  IF NOT v_s.auto_approve_enabled THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Queued for Admin: auto-approve is turned OFF';
    RETURN NEW;
  END IF;

  -- ── D. VERIFIED BRAND CHECK ─────────────────────────────────────────────────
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

  -- ── E. TITLE & DESCRIPTION MINIMUM LENGTH ───────────────────────────────────
  IF char_length(v_title_clean) < v_s.min_title_length THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Incomplete: title too short (' || char_length(v_title_clean) || '/' || v_s.min_title_length || ' chars)';
    RETURN NEW;
  END IF;

  IF char_length(v_desc_clean) < v_s.min_description_length THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Incomplete: description too short (' || char_length(v_desc_clean) || '/' || v_s.min_description_length || ' chars)';
    RETURN NEW;
  END IF;

  -- ── F. COVER PHOTO REQUIRED ─────────────────────────────────────────────────
  IF v_s.require_cover_photo AND COALESCE(cardinality(NEW.image_urls), 0) < 1 THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Incomplete: cover photo missing';
    RETURN NEW;
  END IF;

  -- ── G. ONLINE BUY LINK / IN-STORE CITY REQUIRED ─────────────────────────────
  v_buy_link := trim(COALESCE(NULLIF(v_json->>'buy_url', ''), NULLIF(v_json->>'website_url', ''), ''));
  IF v_s.require_buy_link_online AND COALESCE(NEW.deal_type::TEXT, 'online') = 'online' THEN
    IF char_length(v_buy_link) < 5 OR NOT (v_buy_link ~* '^(https?://)?[a-z0-9.-]+\.[a-z]{2,}') THEN
      NEW.auto_approved := false;
      NEW.moderation_note := 'Incomplete: valid website/buy link missing for online deal';
      RETURN NEW;
    END IF;
  END IF;

  v_city := trim(COALESCE(NEW.city, ''));
  IF v_s.require_city_in_store AND COALESCE(NEW.deal_type::TEXT, 'online') = 'in_store' THEN
    IF char_length(v_city) < 2 THEN
      NEW.auto_approved := false;
      NEW.moderation_note := 'Incomplete: city missing for in-store deal';
      RETURN NEW;
    END IF;
  END IF;

  -- ── H. DISCOUNT RANGE CHECK ─────────────────────────────────────────────────
  IF NEW.discount_pct < v_s.min_discount_pct OR NEW.discount_pct > v_s.max_discount_pct THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Discount ' || ROUND(NEW.discount_pct) || '% outside allowed range (' || ROUND(v_s.min_discount_pct) || '%-' || ROUND(v_s.max_discount_pct) || '%)';
    RETURN NEW;
  END IF;

  -- ── I. DATES & DURATION CHECK ───────────────────────────────────────────────
  IF NEW.end_date <= NOW() OR NEW.end_date <= NEW.start_date THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Invalid dates: end date must be after start date and in the future';
    RETURN NEW;
  END IF;

  v_duration_days := EXTRACT(EPOCH FROM (NEW.end_date - NEW.start_date)) / 86400.0;
  IF v_duration_days < v_s.min_duration_days OR v_duration_days > v_s.max_duration_days THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Duration ' || ROUND(v_duration_days, 1) || ' days outside allowed range (' || v_s.min_duration_days || '-' || v_s.max_duration_days || ' days)';
    RETURN NEW;
  END IF;

  -- ── J. PRICE CONSISTENCY CHECK ──────────────────────────────────────────────
  IF NULLIF(v_json->>'original_price', '') IS NOT NULL
     AND NULLIF(v_json->>'discount_price', '') IS NOT NULL THEN
    v_orig := (v_json->>'original_price')::NUMERIC;
    v_disc := (v_json->>'discount_price')::NUMERIC;
    IF v_orig <= 0 OR v_disc <= 0 OR v_disc >= v_orig THEN
      NEW.auto_approved := false;
      NEW.moderation_note := 'Invalid pricing: discounted price must be lower than original price';
      RETURN NEW;
    END IF;
  END IF;

  -- ── K. DAILY BRAND LIMIT CHECK ──────────────────────────────────────────────
  SELECT COUNT(*) INTO v_today_count
  FROM public.deals d
  WHERE d.brand_id = NEW.brand_id
    AND d.id IS DISTINCT FROM NEW.id
    AND d.status <> 'rejected'
    AND d.created_at >= (NOW() - INTERVAL '24 hours');

  IF v_today_count >= v_s.max_deals_per_brand_per_day THEN
    NEW.auto_approved := false;
    NEW.moderation_note := 'Daily limit reached (' || v_today_count || '/' || v_s.max_deals_per_brand_per_day || ' deals in 24h)';
    RETURN NEW;
  END IF;

  -- ── L. ALL CHECKS PASSED ────────────────────────────────────────────────────
  IF NEW.start_date <= NOW() THEN
    NEW.status := 'active';
    NEW.auto_approved := true;
    NEW.rejection_reason := NULL;
    NEW.moderation_note := 'Auto-approved (all quality checks passed)';
  ELSE
    NEW.auto_approved := false;
    NEW.moderation_note := 'Verified & scheduled — will auto-activate on start_date';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_approve_verified_deal ON public.deals;
CREATE TRIGGER trg_auto_approve_verified_deal
  BEFORE INSERT OR UPDATE OF status, title, description, discount_pct, image_urls, start_date, end_date, deal_type, city, buy_url, website_url, original_price, discount_price
  ON public.deals
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_auto_approve_deal();

-- ------------------------------------------------------------------------------
-- 4. AUTO-REJECT BRAND NOTIFICATION TRIGGER (FIRES ON AUTO-REJECTED DEALS)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_notify_brand_on_auto_reject()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_owner_id UUID;
BEGIN
  IF NEW.status = 'rejected'
     AND COALESCE(NEW.moderation_note, '') LIKE 'Auto-rejected:%'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'rejected') THEN

    SELECT owner_id INTO v_owner_id
    FROM public.brands
    WHERE id = NEW.brand_id;

    IF v_owner_id IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, title, body, deal_id)
      SELECT
        v_owner_id,
        'Deal Auto-Rejected',
        'Your deal "' || COALESCE(NEW.title, 'Promotion') || '" was auto-rejected. ' || COALESCE(NEW.rejection_reason, 'Please review our posting rules.'),
        NEW.id
      WHERE NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.user_id = v_owner_id
          AND n.deal_id = NEW.id
          AND n.title = 'Deal Auto-Rejected'
          AND n.created_at >= (NOW() - INTERVAL '5 minutes')
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_brand_on_auto_reject ON public.deals;
CREATE TRIGGER trg_notify_brand_on_auto_reject
  AFTER INSERT OR UPDATE OF status ON public.deals
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_notify_brand_on_auto_reject();

-- ------------------------------------------------------------------------------
-- 5. DYNAMIC LIFECYCLE & MANUAL "RUN AUTO-CHECK NOW" SWEEP RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_deal_lifecycle()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_expired_count INT := 0;
  v_activated_count INT := 0;
  v_rec RECORD;
  v_status TEXT;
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

  -- B. Re-evaluate scheduled pending deals whose start_date has arrived
  FOR v_rec IN
    SELECT id FROM public.deals
    WHERE status = 'pending'
      AND start_date <= NOW()
      AND end_date > NOW()
  LOOP
    UPDATE public.deals
    SET status = 'pending',
        updated_at = NOW()
    WHERE id = v_rec.id
    RETURNING status::TEXT INTO v_status;

    IF v_status = 'active' THEN
      v_activated_count := v_activated_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'expired_deals', v_expired_count,
    'activated_deals', v_activated_count,
    'timestamp', NOW()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.run_moderation_sweep()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_checked INT := 0;
  v_approved INT := 0;
  v_rejected INT := 0;
  v_kept_pending INT := 0;
  v_new_status TEXT;
BEGIN
  FOR v_rec IN
    SELECT id FROM public.deals WHERE status = 'pending'
  LOOP
    v_checked := v_checked + 1;
    UPDATE public.deals
    SET status = 'pending',
        updated_at = NOW()
    WHERE id = v_rec.id
    RETURNING status::TEXT INTO v_new_status;

    IF v_new_status = 'active' THEN
      v_approved := v_approved + 1;
    ELSIF v_new_status = 'rejected' THEN
      v_rejected := v_rejected + 1;
    ELSE
      v_kept_pending := v_kept_pending + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'checked', v_checked,
    'approved', v_approved,
    'rejected', v_rejected,
    'kept_pending', v_kept_pending,
    'timestamp', NOW()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.run_moderation_sweep() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_deal_lifecycle() TO anon, authenticated, service_role;
