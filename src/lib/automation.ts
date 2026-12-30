import {
  DEFAULT_MODERATION_SETTINGS,
  type ModerationSettings,
} from '@/lib/moderationSettings';
import { createNotification } from '@/lib/notificationStore';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const URL_REGEX = /^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}/i;

export interface AutoApprovalInput {
  title: string;
  description: string;
  discount_pct: number;
  start_date: string;
  end_date: string;
  image_urls: string[];
  deal_type?: 'online' | 'in_store' | string;
  city?: string | null;
  buy_url?: string | null;
  website_url?: string | null;
  original_price?: number | null;
  discount_price?: number | null;
}

export interface AutoApprovalBrand {
  id: string;
  name?: string | null;
  status?: string | null;
  is_verified?: boolean | null;
}

export interface BrandModerationContext {
  dealsTodayCount: number;
  recentTitles: string[];
}

export interface AutoApprovalResult {
  approved: boolean;
  autoRejected: boolean;
  status: 'active' | 'pending' | 'rejected';
  reason: string;
  rejectionReason?: string;
}

function normalizeTitle(title: string): string {
  return (title || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Queries live Supabase for the brand's last-24h deal count and recent titles
 * so duplicate & daily-limit rules are enforced accurately before submit.
 */
export async function fetchBrandModerationContext(
  brandId: string,
  duplicateWindowDays: number = 7,
  excludeDealId?: string | null
): Promise<BrandModerationContext> {
  if (!isSupabaseConfigured || !UUID_REGEX.test(brandId)) {
    return { dealsTodayCount: 0, recentTitles: [] };
  }

  try {
    const windowMs = Math.max(1, duplicateWindowDays) * 24 * 60 * 60 * 1000;
    const sinceIso = new Date(Date.now() - Math.max(windowMs, 24 * 60 * 60 * 1000)).toISOString();
    const oneDayAgoMs = Date.now() - 24 * 60 * 60 * 1000;

    const { data, error } = await (supabase.from('deals') as any)
      .select('id, title, status, created_at')
      .eq('brand_id', brandId)
      .gte('created_at', sinceIso)
      .limit(200);

    if (error || !Array.isArray(data)) {
      return { dealsTodayCount: 0, recentTitles: [] };
    }

    const filtered = data.filter((d: any) => d && d.id !== excludeDealId);
    const dealsTodayCount = filtered.filter((d: any) => {
      if (d.status === 'rejected') return false;
      const createdMs = d.created_at ? new Date(d.created_at).getTime() : 0;
      return createdMs >= oneDayAgoMs;
    }).length;

    const recentTitles = filtered
      .filter((d: any) => d.status === 'active' || d.status === 'pending')
      .map((d: any) => normalizeTitle(d.title || ''))
      .filter(Boolean);

    return { dealsTodayCount, recentTitles };
  } catch {
    return { dealsTodayCount: 0, recentTitles: [] };
  }
}

/**
 * Mirrors the exact Supabase `trigger_auto_approve_deal` rules using live
 * `moderation_settings`:
 * - Banned words or duplicate title -> status `'rejected'` (`autoRejected: true`)
 * - Incomplete info / out-of-range / daily limit / unverified / toggle OFF -> `'pending'`
 * - All passed -> `'active'` (`approved: true`)
 */
export function evaluateDealAutoApproval(
  deal: AutoApprovalInput,
  brand: AutoApprovalBrand,
  settings: ModerationSettings = DEFAULT_MODERATION_SETTINGS,
  context: BrandModerationContext = { dealsTodayCount: 0, recentTitles: [] }
): AutoApprovalResult {
  const titleClean = (deal.title || '').trim();
  const descClean = (deal.description || '').trim();
  const combinedText = `${titleClean} ${descClean}`.toLowerCase();
  const normTitle = normalizeTitle(titleClean);

  // A. IMMEDIATE AUTO-REJECT: Banned words
  for (const rawWord of settings.banned_words || []) {
    const word = String(rawWord || '').trim().toLowerCase();
    if (word.length >= 2 && combinedText.includes(word)) {
      const msg = `Auto-rejected: Your deal contains a banned word ("${word}"). Please remove it and resubmit.`;
      return {
        approved: false,
        autoRejected: true,
        status: 'rejected',
        reason: `Auto-rejected: banned word "${word}"`,
        rejectionReason: msg,
      };
    }
  }

  // B. IMMEDIATE AUTO-REJECT: Duplicate / Repetition
  if (settings.block_duplicates && normTitle && context.recentTitles.includes(normTitle)) {
    const days = Math.max(1, settings.duplicate_window_days || 7);
    const msg = `Auto-rejected: Duplicate deal detected. You already posted a deal with this title in the last ${days} days.`;
    return {
      approved: false,
      autoRejected: true,
      status: 'rejected',
      reason: `Auto-rejected: duplicate title (last ${days} days)`,
      rejectionReason: msg,
    };
  }

  // C. Master switch
  if (!settings.auto_approve_enabled) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: 'Queued for Admin: auto-approve is turned OFF',
    };
  }

  // D. Brand verification check
  if (brand.status !== 'active' || !brand.is_verified) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: 'Queued for Admin: brand not yet verified/active',
    };
  }

  // E. Title & description length
  if (titleClean.length < settings.min_title_length) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: `Incomplete: title too short (${titleClean.length}/${settings.min_title_length} chars)`,
    };
  }

  if (descClean.length < settings.min_description_length) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: `Incomplete: description too short (${descClean.length}/${settings.min_description_length} chars)`,
    };
  }

  // F. Cover photo required
  if (
    settings.require_cover_photo &&
    (!Array.isArray(deal.image_urls) || deal.image_urls.filter(Boolean).length < 1)
  ) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: 'Incomplete: cover photo missing',
    };
  }

  // G. Online buy link / In-store city required
  const dealType = deal.deal_type || 'online';
  const buyLink = String(deal.buy_url || deal.website_url || '').trim();
  if (settings.require_buy_link_online && dealType === 'online') {
    if (buyLink.length < 5 || !URL_REGEX.test(buyLink)) {
      return {
        approved: false,
        autoRejected: false,
        status: 'pending',
        reason: 'Incomplete: valid website/buy link missing for online deal',
      };
    }
  }

  const cityClean = String(deal.city || '').trim();
  if (settings.require_city_in_store && dealType === 'in_store') {
    if (cityClean.length < 2) {
      return {
        approved: false,
        autoRejected: false,
        status: 'pending',
        reason: 'Incomplete: city missing for in-store deal',
      };
    }
  }

  // H. Discount range
  if (
    deal.discount_pct < settings.min_discount_pct ||
    deal.discount_pct > settings.max_discount_pct
  ) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: `Discount ${Math.round(deal.discount_pct)}% outside allowed range (${settings.min_discount_pct}%-${settings.max_discount_pct}%)`,
    };
  }

  // I. Dates & duration range
  const startMs = new Date(deal.start_date).getTime();
  const endMs = new Date(deal.end_date).getTime();
  const nowMs = Date.now();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs <= nowMs) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: 'Invalid dates: end date must be after start date and in the future',
    };
  }

  const durationDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
  if (durationDays < settings.min_duration_days || durationDays > settings.max_duration_days) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: `Duration ${durationDays.toFixed(1)} days outside allowed range (${settings.min_duration_days}-${settings.max_duration_days} days)`,
    };
  }

  // J. Price consistency
  if (
    typeof deal.original_price === 'number' &&
    typeof deal.discount_price === 'number' &&
    deal.original_price > 0 &&
    deal.discount_price > 0 &&
    deal.discount_price >= deal.original_price
  ) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: 'Invalid pricing: discounted price must be lower than original price',
    };
  }

  // K. Daily brand limit
  if (context.dealsTodayCount >= settings.max_deals_per_brand_per_day) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: `Daily limit reached (${context.dealsTodayCount}/${settings.max_deals_per_brand_per_day} deals in 24h)`,
    };
  }

  // L. Scheduled future start
  if (startMs > nowMs) {
    return {
      approved: false,
      autoRejected: false,
      status: 'pending',
      reason: 'Verified & scheduled — will auto-activate on start_date',
    };
  }

  return {
    approved: true,
    autoRejected: false,
    status: 'active',
    reason: 'Auto-approved (all quality checks passed)',
  };
}

