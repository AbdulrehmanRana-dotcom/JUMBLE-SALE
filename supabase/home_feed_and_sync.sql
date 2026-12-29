-- ==============================================================================
-- JUMBLE SALE — INSTAGRAM / FACEBOOK STYLE HOME FEED + SAFE LIVE SYNC SEED
-- Safe & Idempotent: Never drops tables, never deletes existing user data.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. OPEN RLS FOR BHAI CHAT HISTORY (LIVE SYNC)
-- ------------------------------------------------------------------------------
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read chat_messages" ON public.chat_messages;
CREATE POLICY "Public read chat_messages" ON public.chat_messages FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public insert chat_messages" ON public.chat_messages;
CREATE POLICY "Public insert chat_messages" ON public.chat_messages FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Public delete chat_messages" ON public.chat_messages;
CREATE POLICY "Public delete chat_messages" ON public.chat_messages FOR DELETE USING (true);

-- Ensure likes, comments & interactions allow live cross-device sync
ALTER TABLE public.likes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read likes" ON public.likes;
CREATE POLICY "Public read likes" ON public.likes FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public insert likes" ON public.likes;
CREATE POLICY "Public insert likes" ON public.likes FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Public delete likes" ON public.likes;
CREATE POLICY "Public delete likes" ON public.likes FOR DELETE USING (true);

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read comments" ON public.comments;
CREATE POLICY "Public read comments" ON public.comments FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public insert comments" ON public.comments;
CREATE POLICY "Public insert comments" ON public.comments FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Public delete comments" ON public.comments;
CREATE POLICY "Public delete comments" ON public.comments FOR DELETE USING (true);

