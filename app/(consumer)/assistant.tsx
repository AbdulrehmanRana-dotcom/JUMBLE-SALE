import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToast } from '@/components/ui/Toast';
import { useKeyboardOverlap } from '@/hooks/useKeyboardOverlap';
import { askJumbleBachatAssistant } from '@/lib/gemini';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/AuthProvider';
import type { Deal } from '@/types/database.types';
import { colors, radii, spacing, typography } from '@/theme';

const CHAT_CACHE_PREFIX = '@jumble_sale_ai_chat_';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createWelcomeMessage(id: string = 'welcome'): ChatItem {
  return {
    id,
    role: 'assistant',
    content:
      'Hello! 🛍️ I am Bhai — your Jumble Sale AI shopping assistant & savings advisor!\n\nAsk me anytime to discover the best authentic deals across verified official brands in Pakistan. What are you looking to buy today — apparel, shoes, a smartphone, or dinner? And what is your budget?',
    created_at: new Date().toISOString(),
  };
}

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  deals?: Deal[] | any[];
  created_at: string;
}

const SUGGESTED_QUESTIONS = [
  '🎯 Best deals under Rs. 3,000 budget',
  '👗 Biggest sales on Khaadi & Gul Ahmed',
  '🔥 50%+ OFF Flash Deals ending soon',
  '👟 Best discounts on Bata shoes & sneakers',
  '🍔 Affordable fast food & dinner deals',
  '📱 Budget-friendly smartphones & gadgets',
  '💡 Show me the best value alternatives',
];

let messageCounter = 0;
function getNextId(prefix: string) {
  messageCounter += 1;
  return `${prefix}-${messageCounter}`;
}

