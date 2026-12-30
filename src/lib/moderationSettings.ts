import AsyncStorage from '@react-native-async-storage/async-storage';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

const STORAGE_KEY = '@jumble_sale_moderation_settings';

export interface ModerationSettings {
  auto_approve_enabled: boolean;
  min_discount_pct: number;
  max_discount_pct: number;
  min_title_length: number;
  min_description_length: number;
  require_cover_photo: boolean;
  min_duration_days: number;
  max_duration_days: number;
  max_deals_per_brand_per_day: number;
  block_duplicates: boolean;
  duplicate_window_days: number;
  require_buy_link_online: boolean;
  require_city_in_store: boolean;
  banned_words: string[];
  updated_at?: string;
}

export const DEFAULT_MODERATION_SETTINGS: ModerationSettings = {
  auto_approve_enabled: true,
  min_discount_pct: 10,
  max_discount_pct: 80,
  min_title_length: 10,
  min_description_length: 40,
  require_cover_photo: true,
  min_duration_days: 1,
  max_duration_days: 60,
  max_deals_per_brand_per_day: 5,
  block_duplicates: true,
  duplicate_window_days: 7,
  require_buy_link_online: true,
  require_city_in_store: true,
  banned_words: ['scam', 'fake money', 'free money', 'asdfgh', 'lorem ipsum'],
};

function sanitizeSettings(raw: any): ModerationSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_MODERATION_SETTINGS };
  const toNum = (val: any, fallback: number, min: number, max: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const minDisc = toNum(raw.min_discount_pct, DEFAULT_MODERATION_SETTINGS.min_discount_pct, 1, 99);
  const maxDisc = Math.max(
    minDisc,
    toNum(raw.max_discount_pct, DEFAULT_MODERATION_SETTINGS.max_discount_pct, 1, 100)
  );
  const minDur = toNum(raw.min_duration_days, DEFAULT_MODERATION_SETTINGS.min_duration_days, 1, 365);
  const maxDur = Math.max(
    minDur,
    toNum(raw.max_duration_days, DEFAULT_MODERATION_SETTINGS.max_duration_days, 1, 365)
  );
  const words: string[] = Array.isArray(raw.banned_words)
    ? Array.from(
        new Set<string>(
          raw.banned_words
            .map((w: any) => String(w || '').trim().toLowerCase())
            .filter((w: string) => w.length >= 2)
        )
      )
    : [...DEFAULT_MODERATION_SETTINGS.banned_words];

  return {
    auto_approve_enabled:
      typeof raw.auto_approve_enabled === 'boolean'
        ? raw.auto_approve_enabled
        : DEFAULT_MODERATION_SETTINGS.auto_approve_enabled,
    min_discount_pct: minDisc,
    max_discount_pct: maxDisc,
    min_title_length: Math.round(
      toNum(raw.min_title_length, DEFAULT_MODERATION_SETTINGS.min_title_length, 1, 120)
    ),
    min_description_length: Math.round(
      toNum(raw.min_description_length, DEFAULT_MODERATION_SETTINGS.min_description_length, 1, 500)
    ),
    require_cover_photo:
      typeof raw.require_cover_photo === 'boolean'
        ? raw.require_cover_photo
        : DEFAULT_MODERATION_SETTINGS.require_cover_photo,
    min_duration_days: Math.round(minDur),
    max_duration_days: Math.round(maxDur),
    max_deals_per_brand_per_day: Math.round(
      toNum(
        raw.max_deals_per_brand_per_day,
        DEFAULT_MODERATION_SETTINGS.max_deals_per_brand_per_day,
        1,
        100
      )
    ),
    block_duplicates:
      typeof raw.block_duplicates === 'boolean'
        ? raw.block_duplicates
        : DEFAULT_MODERATION_SETTINGS.block_duplicates,
    duplicate_window_days: Math.round(
      toNum(raw.duplicate_window_days, DEFAULT_MODERATION_SETTINGS.duplicate_window_days, 1, 90)
    ),
    require_buy_link_online:
      typeof raw.require_buy_link_online === 'boolean'
        ? raw.require_buy_link_online
        : DEFAULT_MODERATION_SETTINGS.require_buy_link_online,
    require_city_in_store:
      typeof raw.require_city_in_store === 'boolean'
        ? raw.require_city_in_store
        : DEFAULT_MODERATION_SETTINGS.require_city_in_store,
    banned_words: words,
    updated_at: raw.updated_at || undefined,
  };
}

export async function getModerationSettings(): Promise<ModerationSettings> {
  if (isSupabaseConfigured) {
    try {
      const { data, error } = await (supabase.from('moderation_settings') as any)
        .select('*')
        .eq('id', 1)
        .maybeSingle();

      if (!error && data) {
        const clean = sanitizeSettings(data);
        AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(clean)).catch(() => {});
        return clean;
      }
    } catch {
      // Fall through to cached copy if table isn't created yet
    }
  }

  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) {
      return sanitizeSettings(JSON.parse(raw));
    }
  } catch {}

  return { ...DEFAULT_MODERATION_SETTINGS };
}

export async function saveModerationSettings(
  next: ModerationSettings
): Promise<{ settings: ModerationSettings; syncedRemote: boolean; error?: string }> {
  const clean = sanitizeSettings({ ...next, updated_at: new Date().toISOString() });
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(clean));

  if (!isSupabaseConfigured) {
    return { settings: clean, syncedRemote: false };
  }

  try {
    const { error } = await (supabase.from('moderation_settings') as any).upsert(
      { id: 1, ...clean },
      { onConflict: 'id' }
    );
    if (error) {
      return { settings: clean, syncedRemote: false, error: error.message };
    }
    return { settings: clean, syncedRemote: true };
  } catch (err: any) {
    return {
      settings: clean,
      syncedRemote: false,
      error: err?.message || 'Could not sync rules to Supabase',
    };
  }
}

export interface ModerationSweepResult {
  success: boolean;
  checked: number;
  approved: number;
  rejected: number;
  kept_pending: number;
  error?: string;
}

export async function runModerationSweep(): Promise<ModerationSweepResult> {
  if (!isSupabaseConfigured) {
    return {
      success: false,
      checked: 0,
      approved: 0,
      rejected: 0,
      kept_pending: 0,
      error: 'Supabase is not configured.',
    };
  }

  try {
    const { data, error } = await (supabase as any).rpc('run_moderation_sweep');
    if (error) {
      return {
        success: false,
        checked: 0,
        approved: 0,
        rejected: 0,
        kept_pending: 0,
        error: error.message,
      };
    }
    return {
      success: Boolean(data?.success),
      checked: Number(data?.checked || 0),
      approved: Number(data?.approved || 0),
      rejected: Number(data?.rejected || 0),
      kept_pending: Number(data?.kept_pending || 0),
    };
  } catch (err: any) {
    return {
      success: false,
      checked: 0,
      approved: 0,
      rejected: 0,
      kept_pending: 0,
      error: err?.message || 'Sweep failed',
    };
  }
}