ALTER TABLE public.interactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read interactions" ON public.interactions;
CREATE POLICY "Public read interactions" ON public.interactions FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public insert interactions" ON public.interactions;
CREATE POLICY "Public insert interactions" ON public.interactions FOR INSERT WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 2. SAFE IDEMPOTENT SEED FOR 9 VERIFIED BRANDS & CORE DEALS
-- Uses an existing profile as owner_id so profiles_id_fkey is never violated.
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_owner_id UUID;
BEGIN
  SELECT id INTO v_owner_id FROM public.profiles ORDER BY created_at ASC LIMIT 1;

  IF v_owner_id IS NOT NULL THEN
    INSERT INTO public.brands (id, owner_id, name, business_email, contact_number, category, status, is_verified, logo_url) VALUES
      ('b1111111-1111-1111-1111-111111111111', v_owner_id, 'Khaadi', 'contact@khaadi.com', '+92 42 111 542 234', 'Fashion & Apparel', 'active', true, 'https://images.unsplash.com/photo-1544441893-675973e31985'),
      ('b2222222-2222-2222-2222-222222222222', v_owner_id, 'Outfitters', 'info@outfitters.com.pk', '+92 42 111 688 348', 'Fashion & Apparel', 'active', true, 'https://images.unsplash.com/photo-1521572267360-ee0c2909d518'),
      ('b3333333-3333-3333-3333-333333333333', v_owner_id, 'Gul Ahmed', 'customercare@gulahmed.com', '+92 21 111 485 485', 'Fashion & Apparel', 'active', true, 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d'),
      ('b4444444-4444-4444-4444-444444444444', v_owner_id, 'Bata Pakistan', 'care@bata.com.pk', '+92 42 111 228 228', 'Footwear & Accessories', 'active', true, 'https://images.unsplash.com/photo-1549298916-b41d501d3772?w=600&q=80'),
      ('b5555555-5555-5555-5555-555555555555', v_owner_id, 'PriceOye', 'support@priceoye.pk', '+92 51 111 693 693', 'Electronics & Mobiles', 'active', true, 'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=600&q=80'),
      ('b6666666-6666-6666-6666-666666666666', v_owner_id, 'Cheezious', 'hello@cheezious.com', '+92 51 111 446 699', 'Food & Dining', 'active', true, 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=600&q=80'),
      ('b7777777-7777-7777-7777-777777777777', v_owner_id, 'Saeed Ghani', 'support@saeedghani.pk', '+92 21 111 723 334', 'Beauty & Cosmetics', 'active', true, 'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=600&q=80'),
      ('b8888888-8888-8888-8888-888888888888', v_owner_id, 'Imtiaz Super Market', 'customercare@imtiaz.com.pk', '+92 21 111 468 429', 'Grocery & Supermarket', 'active', true, 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=600&q=80'),
      ('b9999999-9999-9999-9999-999999999999', v_owner_id, 'Habitt', 'info@habitt.com', '+92 21 111 422 488', 'Home & Living', 'active', true, 'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=600&q=80')
    ON CONFLICT (id) DO UPDATE SET
      status = 'active',
      is_verified = true,
      logo_url = EXCLUDED.logo_url;

    INSERT INTO public.deals (
      id, brand_id, category_id, title, description, discount_pct,
      original_price, discount_price, promo_code, deal_type, city,
      image_urls, banner_url, terms, status, start_date, end_date,
      buy_url, website_url, created_at
    ) VALUES
      (
        'd1111111-1111-1111-1111-111111111111',
        'b1111111-1111-1111-1111-111111111111',
        '11111111-1111-1111-1111-111111111111',
        'Flat 50% Off Summer Lawn Sale',
        'Enjoy 50% discount across all unstitched 3-piece embroidered lawn suits online and in stores.',
        50.00, 9990.00, 4995.00, 'SUMMER50', 'online', 'Lahore',
        ARRAY['https://images.unsplash.com/photo-1544441893-675973e31985?w=1000&q=80'],
        'https://images.unsplash.com/photo-1544441893-675973e31985?w=1000&q=80',
        'Valid until stock lasts.', 'active',
        NOW() - INTERVAL '2 days', NOW() + INTERVAL '15 days',
        'https://pk.khaadi.com/sale', 'https://pk.khaadi.com/sale',
        NOW() - INTERVAL '2 days'
      ),
      (
        'd1111111-1111-1111-1111-222222222222',
        'b1111111-1111-1111-1111-111111111111',
        '11111111-1111-1111-1111-111111111111',
        'Buy 1 Get 1 Free Ready-to-Wear Kurtis',
        'Special weekend offer on pret wear. Applicable across Lahore, Karachi & Islamabad outlets.',
        50.00, 6500.00, 3250.00, 'BOGO', 'in_store', 'Karachi',
        ARRAY['https://images.unsplash.com/photo-1594938298603-c8148c4dae35?w=1000&q=80'],
        'https://images.unsplash.com/photo-1594938298603-c8148c4dae35?w=1000&q=80',
        'In-store only.', 'active',
        NOW() - INTERVAL '1 day', NOW() + INTERVAL '7 days',
        'https://pk.khaadi.com/ready-to-wear', 'https://pk.khaadi.com/ready-to-wear',
        NOW() - INTERVAL '1 day'
      ),
      (
        'd2222222-2222-2222-2222-111111111111',
        'b2222222-2222-2222-2222-222222222222',
        '11111111-1111-1111-1111-111111111111',
        'Up to 40% Off Streetwear Collection',
        'Fresh hoodies, denim jackets, and oversized graphic tees at discount rates.',
        40.00, 4990.00, 2994.00, 'OUTFIT40', 'online', 'All Pakistan',
        ARRAY['https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=1000&q=80'],
        'https://images.unsplash.com/photo-1521572267360-ee0c2909d518?w=1000&q=80',
        'Online only.', 'active',
        NOW() - INTERVAL '3 days', NOW() + INTERVAL '10 days',
        'https://outfitters.com.pk/collections/sale', 'https://outfitters.com.pk/collections/sale',
        NOW() - INTERVAL '3 days'
      ),
      (
        'd3333333-3333-3333-3333-111111111111',
        'b3333333-3333-3333-3333-333333333333',
        '11111111-1111-1111-1111-111111111111',
        'Great Summer Unstitched Gala - 30% Off',
        'Premium jacquard and chiffon unstitched luxury collection with nationwide delivery.',
        30.00, 12500.00, 8750.00, 'GUL30', 'online', 'All Pakistan',
        ARRAY['https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=1000&q=80'],
        'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=1000&q=80',
        'Free shipping on orders above Rs. 2,500.', 'active',
        NOW() - INTERVAL '4 days', NOW() + INTERVAL '20 days',
        'https://www.gulahmedshop.com/unstitched', 'https://www.gulahmedshop.com/unstitched',
        NOW() - INTERVAL '4 days'
      ),
      (
        'd4444444-4444-4444-4444-111111111111',
        'b4444444-4444-4444-4444-444444444444',
        '77777777-7777-7777-7777-777777777777',
        'Flat 40% Off Men''s & Women''s Sneakers and Formal Shoes',
        'Special seasonal discount on Bata Power sneakers, loafers, and leather formal shoes across Pakistan.',
        40.00, 5999.00, 3599.00, 'BATA40', 'in_store', 'All Pakistan',
        ARRAY['https://images.unsplash.com/photo-1549298916-b41d501d3772?w=1000&q=80'],
        'https://images.unsplash.com/photo-1549298916-b41d501d3772?w=1000&q=80',
        'Valid at all Bata company stores nationwide.', 'active',
        NOW() - INTERVAL '1 day', NOW() + INTERVAL '18 days',
        'https://www.bata.com.pk/collections/sale', 'https://www.bata.com.pk/collections/sale',
        NOW() - INTERVAL '1 day'
      ),
      (
        'd5555555-5555-5555-5555-111111111111',
        'b5555555-5555-5555-5555-555555555555',
        '22222222-2222-2222-2222-222222222222',
        'Save Rs. 15,000 on Xiaomi Redmi Note 13 & Wireless Earbuds',
        'Official PTA-approved smartphones with 1-year brand warranty and free nationwide delivery.',
        26.00, 57999.00, 42999.00, 'REDMI15', 'online', 'All Pakistan',
        ARRAY['https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=1000&q=80'],
        'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=1000&q=80',
        'Limited stock. 1 unit per customer.', 'active',
        NOW() - INTERVAL '2 days', NOW() + INTERVAL '12 days',
        'https://priceoye.pk/mobiles', 'https://priceoye.pk/mobiles',
        NOW() - INTERVAL '2 days'
      ),
      (
        'd6666666-6666-6666-6666-111111111111',
        'b6666666-6666-6666-6666-666666666666',
        '33333333-3333-3333-3333-333333333333',
        'Special 30% Off Crown Crust Pizza & Chicken Wings Combo',
        'Treat yourself to a large Crown Crust stuffed pizza, spicy wings, and 1.5L drink at discounted price.',
        30.00, 2050.00, 1450.00, 'CHEEZ30', 'in_store', 'Islamabad',
        ARRAY['https://images.unsplash.com/photo-1513104890138-7c749659a591?w=1000&q=80'],
        'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=1000&q=80',
        'Valid on dine-in and takeaway.', 'active',
        NOW() - INTERVAL '1 day', NOW() + INTERVAL '25 days',
        'https://cheezious.com', 'https://cheezious.com',
        NOW() - INTERVAL '1 day'
      ),
      (
        'd7777777-7777-7777-7777-111111111111',
        'b7777777-7777-7777-7777-777777777777',
        '55555555-5555-5555-5555-555555555555',
        'Buy 1 Get 1 Free Pure Rose Water & Organic Herbal Oils',
        'Natural organic skincare and hair regrowth oils. Pure distillation with traditional heritage herbs.',
        50.00, 2500.00, 1250.00, 'ORGANIC', 'online', 'Karachi',
        ARRAY['https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=1000&q=80'],
        'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=1000&q=80',
        'Applies automatically at checkout.', 'active',
        NOW() - INTERVAL '3 days', NOW() + INTERVAL '30 days',
        'https://saeedghani.pk', 'https://saeedghani.pk',
        NOW() - INTERVAL '3 days'
      ),
      (
        'd8888888-8888-8888-8888-111111111111',
        'b8888888-8888-8888-8888-888888888888',
        '44444444-4444-4444-4444-444444444444',
        'Monthly Mega Savings - Up to 20% Off Groceries & Cooking Oil',
        'Stock up on monthly kitchen staples, Dalda oil, Basmati rice, and everyday household items.',
        20.00, 6000.00, 4800.00, 'IMTIAZ20', 'in_store', 'Lahore',
        ARRAY['https://images.unsplash.com/photo-1542838132-92c53300491e?w=1000&q=80'],
        'https://images.unsplash.com/photo-1542838132-92c53300491e?w=1000&q=80',
        'Valid at all branches across Karachi, Lahore & Islamabad.', 'active',
        NOW() - INTERVAL '2 days', NOW() + INTERVAL '14 days',
        'https://www.imtiaz.com.pk', 'https://www.imtiaz.com.pk',
        NOW() - INTERVAL '2 days'
      ),
      (
        'd9999999-9999-9999-9999-111111111111',
        'b9999999-9999-9999-9999-999999999999',
        '66666666-6666-6666-6666-666666666666',
        'Summer Home Living - Flat 35% Off Luxury Bed Linens & Cushions',
        'Modern bedroom aesthetics with 100% cotton percale bed sets, throws, and decorative lighting.',
        35.00, 8450.00, 5490.00, 'HABITT35', 'online', 'Karachi',
        ARRAY['https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=1000&q=80'],
        'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=1000&q=80',
        'Free delivery on orders over Rs. 3,000.', 'active',
        NOW() - INTERVAL '5 days', NOW() + INTERVAL '22 days',
        'https://habitt.com', 'https://habitt.com',
        NOW() - INTERVAL '5 days'
      )
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      discount_pct = EXCLUDED.discount_pct,
      original_price = EXCLUDED.original_price,
      discount_price = EXCLUDED.discount_price,
      buy_url = EXCLUDED.buy_url,
      website_url = EXCLUDED.website_url,
      status = 'active',
      end_date = EXCLUDED.end_date;
  ELSE
    RAISE NOTICE 'No profile found yet — brands/deals seed skipped safely.';
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 3. FEED INDEXES FOR FAST PAGINATED RANKING
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_deals_active_feed
  ON public.deals (status, end_date, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deals_brand_created
  ON public.deals (brand_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_follows_user_brand
  ON public.follows (user_id, brand_id);

CREATE INDEX IF NOT EXISTS idx_interactions_deal_type
  ON public.interactions (deal_id, type);

-- ------------------------------------------------------------------------------
-- 4. INSTAGRAM / FACEBOOK STYLE HOME FEED RPC (get_home_feed)
-- Tier 1: Followed brands' active deals, newest first (created_at DESC)
-- Tier 2: Unfollowed brands' active deals, ranked by:
--         Freshness Time Decay (60%) + Engagement Velocity (20%)
--         + Personal Interest / Vector Affinity (20%) + Unseen Bonus (+8%)
--         - Brand Diversity Spread Penalty (-6% per repeat slot)
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_home_feed(UUID, UUID[], UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.get_home_feed(
  p_user_id UUID DEFAULT NULL,
  p_followed_brand_ids UUID[] DEFAULT '{}'::uuid[],
  p_category_id UUID DEFAULT NULL,
  p_city TEXT DEFAULT NULL,
  p_deal_type TEXT DEFAULT 'all',
  p_min_discount NUMERIC DEFAULT 0,
  p_search TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'newest',
  p_limit INT DEFAULT 10,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  brand_id UUID,
  brand_name TEXT,
  brand_logo TEXT,
  brand_category TEXT,
  category_id UUID,
  category_name TEXT,
  title TEXT,
  description TEXT,
  discount_pct NUMERIC,
  original_price NUMERIC,
  discount_price NUMERIC,
  promo_code TEXT,
  banner_url TEXT,
  buy_url TEXT,
  website_url TEXT,
  deal_type TEXT,
  city TEXT,
  image_urls TEXT[],
  terms TEXT,
  status TEXT,
  start_date TIMESTAMPTZ,
  end_date TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  is_pinned BOOLEAN,
  is_followed BOOLEAN,
  likes_count BIGINT,
  comments_count BIGINT,
  feed_score FLOAT,
  feed_reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_has_pref_vector BOOLEAN := false;
  v_user_pref_vector vector(768);
  v_fav_categories UUID[] := '{}'::uuid[];
BEGIN
  IF p_user_id IS NOT NULL THEN
    SELECT
      (up.preference_vector IS NOT NULL),
      up.preference_vector,
      COALESCE(up.favorite_categories, '{}'::uuid[])
    INTO v_has_pref_vector, v_user_pref_vector, v_fav_categories
    FROM public.user_preferences up
    WHERE up.user_id = p_user_id;
  END IF;

  RETURN QUERY
  WITH
  -- Merge DB follows + client-known followed brands
  effective_follows AS (
    SELECT f.brand_id
    FROM public.follows f
    WHERE p_user_id IS NOT NULL AND f.user_id = p_user_id
    UNION
    SELECT unnest(COALESCE(p_followed_brand_ids, '{}'::uuid[])) AS brand_id
  ),
  -- Real engagement counts per deal
  likes_agg AS (
    SELECT l.deal_id, COUNT(*)::BIGINT AS cnt
    FROM public.likes l
    GROUP BY l.deal_id
  ),
  comments_agg AS (
    SELECT cm.deal_id, COUNT(*)::BIGINT AS cnt
    FROM public.comments cm
    GROUP BY cm.deal_id
  ),
  saves_clicks_agg AS (
    SELECT
      i.deal_id,
      COUNT(*) FILTER (WHERE i.type = 'save')::BIGINT AS saves_cnt,
      COUNT(*) FILTER (WHERE i.type = 'click')::BIGINT AS clicks_cnt
    FROM public.interactions i
    GROUP BY i.deal_id
  ),
  -- Deals already viewed by user
  user_views AS (
    SELECT DISTINCT i.deal_id
    FROM public.interactions i
    WHERE p_user_id IS NOT NULL
      AND i.user_id = p_user_id
      AND i.type = 'view'
  ),
  -- Candidate active deals matching explicit filters
  filtered_deals AS (
    SELECT
      d.id,
      d.brand_id,
      b.name::TEXT AS brand_name,
      b.logo_url::TEXT AS brand_logo,
      b.category::TEXT AS brand_category,
      d.category_id,
      c.name::TEXT AS category_name,
      d.title::TEXT AS title,
      d.description::TEXT AS description,
      d.discount_pct,
      d.original_price,
      d.discount_price,
      d.promo_code::TEXT AS promo_code,
      d.banner_url::TEXT AS banner_url,
      d.buy_url::TEXT AS buy_url,
      d.website_url::TEXT AS website_url,
      d.deal_type::TEXT AS deal_type,
      d.city::TEXT AS city,
      d.image_urls,
      d.terms::TEXT AS terms,
      d.status::TEXT AS status,
      d.start_date,
      d.end_date,
      d.created_at,
      d.updated_at,
      COALESCE(d.is_pinned, false) AS is_pinned,
      EXISTS (SELECT 1 FROM effective_follows ef WHERE ef.brand_id = d.brand_id) AS is_followed,
      COALESCE(la.cnt, 0::BIGINT) AS likes_count,
      COALESCE(ca.cnt, 0::BIGINT) AS comments_count,
      COALESCE(sca.saves_cnt, 0::BIGINT) AS saves_count,
      COALESCE(sca.clicks_cnt, 0::BIGINT) AS clicks_count,
      (uv.deal_id IS NULL) AS is_unseen,
      -- Freshness time-decay (1.0 when brand new, ~0.5 at 24h, ~0.12 at 7 days)
      (1.0 / (1.0 + GREATEST(EXTRACT(EPOCH FROM (NOW() - d.created_at)) / 3600.0, 0.0) / 24.0))::FLOAT AS freshness_score,
      -- Interest / AI Affinity score
      (
        CASE WHEN d.category_id = ANY(v_fav_categories) THEN 0.5 ELSE 0.0 END
        + CASE
            WHEN v_has_pref_vector AND d.embedding IS NOT NULL THEN
              0.5 * GREATEST(0.0, 1.0 - (d.embedding <=> v_user_pref_vector))
            ELSE 0.0
          END
      )::FLOAT AS affinity_score
    FROM public.deals d
    JOIN public.brands b ON b.id = d.brand_id
    LEFT JOIN public.categories c ON c.id = d.category_id
    LEFT JOIN likes_agg la ON la.deal_id = d.id
    LEFT JOIN comments_agg ca ON ca.deal_id = d.id
    LEFT JOIN saves_clicks_agg sca ON sca.deal_id = d.id
    LEFT JOIN user_views uv ON uv.deal_id = d.id
    WHERE d.status = 'active'
      AND d.start_date <= NOW()
      AND d.end_date > NOW()
      AND COALESCE(b.status, 'active') = 'active'
      AND (p_category_id IS NULL OR d.category_id = p_category_id)
      AND (
        p_city IS NULL
        OR d.city IS NULL
        OR lower(d.city) IN (lower(p_city), 'all pakistan')
      )
      AND (p_deal_type = 'all' OR d.deal_type::TEXT = p_deal_type)
      AND d.discount_pct >= COALESCE(p_min_discount, 0)
      AND (
        p_search IS NULL
        OR trim(p_search) = ''
        OR d.title ILIKE '%' || trim(p_search) || '%'
        OR d.description ILIKE '%' || trim(p_search) || '%'
        OR b.name ILIKE '%' || trim(p_search) || '%'
      )
  ),
  scored AS (
    SELECT
      fd.*,
      LEAST(
        1.0,
        (
          (fd.likes_count * 2.0)
          + (fd.comments_count * 3.0)
          + (fd.saves_count * 2.5)
          + (fd.clicks_count * 0.5)
        ) / 20.0
      )::FLOAT AS engagement_score,
      (
        (0.60 * fd.freshness_score)
        + (0.20 * LEAST(
            1.0,
            ((fd.likes_count * 2.0) + (fd.comments_count * 3.0) + (fd.saves_count * 2.5) + (fd.clicks_count * 0.5)) / 20.0
          ))
        + (0.20 * LEAST(1.0, fd.affinity_score))
        + (CASE WHEN fd.is_unseen THEN 0.08 ELSE 0.0 END)
        + (CASE WHEN fd.is_pinned THEN 0.05 ELSE 0.0 END)
      )::FLOAT AS base_discovery_score
    FROM filtered_deals fd
  ),
  diversified AS (
    SELECT
      s.*,
      ROW_NUMBER() OVER (
        PARTITION BY s.is_followed, s.brand_id
        ORDER BY s.created_at DESC, s.base_discovery_score DESC
      ) AS brand_slot_rank,
      CASE
        WHEN s.is_followed THEN
          (100.0 + s.freshness_score + (CASE WHEN s.is_unseen THEN 0.05 ELSE 0.0 END))::FLOAT
        ELSE
          (
            s.base_discovery_score
            - (0.06 * (ROW_NUMBER() OVER (PARTITION BY s.is_followed, s.brand_id ORDER BY s.base_discovery_score DESC, s.created_at DESC) - 1))
          )::FLOAT
      END AS computed_feed_score
    FROM scored s
  )
  SELECT
    dv.id,
    dv.brand_id,
    dv.brand_name,
    dv.brand_logo,
    dv.brand_category,
    dv.category_id,
    dv.category_name,
    dv.title,
    dv.description,
    dv.discount_pct,
    dv.original_price,
    dv.discount_price,
    dv.promo_code,
    dv.banner_url,
    dv.buy_url,
    dv.website_url,
    dv.deal_type,
    dv.city,
    dv.image_urls,
    dv.terms,
    dv.status,
    dv.start_date,
    dv.end_date,
    dv.created_at,
    dv.updated_at,
    dv.is_pinned,
    dv.is_followed,
    dv.likes_count,
    dv.comments_count,
    dv.computed_feed_score AS feed_score,
    CASE
      WHEN dv.is_followed THEN 'From a brand you follow'
      WHEN dv.affinity_score >= 0.4 THEN 'Matches your interests'
      WHEN dv.engagement_score >= 0.4 THEN 'Trending on Jumble Sale'
      ELSE 'New in Discovery'
    END::TEXT AS feed_reason
  FROM diversified dv
  ORDER BY
    CASE WHEN p_sort_by = 'discount_desc' THEN dv.discount_pct ELSE NULL END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'ending_soon' THEN dv.end_date ELSE NULL END ASC NULLS LAST,
    CASE WHEN p_sort_by NOT IN ('discount_desc', 'ending_soon') THEN dv.is_followed ELSE NULL END DESC NULLS LAST,
    CASE WHEN p_sort_by NOT IN ('discount_desc', 'ending_soon') AND dv.is_followed THEN dv.created_at ELSE NULL END DESC NULLS LAST,
    CASE WHEN p_sort_by NOT IN ('discount_desc', 'ending_soon') AND NOT dv.is_followed THEN dv.computed_feed_score ELSE NULL END DESC NULLS LAST,
    dv.created_at DESC
  LIMIT GREATEST(1, COALESCE(p_limit, 10))
  OFFSET GREATEST(0, COALESCE(p_offset, 0));
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_home_feed(UUID, UUID[], UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, INT, INT)
  TO anon, authenticated, service_role;

SELECT public.process_deal_lifecycle();
