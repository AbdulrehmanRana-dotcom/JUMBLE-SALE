import { createNotification } from '@/lib/notificationStore';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

const SPAM_REGEX = /(scam|fake money|free money|asdfgh|lorem ipsum)/i;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AutoApprovalInput {
  title: string;
  description: string;
  discount_pct: number;
  start_date: string;
  end_date: string;
  image_urls: string[];
  original_price?: number | null;
  discount_price?: number | null;
}

export interface AutoApprovalBrand {
  id: string;
  name?: string | null;
  status?: string | null;
  is_verified?: boolean | null;
}

export interface AutoApprovalResult {
  approved: boolean;
  status: 'active' | 'pending';
  reason: string;
}

/**
 * Mirrors the exact Supabase `trigger_auto_approve_deal` rules so the mobile
 * app gives instant accurate feedback both before and after SQL triggers run.
 */
export function evaluateDealAutoApproval(
  deal: AutoApprovalInput,
  brand: AutoApprovalBrand
): AutoApprovalResult {
  if (brand.status !== 'active' || !brand.is_verified) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Brand is not yet verified/active.',
    };
  }

  const startMs = new Date(deal.start_date).getTime();
  const endMs = new Date(deal.end_date).getTime();
  const nowMs = Date.now();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs <= nowMs) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Invalid start/end date range.',
    };
  }

  if (deal.discount_pct < 5 || deal.discount_pct > 80) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Extreme discount requires manual Admin review.',
    };
  }

  if ((deal.title || '').trim().length < 5 || (deal.description || '').trim().length < 10) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Title or description is too short.',
    };
  }

  const combinedText = `${deal.title || ''} ${deal.description || ''}`;
  if (SPAM_REGEX.test(combinedText)) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Content flagged for manual Admin review.',
    };
  }

  if (!Array.isArray(deal.image_urls) || deal.image_urls.filter(Boolean).length < 1) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Missing cover photo.',
    };
  }

  if (
    typeof deal.original_price === 'number' &&
    typeof deal.discount_price === 'number' &&
    deal.original_price > 0 &&
    deal.discount_price > 0 &&
    deal.discount_price >= deal.original_price
  ) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Discounted price must be lower than original price.',
    };
  }

  if (startMs > nowMs) {
    return {
      approved: false,
      status: 'pending',
      reason: 'Scheduled for future start date — will auto-activate automatically.',
    };
  }

  return {
    approved: true,
    status: 'active',
    reason: 'Verified brand & all quality checks passed.',
  };
}

/**
 * Triggers the live Supabase Edge Function `generate-embeddings` for a deal.
 * Completely non-blocking so deal publishing stays instant.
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
 * Safe deduplication is enforced server-side by Supabase trigger as well.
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
 * Ensures overdue deals expire promptly even before pg_cron is enabled.
 */
export async function runDealLifecycleSweep(): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    await (supabase as any).rpc('process_deal_lifecycle');
  } catch {
    // Gracefully ignored if RPC isn't installed yet
  }
}
