import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useToast } from '@/components/ui/Toast';
import {
  DEFAULT_MODERATION_SETTINGS,
  getModerationSettings,
  runModerationSweep,
  saveModerationSettings,
  type ModerationSettings,
  type ModerationSweepResult,
} from '@/lib/moderationSettings';
import { radii, spacing, typography } from '@/theme';

const theme = {
  bgCard: '#13151C',
  bgInput: '#151821',
  border: '#1F2330',
  borderLight: '#2A3042',
  neon: '#00FF66',
  neonLight: 'rgba(0, 255, 102, 0.12)',
  warning: '#F59E0B',
  warningBg: 'rgba(245, 158, 11, 0.12)',
  error: '#EF4444',
  errorBg: 'rgba(239, 68, 68, 0.14)',
  textPrimary: '#FFFFFF',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
};

interface AdminAutomationRulesSectionProps {
  onSweepComplete?: () => void;
}

export function AdminAutomationRulesSection({
  onSweepComplete,
}: AdminAutomationRulesSectionProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [settings, setSettings] = useState<ModerationSettings>(DEFAULT_MODERATION_SETTINGS);
  const [newBannedWord, setNewBannedWord] = useState('');
  const [lastSweep, setLastSweep] = useState<ModerationSweepResult | null>(null);

  // String form mirrors so admins can type smoothly without cursor jumps
  const [minDiscountStr, setMinDiscountStr] = useState('10');
  const [maxDiscountStr, setMaxDiscountStr] = useState('80');
  const [minTitleStr, setMinTitleStr] = useState('10');
  const [minDescStr, setMinDescStr] = useState('40');
  const [minDurStr, setMinDurStr] = useState('1');
  const [maxDurStr, setMaxDurStr] = useState('60');
  const [maxDailyStr, setMaxDailyStr] = useState('5');
  const [dupWindowStr, setDupWindowStr] = useState('7');

  const syncStringsFromSettings = (s: ModerationSettings) => {
    setMinDiscountStr(String(s.min_discount_pct));
    setMaxDiscountStr(String(s.max_discount_pct));
    setMinTitleStr(String(s.min_title_length));
    setMinDescStr(String(s.min_description_length));
    setMinDurStr(String(s.min_duration_days));
    setMaxDurStr(String(s.max_duration_days));
    setMaxDailyStr(String(s.max_deals_per_brand_per_day));
    setDupWindowStr(String(s.duplicate_window_days));
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const loaded = await getModerationSettings();
        if (mounted) {
          setSettings(loaded);
          syncStringsFromSettings(loaded);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleAddBannedWord = () => {
    const clean = newBannedWord.trim().toLowerCase();
    if (clean.length < 2) {
      toast.show('Enter at least 2 characters for a banned word.', 'warning');
      return;
    }
    if (settings.banned_words.includes(clean)) {
      toast.show(`"${clean}" is already in the banned list.`, 'info');
      setNewBannedWord('');
      return;
    }
    setSettings((prev) => ({
      ...prev,
      banned_words: [...prev.banned_words, clean],
    }));
    setNewBannedWord('');
  };

  const handleRemoveBannedWord = (word: string) => {
    setSettings((prev) => ({
      ...prev,
      banned_words: prev.banned_words.filter((w) => w !== word),
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: ModerationSettings = {
        ...settings,
        min_discount_pct: Number(minDiscountStr),
        max_discount_pct: Number(maxDiscountStr),
        min_title_length: Number(minTitleStr),
        min_description_length: Number(minDescStr),
        min_duration_days: Number(minDurStr),
        max_duration_days: Number(maxDurStr),
        max_deals_per_brand_per_day: Number(maxDailyStr),
        duplicate_window_days: Number(dupWindowStr),
      };

      const res = await saveModerationSettings(payload);
      setSettings(res.settings);
      syncStringsFromSettings(res.settings);

      if (res.syncedRemote) {
        toast.show('Automation rules saved live to Supabase!', 'success');
      } else {
        toast.show(
          res.error
            ? `Saved locally. DB note: ${res.error}`
            : 'Automation rules saved locally.',
          'warning'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRunSweep = async () => {
    setSweeping(true);
    try {
      const res = await runModerationSweep();
      setLastSweep(res);
      if (res.success) {
        toast.show(
          `Checked ${res.checked}: ${res.approved} approved, ${res.rejected} auto-rejected, ${res.kept_pending} pending.`,
          'success'
        );
        onSweepComplete?.();
      } else {
        toast.show(res.error || 'Could not run auto-check sweep.', 'error');
      }
    } finally {
      setSweeping(false);
    }
  };

  const handleResetDefaults = () => {
    setSettings({ ...DEFAULT_MODERATION_SETTINGS });
    syncStringsFromSettings(DEFAULT_MODERATION_SETTINGS);
    toast.show('Default values restored — tap Save Rules to apply.', 'info');
  };

  if (loading) {
    return (
      <View style={styles.loaderWrap}>
        <ActivityIndicator size="large" color={theme.neon} />
        <Text style={styles.loaderText}>Loading automation rules...</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      {/* Top Info Banner */}
      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View style={styles.heroIconBox}>
            <Ionicons name="shield-checkmark" size={22} color={theme.neon} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle}>Deal Automation Rules</Text>
            <Text style={styles.heroSubtitle}>
              Banned words & duplicate posts are auto-rejected instantly with a brand notification. Incomplete deals go to the Deals Queue with the exact reason.
            </Text>
          </View>
        </View>

        <View style={styles.masterSwitchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.masterLabel}>Auto-Approve Master Switch</Text>
            <Text style={styles.masterHint}>
              {settings.auto_approve_enabled
                ? 'ON — Clean deals from verified brands go live automatically.'
                : 'OFF — Every deal waits for manual Admin approval.'}
            </Text>
          </View>
          <Switch
            value={settings.auto_approve_enabled}
            onValueChange={(val) =>
              setSettings((prev) => ({ ...prev, auto_approve_enabled: val }))
            }
            trackColor={{ false: '#2A3042', true: 'rgba(0, 255, 102, 0.45)' }}
            thumbColor={settings.auto_approve_enabled ? theme.neon : '#94A3B8'}
          />
        </View>
      </View>

      {/* Numeric Quality Rules */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Quality & Limit Rules</Text>

        <View style={styles.twoCol}>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Min Discount (%)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={minDiscountStr}
              onChangeText={setMinDiscountStr}
              placeholder="10"
              placeholderTextColor={theme.textMuted}
            />
          </View>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Max Discount (%)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={maxDiscountStr}
              onChangeText={setMaxDiscountStr}
              placeholder="80"
              placeholderTextColor={theme.textMuted}
            />
          </View>
        </View>

        <View style={styles.twoCol}>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Min Title Length (chars)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={minTitleStr}
              onChangeText={setMinTitleStr}
              placeholder="10"
              placeholderTextColor={theme.textMuted}
            />
          </View>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Min Description (chars)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={minDescStr}
              onChangeText={setMinDescStr}
              placeholder="40"
              placeholderTextColor={theme.textMuted}
            />
          </View>
        </View>

        <View style={styles.twoCol}>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Min Duration (days)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={minDurStr}
              onChangeText={setMinDurStr}
              placeholder="1"
              placeholderTextColor={theme.textMuted}
            />
          </View>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Max Duration (days)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={maxDurStr}
              onChangeText={setMaxDurStr}
              placeholder="60"
              placeholderTextColor={theme.textMuted}
            />
          </View>
        </View>

        <View style={styles.twoCol}>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Max Deals / Brand / Day</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={maxDailyStr}
              onChangeText={setMaxDailyStr}
              placeholder="5"
              placeholderTextColor={theme.textMuted}
            />
          </View>
          <View style={styles.fieldCol}>
            <Text style={styles.fieldLabel}>Duplicate Window (days)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={dupWindowStr}
              onChangeText={setDupWindowStr}
              placeholder="7"
              placeholderTextColor={theme.textMuted}
            />
          </View>
        </View>
      </View>

      {/* Mandatory Checks */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Mandatory Verification Checks</Text>

        <RuleToggleRow
          label="Cover Photo Required"
          description="Hold deal in Admin Queue if cover image is missing."
          value={settings.require_cover_photo}
          onChange={(val) => setSettings((prev) => ({ ...prev, require_cover_photo: val }))}
        />
        <View style={styles.divider} />
        <RuleToggleRow
          label="Block Duplicates (Auto-Reject)"
          description="Auto-reject same brand + same title inside duplicate window & notify brand."
          value={settings.block_duplicates}
          onChange={(val) => setSettings((prev) => ({ ...prev, block_duplicates: val }))}
        />
        <View style={styles.divider} />
        <RuleToggleRow
          label="Online Deal Buy Link Required"
          description="Require valid website/buy URL for online promotions."
          value={settings.require_buy_link_online}
          onChange={(val) => setSettings((prev) => ({ ...prev, require_buy_link_online: val }))}
        />
        <View style={styles.divider} />
        <RuleToggleRow
          label="In-Store Deal City Required"
          description="Require city location for in-store promotions."
          value={settings.require_city_in_store}
          onChange={(val) => setSettings((prev) => ({ ...prev, require_city_in_store: val }))}
        />
      </View>

      {/* Banned Words Manager */}
      <View style={styles.card}>
        <View style={styles.cardTitleRow}>
          <Text style={styles.cardTitle}>Banned Words (Auto-Reject)</Text>
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>{settings.banned_words.length}</Text>
          </View>
        </View>
        <Text style={styles.helperText}>
          Any deal containing these words in its title or description is immediately rejected and the brand receives a notification.
        </Text>

        <View style={styles.addWordRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder="Add banned word or phrase..."
            placeholderTextColor={theme.textMuted}
            value={newBannedWord}
            onChangeText={setNewBannedWord}
            onSubmitEditing={handleAddBannedWord}
            returnKeyType="done"
          />
          <Pressable style={styles.addWordBtn} onPress={handleAddBannedWord}>
            <Ionicons name="add" size={18} color="#090A0D" />
            <Text style={styles.addWordBtnText}>Add</Text>
          </Pressable>
        </View>

        <View style={styles.chipsWrap}>
          {settings.banned_words.length === 0 ? (
            <Text style={styles.emptyWordsText}>No banned words configured.</Text>
          ) : (
            settings.banned_words.map((word) => (
              <View key={word} style={styles.wordChip}>
                <Text style={styles.wordChipText}>{word}</Text>
                <Pressable
                  hitSlop={6}
                  onPress={() => handleRemoveBannedWord(word)}
                  accessibilityLabel={`Remove ${word}`}>
                  <Ionicons name="close-circle" size={16} color={theme.error} />
                </Pressable>
              </View>
            ))
          )}
        </View>
      </View>

      {/* Sweep Result Banner */}
      {lastSweep && lastSweep.success ? (
        <View style={styles.sweepResultCard}>
          <Ionicons name="checkmark-circle" size={18} color={theme.neon} />
          <Text style={styles.sweepResultText}>
            Last check: {lastSweep.checked} pending checked • {lastSweep.approved} auto-approved •{' '}
            {lastSweep.rejected} auto-rejected • {lastSweep.kept_pending} still in queue
          </Text>
        </View>
      ) : null}

      {/* Action Buttons */}
      <View style={styles.actionsRow}>
        <Pressable
          style={[styles.primaryBtn, saving && styles.btnDisabled]}
          disabled={saving}
          onPress={handleSave}>
          {saving ? (
            <ActivityIndicator size="small" color="#090A0D" />
          ) : (
            <>
              <Ionicons name="save-outline" size={18} color="#090A0D" />
              <Text style={styles.primaryBtnText}>Save Rules</Text>
            </>
          )}
        </Pressable>

        <Pressable
          style={[styles.secondaryBtn, sweeping && styles.btnDisabled]}
          disabled={sweeping}
          onPress={handleRunSweep}>
          {sweeping ? (
            <ActivityIndicator size="small" color={theme.neon} />
          ) : (
            <>
              <Ionicons name="flash-outline" size={18} color={theme.neon} />
              <Text style={styles.secondaryBtnText}>Run Auto-Check Now</Text>
            </>
          )}
        </Pressable>
      </View>

      <Pressable style={styles.resetBtn} onPress={handleResetDefaults}>
        <Ionicons name="refresh-outline" size={15} color={theme.textSecondary} />
        <Text style={styles.resetBtnText}>Reset to Recommended Defaults</Text>
      </Pressable>
    </ScrollView>
  );
}

function RuleToggleRow({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description: string;
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1, paddingRight: spacing[3] }}>
        <Text style={styles.toggleLabel}>{label}</Text>
        <Text style={styles.toggleDesc}>{description}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: '#2A3042', true: 'rgba(0, 255, 102, 0.45)' }}
        thumbColor={value ? theme.neon : '#94A3B8'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing[4],
    gap: spacing[4],
    paddingBottom: 80,
  },
  loaderWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    padding: spacing[6],
  },
  loaderText: {
    color: theme.textSecondary,
    fontSize: 13,
  },
  heroCard: {
    backgroundColor: theme.bgCard,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: 'rgba(0, 255, 102, 0.25)',
    padding: spacing[4],
    gap: spacing[3],
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  heroIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: theme.neonLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    ...typography.h3,
    fontSize: 17,
    fontWeight: '800',
    color: theme.textPrimary,
  },
  heroSubtitle: {
    fontSize: 12,
    lineHeight: 18,
    color: theme.textSecondary,
    marginTop: 2,
  },
  masterSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.bgInput,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: theme.borderLight,
    padding: spacing[3],
  },
  masterLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.textPrimary,
  },
  masterHint: {
    fontSize: 11,
    color: theme.textSecondary,
    marginTop: 2,
  },
  card: {
    backgroundColor: theme.bgCard,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: theme.border,
    padding: spacing[4],
    gap: spacing[3],
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.textPrimary,
  },
  countBadge: {
    backgroundColor: theme.errorBg,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  countBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.error,
  },
  helperText: {
    fontSize: 12,
    color: theme.textSecondary,
    lineHeight: 17,
  },
  twoCol: {
    flexDirection: 'row',
    gap: spacing[3],
  },
  fieldCol: {
    flex: 1,
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.textSecondary,
  },
  input: {
    backgroundColor: theme.bgInput,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: theme.borderLight,
    paddingHorizontal: spacing[3],
    paddingVertical: 10,
    color: theme.textPrimary,
    fontSize: 14,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  toggleLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.textPrimary,
  },
  toggleDesc: {
    fontSize: 11,
    color: theme.textSecondary,
    marginTop: 2,
    lineHeight: 16,
  },
  divider: {
    height: 1,
    backgroundColor: theme.border,
  },
  addWordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  addWordBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.neon,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: radii.md,
  },
  addWordBtnText: {
    color: '#090A0D',
    fontSize: 13,
    fontWeight: '800',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  wordChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: theme.errorBg,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    borderRadius: radii.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  wordChipText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
  },
  emptyWordsText: {
    color: theme.textMuted,
    fontSize: 12,
    fontStyle: 'italic',
  },
  sweepResultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.neonLight,
    borderWidth: 1,
    borderColor: 'rgba(0, 255, 102, 0.35)',
    borderRadius: radii.md,
    padding: spacing[3],
  },
  sweepResultText: {
    flex: 1,
    color: theme.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing[3],
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: theme.neon,
    paddingVertical: 13,
    borderRadius: radii.md,
  },
  primaryBtnText: {
    color: '#090A0D',
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: theme.bgCard,
    borderWidth: 1,
    borderColor: theme.neon,
    paddingVertical: 13,
    borderRadius: radii.md,
  },
  secondaryBtnText: {
    color: theme.neon,
    fontSize: 13,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.6,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  resetBtnText: {
    color: theme.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
});