export default function AIAssistantScreen() {
  const router = useRouter();
  const toast = useToast();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? (StatusBar.currentHeight || 28) + 4 : 0
  );
  const { containerRef, keyboardPadding, onContainerLayout } = useKeyboardOverlap(4);
  const flatListRef = useRef<FlatList>(null);

  const [inputMessage, setInputMessage] = useState('');
  const [messages, setMessages] = useState<ChatItem[]>([createWelcomeMessage('welcome-init')]);
  const [loading, setLoading] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [contextualChips, setContextualChips] = useState<string[]>(SUGGESTED_QUESTIONS);

  const cacheKey = `${CHAT_CACHE_PREFIX}${user?.id || 'guest'}`;

  const persistMessages = async (list: ChatItem[]) => {
    try {
      await AsyncStorage.setItem(cacheKey, JSON.stringify(list.slice(-40)));
    } catch {}
  };

  // Auto-scroll when Android keyboard opens
  useEffect(() => {
    if (keyboardPadding > 0) {
      const t = setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 80);
      return () => clearTimeout(t);
    }
  }, [keyboardPadding]);

  // 1. Load initial chat history (instant local cache + live Supabase sync)
  useEffect(() => {
    let isMounted = true;

    async function loadChatHistory() {
      let cachedMessages: ChatItem[] = [];
      try {
        const raw = await AsyncStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const normalized = parsed.map((m: ChatItem) =>
              typeof m.id === 'string' && m.id.startsWith('welcome')
                ? createWelcomeMessage(m.id)
                : m
            );
            cachedMessages = normalized;
            if (isMounted) {
              setMessages(normalized);
            }
          }
        }
      } catch {}

      if (!user?.id || !UUID_REGEX.test(user.id) || !isSupabaseConfigured) {
        if (isMounted && cachedMessages.length === 0) {
          setMessages([createWelcomeMessage('welcome-guest')]);
        }
        if (isMounted) setLoadingHistory(false);
        return;
      }

      try {
        const { data, error } = await supabase
          .from('chat_messages')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true })
          .limit(30);

        if (error) throw error;

        if (data && data.length > 0) {
          const dealIdsToFetch = Array.from(
            new Set(data.flatMap((m: any) => m.deal_ids || []))
          ).filter(Boolean);

          const dealsMap = new Map<string, any>();
          if (dealIdsToFetch.length > 0) {
            const { data: dealsData } = await supabase
              .from('deals')
              .select('id, title, discount_pct, original_price, discount_price, end_date, image_urls, brand:brands(name, logo_url)')
              .in('id', dealIdsToFetch);

            if (dealsData) {
              dealsData.forEach((d: any) => dealsMap.set(d.id, d));
            }
          }

          const formatted: ChatItem[] = data.map((m: any) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            deals: (m.deal_ids || []).map((id: string) => dealsMap.get(id)).filter(Boolean),
            created_at: m.created_at,
          }));

          if (isMounted) {
            setMessages(formatted);
            persistMessages(formatted);
          }
        } else if (isMounted && cachedMessages.length === 0) {
          setMessages([createWelcomeMessage('welcome')]);
        }
      } catch (err: any) {
        console.warn('Could not load chat history:', err?.message);
        if (isMounted && cachedMessages.length === 0) {
          setMessages([createWelcomeMessage('welcome-fallback')]);
        }
      } finally {
        if (isMounted) setLoadingHistory(false);
      }
    }

    loadChatHistory();

    return () => {
      isMounted = false;
    };
  }, [user?.id, cacheKey]);

  // 2. Send Message Handler
  const handleSend = async (textToSend?: string) => {
    const text = (textToSend || inputMessage).trim();
    if (!text || loading) return;

    setInputMessage('');

    const userMsg: ChatItem = {
      id: getNextId('local-user'),
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };

    const withUser = [...messages, userMsg];
    setMessages(withUser);
    persistMessages(withUser);
    setLoading(true);
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 60);

    try {
      const historySnapshot = messages.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
        deals: m.deals,
      }));

      // Call Jumble Bachat Assistant with Live Database Grounding & Gemini
      const aiResult = await askJumbleBachatAssistant(text, historySnapshot);

      const assistantMsg: ChatItem = {
        id: getNextId('local-ai'),
        role: 'assistant',
        content: aiResult.reply,
        deals: aiResult.deals,
        created_at: new Date().toISOString(),
      };

      const withReply = [...withUser, assistantMsg];
      setMessages(withReply);
      persistMessages(withReply);

      if (aiResult.suggested_chips && aiResult.suggested_chips.length > 0) {
        setContextualChips(aiResult.suggested_chips);
      }

      // Record in Supabase chat_messages table if authenticated UUID
      if (isSupabaseConfigured && user?.id && UUID_REGEX.test(user.id)) {
        try {
          await (supabase.from('chat_messages') as any).insert([
            {
              user_id: user.id,
              role: 'user',
              content: text,
              created_at: userMsg.created_at,
            },
            {
              user_id: user.id,
              role: 'assistant',
              content: aiResult.reply,
              deal_ids: (aiResult.deals || []).map((d: any) => d.id),
              created_at: assistantMsg.created_at,
            },
          ]);
        } catch (insertErr: any) {
          console.warn('[AIAssistant] Supabase chat sync notice:', insertErr?.message);
        }
      }
    } catch (err: any) {
      toast.show(err.message || 'Chat error', 'error');
    } finally {
      setLoading(false);
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  };

  const handleDealCardPress = (dealId: string) => {
    router.push(`/(consumer)/deal/${dealId}` as any);
  };

  const handleShareDeal = async (deal: any, e?: any) => {
    e?.stopPropagation?.();
    try {
      const shareUrl =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? `${window.location.origin}/deal/${deal.id}`
          : `https://jumblesale.app/deal/${deal.id}`;

      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        toast.show('Deal link copied to clipboard! 🔗', 'success');
      } else {
        await Share.share({
          title: deal.title,
          message: `Check out this deal on Jumble Sale: ${deal.title} (${deal.discount_pct}% OFF)! ${shareUrl}`,
        });
      }
    } catch {
      toast.show('Deal link copied! 🔗', 'info');
    }
  };

  return (
    <View
      ref={containerRef}
      onLayout={onContainerLayout}
      style={[
        styles.safeArea,
        {
          paddingTop: topInset,
          paddingBottom: Platform.OS === 'android' ? keyboardPadding : 0,
        },
      ]}>
      <StatusBar barStyle="light-content" backgroundColor={colors.surface} translucent />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.aiAvatar}>
              <Ionicons name="sparkles" size={18} color={colors.textInverse} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                Bhai
              </Text>
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                Jumble Sale AI • Verified Brand Partners
              </Text>
            </View>
          </View>
        </View>

        {/* Suggested Question Chips */}
        <View style={styles.chipsWrapper}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chipsScroll}>
            {contextualChips.map((chip, idx) => (
              <Pressable
                key={idx}
                style={styles.chip}
                onPress={() => handleSend(chip)}>
                <Text style={styles.chipText}>{chip}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        {/* Message History List */}
        {loadingHistory ? (
          <View style={styles.loaderWrap}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.loaderText}>Loading chat history...</Text>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id}
            style={{ flex: 1 }}
            contentContainerStyle={styles.messageList}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
            ListEmptyComponent={
              <View style={[styles.messageRow, styles.messageRowAI]}>
                <View style={styles.messageAvatar}>
                  <Ionicons name="sparkles" size={14} color={colors.primary} />
                </View>
                <View style={[styles.bubble, styles.bubbleAI]}>
                  <Text style={[styles.bubbleText, styles.bubbleTextAI]}>
                    {createWelcomeMessage().content}
                  </Text>
                </View>
              </View>
            }
            renderItem={({ item }) => {
              const isUser = item.role === 'user';
              return (
                <View
                  style={[
                    styles.messageRow,
                    isUser ? styles.messageRowUser : styles.messageRowAI,
                  ]}>
                  {!isUser && (
                    <View style={styles.messageAvatar}>
                      <Ionicons name="sparkles" size={14} color={colors.primary} />
                    </View>
                  )}

                  <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAI]}>
                    <Text style={[styles.bubbleText, isUser ? styles.bubbleTextUser : styles.bubbleTextAI]}>
                      {item.content}
                    </Text>

                    {/* Tappable In-Chat Deal Cards */}
                    {item.deals && item.deals.length > 0 && (
                      <View style={styles.dealCardsContainer}>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.dealCardsScroll}>
                          {item.deals.map((deal: any) => {
                            const brandName = deal.brand?.name || (deal as any).brand_name || 'Partner Brand';
                            const imageUri = deal.image_urls?.[0];
                            const origPrice = deal.original_price || 0;
                            const discPrice =
                              deal.discount_price ||
                              (origPrice && deal.discount_pct
                                ? Math.round(origPrice * (1 - deal.discount_pct / 100))
                                : origPrice);
                            const savings = origPrice > discPrice ? origPrice - discPrice : 0;
                            const expiryLabel = deal.end_date
                              ? `Until ${new Date(deal.end_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
                              : 'Limited Time Offer';

                            return (
                              <Pressable
                                key={deal.id}
                                style={styles.inChatDealCard}
                                onPress={() => handleDealCardPress(deal.id)}>
                                <View style={{ position: 'relative' }}>
                                  {imageUri ? (
                                    <Image
                                      source={{ uri: imageUri }}
                                      style={styles.dealCardThumb}
                                      contentFit="cover"
                                      transition={200}
                                      cachePolicy="memory-disk"
                                    />
                                  ) : (
                                    <View style={styles.dealCardThumbPlaceholder}>
                                      <Ionicons name="pricetag" size={20} color={colors.primary} />
                                    </View>
                                  )}
                                  <View style={styles.cardBadgesOverlay}>
                                    <View style={styles.discountBadge}>
                                      <Text style={styles.discountBadgeText}>
                                        {deal.discount_pct}% OFF
                                      </Text>
                                    </View>
                                    {savings > 0 && (
                                      <View style={styles.savingsBadge}>
                                        <Text style={styles.savingsBadgeText}>
                                          Save Rs. {savings.toLocaleString()}
                                        </Text>
                                      </View>
                                    )}
                                  </View>
                                </View>

                                <View style={styles.dealCardInfo}>
                                  <Text style={styles.dealCardBrand} numberOfLines={1}>
                                    {brandName}
                                  </Text>
                                  <Text style={styles.dealCardTitle} numberOfLines={2}>
                                    {deal.title}
                                  </Text>

                                  <View style={styles.priceRow}>
                                    <Text style={styles.dealCardPrice}>
                                      Rs. {discPrice.toLocaleString()}
                                    </Text>
                                    {origPrice > discPrice && (
                                      <Text style={styles.dealCardOrigPrice}>
                                        Rs. {origPrice.toLocaleString()}
                                      </Text>
                                    )}
                                  </View>

                                  <View style={styles.expiryRow}>
                                    <Ionicons name="time-outline" size={11} color={colors.warning} />
                                    <Text style={styles.expiryText}>{expiryLabel}</Text>
                                  </View>

                                  <View style={styles.cardActionRow}>
                                    <Pressable
                                      style={styles.claimBtn}
                                      onPress={() => handleDealCardPress(deal.id)}>
                                      <Ionicons name="flash" size={11} color="#0D1117" />
                                      <Text style={styles.claimBtnText}>Claim Deal</Text>
                                    </Pressable>

                                    <Pressable
                                      style={styles.shareIconBtn}
                                      onPress={(e) => handleShareDeal(deal, e)}>
                                      <Ionicons name="share-social-outline" size={13} color={colors.textSecondary} />
                                    </Pressable>
                                  </View>
                                </View>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>
                    )}
                  </View>
                </View>
              );
            }}
            ListFooterComponent={
              loading ? (
                <View style={styles.typingRow}>
                  <View style={styles.messageAvatar}>
                    <Ionicons name="sparkles" size={14} color={colors.primary} />
                  </View>
                  <View style={styles.typingBubble}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.typingText}>Bhai is searching active deals...</Text>
                  </View>
                </View>
              ) : null
            }
          />
        )}

        {/* Input Bar */}
        <View style={styles.inputBar}>
          <TextInput
            style={styles.textInput}
            placeholder="Ask Bhai in English or Roman Urdu..."
            placeholderTextColor="#94A3B8"
            selectionColor={colors.primary}
            cursorColor={colors.primary}
            value={inputMessage}
            onChangeText={setInputMessage}
            onFocus={() => {
              setTimeout(() => {
                flatListRef.current?.scrollToEnd({ animated: true });
              }, 180);
            }}
            onSubmitEditing={() => handleSend()}
            returnKeyType="send"
            blurOnSubmit={false}
            multiline={false}
          />
          <Pressable
            style={[styles.sendBtn, !inputMessage.trim() && styles.sendBtnDisabled]}
            disabled={!inputMessage.trim() || loading}
            onPress={() => handleSend()}>
            <Ionicons name="arrow-up" size={20} color={colors.textInverse} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  aiAvatar: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: typography.h3.fontFamily,
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  headerSubtitle: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 12,
    color: colors.textMuted,
  },
  chipsWrapper: {
    backgroundColor: colors.surface,
    paddingVertical: spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  chipsScroll: {
    paddingHorizontal: spacing[4],
    gap: spacing[2],
  },
  chip: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.3)',
  },
  chipText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 12,
    color: colors.primary,
    fontWeight: '600',
  },
  loaderWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loaderText: {
    marginTop: spacing[2],
    fontFamily: typography.caption.fontFamily,
    color: colors.textMuted,
  },
  messageList: {
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    gap: spacing[3],
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
    maxWidth: '88%',
  },
  messageRowUser: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
  },
  messageRowAI: {
    alignSelf: 'flex-start',
  },
  messageAvatar: {
    width: 28,
    height: 28,
    borderRadius: radii.full,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  bubble: {
    padding: spacing[3],
    borderRadius: radii.lg,
  },
  bubbleUser: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: 2,
  },
  bubbleAI: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 2,
  },
  bubbleText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 14,
    lineHeight: 20,
  },
  bubbleTextUser: {
    color: colors.textInverse,
    fontWeight: '600',
  },
  bubbleTextAI: {
    color: colors.textPrimary,
  },
  dealCardsContainer: {
    marginTop: spacing[2],
    marginHorizontal: -spacing[2],
  },
  dealCardsScroll: {
    paddingHorizontal: spacing[2],
    gap: spacing[2],
  },
  inChatDealCard: {
    width: 215,
    backgroundColor: '#161922',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  dealCardThumb: {
    width: '100%',
    height: 105,
  },
  dealCardThumbPlaceholder: {
    width: '100%',
    height: 105,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBadgesOverlay: {
    position: 'absolute',
    top: 6,
    left: 6,
    right: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
  },
  discountBadge: {
    backgroundColor: colors.primary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  discountBadgeText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 10,
    fontWeight: '800',
    color: '#0D1117',
  },
  savingsBadge: {
    backgroundColor: 'rgba(34, 197, 94, 0.95)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  savingsBadgeText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 9,
    fontWeight: '800',
    color: '#0D1117',
  },
  dealCardInfo: {
    padding: spacing[2],
  },
  dealCardBrand: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
    marginBottom: 2,
  },
  dealCardTitle: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
    lineHeight: 16,
    minHeight: 32,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 4,
  },
  dealCardPrice: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 13,
    fontWeight: '800',
    color: '#22C55E',
  },
  dealCardOrigPrice: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 11,
    color: colors.textMuted,
    textDecorationLine: 'line-through',
  },
  expiryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  expiryText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 10,
    fontWeight: '600',
    color: colors.warning,
  },
  cardActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  claimBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: radii.sm,
  },
  claimBtnText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 11,
    fontWeight: '800',
    color: '#0D1117',
  },
  shareIconBtn: {
    width: 28,
    height: 28,
    borderRadius: radii.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginVertical: spacing[2],
  },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    backgroundColor: colors.surface,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border,
  },
  typingText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 12,
    color: colors.textMuted,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  textInput: {
    flex: 1,
    minHeight: 44,
    backgroundColor: '#090A0E',
    borderRadius: radii.full,
    paddingHorizontal: spacing[4],
    paddingVertical: Platform.OS === 'ios' ? 10 : 8,
    fontFamily: typography.caption.fontFamily,
    fontSize: 14,
    color: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#2E364D',
    textAlignVertical: 'center',
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    backgroundColor: colors.textMuted,
    opacity: 0.5,
  },
});