/**
 * Triggers the live Supabase Edge Function `generate-embeddings` for a deal.
 */
export async function triggerDealEmbedding(dealId: string): Promise<void> {
  if (!isSupabaseConfigured || !UUID_REGEX.test(dealId)) return;
  try {
    await supabase.functions.invoke('generate-embeddings', {
      body: { deal_id: dealId },
    });
  } catch {
    // Non-fatal: queued by DB trigger for async processing
  }
}

/**
 * Dispatches live notifications to followers of a brand when a deal goes active.
 */
export async function notifyFollowersDealLive(params: {
  dealId: string;
  brandId: string;
  brandName: string;
  title: string;
  discountPct: number;
}): Promise<void> {
  if (!isSupabaseConfigured || !UUID_REGEX.test(params.brandId)) return;
  try {
    const { data: followers } = await (supabase.from('follows') as any)
      .select('user_id')
      .eq('brand_id', params.brandId)
      .limit(200);

    if (!Array.isArray(followers) || followers.length === 0) return;

    const notifTitle = `New Deal from ${params.brandName} (${Math.round(params.discountPct)}% OFF)`;
    const notifBody = `${params.brandName} just posted: "${params.title}". Tap to view!`;

    for (const f of followers) {
      if (!f?.user_id) continue;
      await createNotification({
        role: 'consumer',
        userId: f.user_id,
        brandId: params.brandId,
        dealId: params.dealId,
        category: 'deal',
        title: notifTitle,
        body: notifBody,
        action_url: `/(consumer)/deal/${params.dealId}`,
      }).catch(() => {});
    }
  } catch {
    // Non-fatal: Supabase DB trigger handles authoritative follower alerts
  }
}

/**
 * Runs a lightweight non-blocking deal expiry/activation sweep via Supabase RPC.
 */
export async function runDealLifecycleSweep(): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    await (supabase as any).rpc('process_deal_lifecycle');
  } catch {
    // Gracefully ignored if RPC isn't installed yet
  }
}
