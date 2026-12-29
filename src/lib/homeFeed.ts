import type { Deal } from '@/types/database.types';

export interface HomeFeedRankContext {
  followedBrandIds: string[];
  favoriteCategoryIds?: string[];
  viewedDealIds?: string[];
  interactionCounts?: Record<string, { likes_count?: number; comments_count?: number }>;
  sortBy?: 'newest' | 'discount_desc' | 'ending_soon';
}

export interface RankedFeedDeal extends Deal {
  is_followed?: boolean;
  feed_score?: number;
  feed_reason?: string;
}

/**
 * Mirrors Supabase `get_home_feed` ranking logic cleanly for offline/fallback/merged deals:
 * - Tier 1: Followed brands' active deals, strictly newest first (`created_at DESC`).
 * - Tier 2: Unfollowed discovery deals, ranked by:
 *   Freshness time-decay (60%) + Engagement velocity (20%) + Category affinity (20%)
 *   + Unseen bonus (+8%) + Brand diversity penalty (-6% per repeat slot).
 */
export function rankInstagramStyleFeed(
  deals: Deal[],
  ctx: HomeFeedRankContext
): RankedFeedDeal[] {
  const followedSet = new Set(ctx.followedBrandIds || []);
  const favCatSet = new Set(ctx.favoriteCategoryIds || []);
  const viewedSet = new Set(ctx.viewedDealIds || []);
  const sortBy = ctx.sortBy || 'newest';
  const nowMs = Date.now();

  if (sortBy === 'discount_desc') {
    return [...deals]
      .map((d) => ({ ...d, is_followed: followedSet.has(d.brand_id) }))
      .sort((a, b) => (b.discount_pct || 0) - (a.discount_pct || 0));
  }

  if (sortBy === 'ending_soon') {
    return [...deals]
      .map((d) => ({ ...d, is_followed: followedSet.has(d.brand_id) }))
      .sort((a, b) => {
        const tA = a.end_date ? new Date(a.end_date).getTime() : Number.MAX_SAFE_INTEGER;
        const tB = b.end_date ? new Date(b.end_date).getTime() : Number.MAX_SAFE_INTEGER;
        return tA - tB;
      });
  }

  const enriched = deals.map((d) => {
    const isFollowed = Boolean((d as any).is_followed || followedSet.has(d.brand_id));
    const createdMs = d.created_at ? new Date(d.created_at).getTime() : 0;
    const ageHours = Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60));
    const freshness = 1.0 / (1.0 + ageHours / 24.0);

    const likes =
      ctx.interactionCounts?.[d.id]?.likes_count ?? (d.likes_count || 0);
    const comments =
      ctx.interactionCounts?.[d.id]?.comments_count ?? (d.comments_count || 0);
    const engagement = Math.min(1.0, (likes * 2.0 + comments * 3.0) / 20.0);

    const affinity = d.category_id && favCatSet.has(d.category_id) ? 0.5 : 0.0;
    const unseenBonus = viewedSet.has(d.id) ? 0.0 : 0.08;
    const pinnedBonus = d.is_pinned ? 0.05 : 0.0;

    const baseDiscoveryScore =
      0.60 * freshness + 0.20 * engagement + 0.20 * affinity + unseenBonus + pinnedBonus;

    return {
      deal: d,
      isFollowed,
      createdMs,
      baseDiscoveryScore,
      engagement,
      affinity,
    };
  });

  const tier1Followed = enriched
    .filter((x) => x.isFollowed)
    .sort((a, b) => b.createdMs - a.createdMs)
    .map((x) => ({
      ...x.deal,
      is_followed: true,
      feed_score: 100 + x.baseDiscoveryScore,
      feed_reason: 'From a brand you follow',
    }));

  // Brand diversity spread across unfollowed discovery posts
  const unfollowedSortedRaw = enriched
    .filter((x) => !x.isFollowed)
    .sort((a, b) => b.baseDiscoveryScore - a.baseDiscoveryScore || b.createdMs - a.createdMs);

  const brandRepeatCounts: Record<string, number> = {};
  const tier2Discovery = unfollowedSortedRaw
    .map((x) => {
      const seenCount = brandRepeatCounts[x.deal.brand_id] || 0;
      brandRepeatCounts[x.deal.brand_id] = seenCount + 1;
      const diversifiedScore = x.baseDiscoveryScore - 0.06 * seenCount;
      const reason =
        x.affinity >= 0.4
          ? 'Matches your interests'
          : x.engagement >= 0.4
          ? 'Trending on Jumble Sale'
          : 'New in Discovery';
      return {
        ...x.deal,
        is_followed: false,
        feed_score: diversifiedScore,
        feed_reason: reason,
        _createdMs: x.createdMs,
      };
    })
    .sort((a, b) => (b.feed_score ?? 0) - (a.feed_score ?? 0) || b._createdMs - a._createdMs)
    .map(({ _createdMs, ...rest }) => rest);

  return [...tier1Followed, ...tier2Discovery];
}
