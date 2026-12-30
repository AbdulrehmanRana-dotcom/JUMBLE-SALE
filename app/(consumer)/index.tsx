import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthRequiredModal } from '@/components/ui/AuthRequiredModal';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { NotificationCenterModal } from '@/components/notifications/NotificationCenterModal';
import { CategoryChip } from '@/components/ui/CategoryChip';
import { DealCard } from '@/components/ui/DealCard';
import { CommentsSheetModal } from '@/components/ui/CommentsSheetModal';
import { EmptyState } from '@/components/ui/EmptyState';
import { FilterModal, FilterState } from '@/components/ui/FilterModal';
import { Input } from '@/components/ui/Input';
import { DealCardSkeleton } from '@/components/ui/Skeleton';
import { ShareDealModal, type ShareDealData } from '@/components/ui/ShareDealModal';
import { useToast } from '@/components/ui/Toast';
import {
  getLikedDealIds,
  getRecentlyViewedDeals,
  getSavedDealIds,
  recordDealShare,
  recordDealView,
  toggleDealLike,
  toggleDealSave,
} from '@/lib/activityStore';
import { getFollowedBrandIds, toggleFollowBrand } from '@/lib/followStore';
import { rankInstagramStyleFeed, type RankedFeedDeal } from '@/lib/homeFeed';
import {
  callServerGetBatchInteractions,
  connectInteractionsSSE,
} from '@/lib/serverApi';
import { getLocalBrands, KHAADI_BRAND } from '@/lib/brandStore';
import { DEFAULT_CATEGORIES, getLocalCategories } from '@/lib/categoryStore';
import { getLocalBrandDeals, isDealActive } from '@/lib/dealStore';
import { interactionLogger } from '@/lib/interactionLogger';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { onHomeTabReset } from '@/lib/tabEvents';
import { useAuth } from '@/providers/AuthProvider';
import type { Category, Deal } from '@/types/database.types';
import { colors, radii, spacing, typography } from '@/theme';

const PAGE_SIZE = 10;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_FILTERS: FilterState = {
  city: null,
  dealType: 'all',
  minDiscount: 0,
  sortBy: 'newest',
};

export default function ConsumerHomeScreen() {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [activeShareDeal, setActiveShareDeal] = useState<ShareDealData | null>(null);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);

  const flatListRef = useRef<FlatList>(null);

  // Instagram-style: Tapping Home in bottom nav scrolls feed back to top
  useEffect(() => {
    const unsubscribe = onHomeTabReset(() => {
      flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
    return unsubscribe;
  }, []);

  // Real user likes query from Supabase + local store
  const { data: likedDealIds = [], refetch: refetchLikedIds } = useQuery<string[]>({
    queryKey: ['user-likes', user?.id || 'guest'],
    queryFn: async () => {
      return getLikedDealIds(user?.id || 'guest');
    },
    staleTime: 10 * 1000,
  });

  // Real user saved deals query
  const { data: savedDealIds = [], refetch: refetchSavedIds } = useQuery<string[]>({
    queryKey: ['user-saved-deals', user?.id || 'guest'],
    queryFn: async () => {
      return getSavedDealIds(user?.id || 'guest');
    },
    staleTime: 10 * 1000,
  });

  // Real user followed brands query (powers Instagram-style feed priority)
  const { data: followedBrandIds = [], refetch: refetchFollowedIds } = useQuery<string[]>({
    queryKey: ['user-followed-brand-ids', user?.id || 'guest'],
    queryFn: () => getFollowedBrandIds(user?.id || 'guest'),
    staleTime: 0,
  });

  // Dynamic Interaction State for real-time Facebook-style live updates
  const [dynamicLikesMap, setDynamicLikesMap] = useState<Record<string, number>>({});
  const [dynamicCommentsMap, setDynamicCommentsMap] = useState<Record<string, number>>({});

  // Instagram-Style Comments Bottom Sheet Modal State
  const [commentsModalDeal, setCommentsModalDeal] = useState<Deal | any | null>(null);

  // Query live batch interactions from Node.js server
  const { data: batchInteractions, refetch: refetchInteractions } = useQuery<
    Record<string, { likes_count: number; comments_count: number }> | null
  >({
    queryKey: ['deals-batch-interactions'],
    queryFn: async () => {
      return callServerGetBatchInteractions();
    },
    refetchInterval: 12000,
    staleTime: 5000,
  });

  // Listen for real-time SSE push updates from Node.js backend
  useEffect(() => {
    const unsubscribe = connectInteractionsSSE((event) => {
      if (event.deal_id) {
        if (typeof event.likes_count === 'number') {
          setDynamicLikesMap((prev) => ({ ...prev, [event.deal_id!]: event.likes_count! }));
        }
        if (typeof event.comments_count === 'number') {
          setDynamicCommentsMap((prev) => ({ ...prev, [event.deal_id!]: event.comments_count! }));
        }
      }
    });
    return unsubscribe;
  }, []);

  const getDealLikes = (deal: Deal | any) => {
    const isUserLiked = likedDealIds.includes(deal.id);
    let count = 0;
    if (typeof dynamicLikesMap[deal.id] === 'number') {
      count = dynamicLikesMap[deal.id];
    } else if (batchInteractions?.[deal.id]?.likes_count !== undefined) {
      count = batchInteractions[deal.id].likes_count;
    } else if (typeof deal.likes_count === 'number') {
      count = deal.likes_count;
    }
    // If current user has liked this deal, count must be at least 1
    if (isUserLiked && count < 1) {
      count = 1;
    }
    return count;
  };

  const getDealComments = (deal: Deal | any) => {
    if (typeof dynamicCommentsMap[deal.id] === 'number') return dynamicCommentsMap[deal.id];
    if (batchInteractions?.[deal.id]?.comments_count !== undefined) return batchInteractions[deal.id].comments_count;
    if (typeof deal.comments_count === 'number') return deal.comments_count;
    return 0;
  };

  // Fetch Categories (Instant 0ms local fallback + 800ms remote check)
  const { data: categories = DEFAULT_CATEGORIES } = useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: async () => {
      const cats = await getLocalCategories();
      return Array.isArray(cats) && cats.length > 0 ? cats : DEFAULT_CATEGORIES;
    },
    initialData: DEFAULT_CATEGORIES,
    staleTime: 10 * 60 * 1000,
  });

  // Fetch Featured Deals (across all categories)
  const { data: featuredDeals = [] } = useQuery<any[]>({
    queryKey: ['featured-deals'],
    queryFn: async () => {
      const localDeals = await getLocalBrandDeals();
      return localDeals
        .filter(isDealActive)
        .sort((a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0));
    },
    staleTime: 5 * 60 * 1000,
  });

  const selectedCategoryObj = useMemo(
    () => categories.find((c) => c.id === selectedCategory),
    [categories, selectedCategory]
  );
  const selectedCategoryName = selectedCategoryObj?.name;

  const isDealInCategory = (d: any, targetCatId: string | null): boolean => {
    if (!targetCatId) return true;
    if (d.category_id === targetCatId) return true;
    const cat = categories.find((c) => c.id === targetCatId);
    if (!cat) return false;
    const catNameLower = cat.name.toLowerCase();
    const dealCategoryName = (
      d.category?.name ||
      d.category_name ||
      d.brand?.category ||
      ''
    ).toLowerCase();
    if (dealCategoryName && (dealCategoryName.includes(catNameLower) || catNameLower.includes(dealCategoryName))) {
      return true;
    }
    // Also check brand matching for common retail categories
    if (catNameLower.includes('footwear') || catNameLower.includes('shoes')) {
      return Boolean(d.brand_name?.toLowerCase().includes('bata') || /shoes|sneaker|footwear/i.test(d.title || ''));
    }
    if (catNameLower.includes('electronic') || catNameLower.includes('mobile')) {
      return Boolean(d.brand_name?.toLowerCase().includes('priceoye') || /phone|mobile|redmi|earbud/i.test(d.title || ''));
    }
    if (catNameLower.includes('food') || catNameLower.includes('dining')) {
      return Boolean(d.brand_name?.toLowerCase().includes('cheezious') || /pizza|burger|wings|combo/i.test(d.title || ''));
    }
    if (catNameLower.includes('beauty') || catNameLower.includes('cosmetic')) {
      return Boolean(d.brand_name?.toLowerCase().includes('saeed') || /rose water|skincare|oil|herbal/i.test(d.title || ''));
    }
    if (catNameLower.includes('grocery') || catNameLower.includes('supermarket')) {
      return Boolean(d.brand_name?.toLowerCase().includes('imtiaz') || /grocery|bachat|oil|ration/i.test(d.title || ''));
    }
    if (catNameLower.includes('home') || catNameLower.includes('living')) {
      return Boolean(d.brand_name?.toLowerCase().includes('habitt') || /bed|linen|pillow|decor/i.test(d.title || ''));
    }
    if (catNameLower.includes('fashion') || catNameLower.includes('apparel')) {
      return Boolean(/lawn|kurti|suit|streetwear|unstitched|khaadi|outfitters|gul ahmed/i.test(`${d.brand_name} ${d.title}`));
    }
    return false;
  };

  const categoryFeaturedDeals = useMemo(() => {
    if (!selectedCategory) {
      return featuredDeals.slice(0, 6);
    }
    return featuredDeals.filter((d) => isDealInCategory(d, selectedCategory));
  }, [featuredDeals, selectedCategory, categories]);

  // Infinite Scroll Instagram-Style Home Feed:
  // Tier 1: Followed brands' latest active deals first (created_at DESC)
  // Tier 2: Unfollowed discovery ranked by freshness decay + engagement + interest + diversity
  const followedKey = useMemo(() => [...followedBrandIds].sort().join(','), [followedBrandIds]);

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isRefetching,
    refetch,
  } = useInfiniteQuery<RankedFeedDeal[]>({
    queryKey: ['deals-feed', user?.id || 'guest', followedKey, selectedCategory, searchQuery, filters],
    queryFn: async ({ pageParam = 0 }) => {
      const offset = typeof pageParam === 'number' ? pageParam : 0;

      // 1. Live Supabase Instagram-style Feed RPC (authoritative cross-device ranking)
      if (isSupabaseConfigured) {
        try {
          const validUserId = user?.id && UUID_REGEX.test(user.id) ? user.id : null;
          const validFollowedIds = followedBrandIds.filter((bid) => UUID_REGEX.test(bid));
          const validCategoryId =
            selectedCategory && UUID_REGEX.test(selectedCategory) ? selectedCategory : null;

          const { data: rpcRows, error: rpcErr } = await (supabase as any).rpc('get_home_feed', {
            p_user_id: validUserId,
            p_followed_brand_ids: validFollowedIds,
            p_category_id: validCategoryId,
            p_city: filters.city || null,
            p_deal_type: filters.dealType || 'all',
            p_min_discount: filters.minDiscount || 0,
            p_search: searchQuery.trim() || null,
            p_sort_by: filters.sortBy || 'newest',
            p_limit: PAGE_SIZE,
            p_offset: offset,
          });

          if (!rpcErr && Array.isArray(rpcRows)) {
            if (rpcRows.length === 0) {
              return [];
            }
            return rpcRows.map((row: any) => ({
              id: row.id,
              brand_id: row.brand_id,
              brand_name: row.brand_name || 'Brand',
              brand: {
                id: row.brand_id,
                name: row.brand_name || 'Brand',
                logo_url: row.brand_logo || null,
                category: row.brand_category || row.category_name || 'Retail',
              },
              category_id: row.category_id || null,
              category: row.category_id
                ? { id: row.category_id, name: row.category_name || 'Retail', icon: null }
                : undefined,
              title: row.title,
              description: row.description || '',
              discount_pct: Number(row.discount_pct || 0),
              original_price: row.original_price != null ? Number(row.original_price) : null,
              discount_price: row.discount_price != null ? Number(row.discount_price) : null,
              promo_code: row.promo_code || null,
              banner_url: row.banner_url || row.image_urls?.[0] || null,
              buy_url: row.buy_url || row.website_url || null,
              website_url: row.website_url || row.buy_url || null,
              deal_type: row.deal_type || 'online',
              city: row.city || null,
              image_urls: Array.isArray(row.image_urls) ? row.image_urls : [],
              terms: row.terms || null,
              status: row.status || 'active',
              rejection_reason: null,
              embedding: null,
              start_date: row.start_date,
              end_date: row.end_date,
              created_at: row.created_at,
              updated_at: row.updated_at,
              is_pinned: Boolean(row.is_pinned),
              is_followed: Boolean(row.is_followed),
              likes_count: Number(row.likes_count || 0),
              comments_count: Number(row.comments_count || 0),
              feed_score: typeof row.feed_score === 'number' ? row.feed_score : 0,
              feed_reason: row.feed_reason || null,
            })) as RankedFeedDeal[];
          }
          if (!rpcErr && offset > 0) {
            return [];
          }
        } catch {
          // Fall through cleanly to local ranked feed
        }
      }

      // 2. Local Ranked Fallback (exact same Instagram-style algorithm)
      const [localDeals, localBrands, recentlyViewed] = await Promise.all([
        getLocalBrandDeals(),
        getLocalBrands(),
        getRecentlyViewedDeals().catch(() => []),
      ]);

      const activeLocal = localDeals.filter(isDealActive).map((d) => {
        const brandMatch =
          (d as any).brand && (d as any).brand.name !== 'Featured Brand'
            ? (d as any).brand
            : localBrands.find((b) => b.id === d.brand_id) || KHAADI_BRAND;
        return {
          ...d,
          brand: brandMatch,
          brand_name: brandMatch.name,
        };
      });

      let filteredLocal = [...activeLocal];

      if (selectedCategory) {
        filteredLocal = filteredLocal.filter((d) => isDealInCategory(d, selectedCategory));
      }

      if (filters.city) {
        filteredLocal = filteredLocal.filter(
          (d) =>
            !d.city ||
            d.city.toLowerCase() === 'all pakistan' ||
            d.city.toLowerCase() === filters.city!.toLowerCase()
        );
      }

      if (filters.dealType !== 'all') {
        filteredLocal = filteredLocal.filter((d) => d.deal_type === filters.dealType);
      }

      if (filters.minDiscount > 0) {
        filteredLocal = filteredLocal.filter((d) => (d.discount_pct || 0) >= filters.minDiscount);
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        filteredLocal = filteredLocal.filter(
          (d) =>
            d.title.toLowerCase().includes(q) ||
            d.description?.toLowerCase().includes(q) ||
            (d as any).brand?.name?.toLowerCase().includes(q)
        );
      }

      const ranked = rankInstagramStyleFeed(filteredLocal, {
        followedBrandIds,
        viewedDealIds: recentlyViewed.map((v) => v.id),
        interactionCounts: batchInteractions || undefined,
        sortBy: filters.sortBy,
      });

      return ranked.slice(offset, offset + PAGE_SIZE);
    },
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage || lastPage.length < PAGE_SIZE) return undefined;
      return allPages.length * PAGE_SIZE;
    },
    initialPageParam: 0,
    staleTime: 60 * 1000,
  });

  const deals = data?.pages.flatMap((page) => page) ?? [];

  const handleCardPress = (deal: Deal | any) => {
    interactionLogger.logInteraction(deal.id, 'view', user?.id);
    recordDealView(deal);
    router.push(`/(consumer)/deal/${deal.id}` as any);
  };

  const handleLikeToggle = async (deal: Deal) => {
    try {
      const effectiveUserId = user?.id || 'guest';
      const commenterName = user?.email ? user.email.split('@')[0] : 'Shopper';
      const isCurrentlyLiked = likedDealIds.includes(deal.id);
      const currentLikes = getDealLikes(deal);
      const optimisticCount = isCurrentlyLiked ? Math.max(0, currentLikes - 1) : Math.max(1, currentLikes + 1);
      setDynamicLikesMap((prev) => ({ ...prev, [deal.id]: optimisticCount }));

      const res = await toggleDealLike(
        deal.id,
        effectiveUserId,
        commenterName,
        deal.title,
        deal.brand_id
      );
      if (typeof res?.count === 'number') {
        setDynamicLikesMap((prev) => ({ ...prev, [deal.id]: res.count }));
      }
      if (res.isLiked) {
        toast.show('Liked deal! ❤️', 'success');
      } else {
        toast.show('Removed like', 'info');
      }
      refetchLikedIds();
      queryClient.invalidateQueries({ queryKey: ['user-likes'] });
      queryClient.invalidateQueries({ queryKey: ['deal-likes-count', deal.id] });
      queryClient.invalidateQueries({ queryKey: ['deal-detail', deal.id] });
      queryClient.invalidateQueries({ queryKey: ['deals-feed'] });
      queryClient.invalidateQueries({ queryKey: ['deals-batch-interactions'] });
    } catch {
      toast.show('Could not update like', 'error');
    }
  };

  const handleFollowToggle = async (brandId: string, brandName: string) => {
    try {
      const effectiveUserId = user?.id || 'guest';
      const userName = user?.email ? user.email.split('@')[0] : 'Shopper';
      const res = await toggleFollowBrand(brandId, effectiveUserId, brandName, userName);
      if (res.isFollowed) {
        toast.show(`Following ${brandName}! Latest deals will show first.`, 'success');
      } else {
        toast.show(`Unfollowed ${brandName}`, 'info');
      }
      await refetchFollowedIds();
      queryClient.invalidateQueries({ queryKey: ['user-followed-brand-ids'] });
      queryClient.invalidateQueries({ queryKey: ['followed-brands-list'] });
      queryClient.invalidateQueries({ queryKey: ['profile-followed-brands'] });
      queryClient.invalidateQueries({ queryKey: ['profile-brands-count'] });
      queryClient.invalidateQueries({ queryKey: ['deals-feed'] });
    } catch {
      toast.show('Could not update follow status', 'error');
    }
  };

  const handleSaveToggle = async (deal: Deal | any) => {
    try {
      const effectiveUserId = user?.id || 'guest';
      const res = await toggleDealSave(deal.id, effectiveUserId);
      if (res.isSaved) {
        toast.show('Saved to your collection! 📌', 'success');
      } else {
        toast.show('Removed from saved collection', 'info');
      }
      refetchSavedIds();
      queryClient.invalidateQueries({ queryKey: ['user-saved-deal-ids'] });
      queryClient.invalidateQueries({ queryKey: ['profile-saved-count'] });
      queryClient.invalidateQueries({ queryKey: ['saved-deals-list'] });
    } catch {
      toast.show('Could not update saved status', 'error');
    }
  };

  const handleShare = (deal: Deal | any) => {
    if (!deal) return;
    setActiveShareDeal({
      id: deal.id,
      title: deal.title,
      discount_pct: deal.discount_pct,
      promo_code: deal.promo_code,
      brand_name: deal.brand?.name || deal.brand_name || 'Brand Partner',
      brand_logo: deal.brand?.logo_url || deal.brand_logo || null,
      image_url: deal.image_url || deal.image_urls?.[0] || null,
      price: deal.price,
      original_price: deal.original_price,
      brand_id: deal.brand_id || deal.brand?.id,
    });
    setShareModalOpen(true);
  };

  const formatExpiryLabel = (dateStr?: string) => {
    if (!dateStr) return 'Until Apr 5';
    try {
      const date = new Date(dateStr);
      return `Until ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
    } catch {
      return 'Until Apr 5';
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header with official Jumble Sale logo */}
      <View style={styles.headerBar}>
        <Image
          source={require('../../assets/images/jsale-logo.png')}
          style={styles.brandLogoImg}
          contentFit="contain"
          accessibilityLabel="Jumble Sale"
        />
        <View style={styles.headerActionsRow}>
          <Pressable
            style={styles.iconSquareBtn}
            onPress={() => setFilterModalOpen(true)}>
            <Ionicons name="search-outline" size={20} color="#FFFFFF" />
          </Pressable>

          <NotificationBell
            role="consumer"
            userId={user?.id}
            onPress={() => setNotificationsModalOpen(true)}
            style={styles.iconSquareBtn}
          />
        </View>
      </View>

      <FlatList
        ref={flatListRef}
        data={deals}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={refetch}
            tintColor={colors.primary}
          />
        }
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage) {
            fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View style={styles.headerComponent}>
            {/* Search Input Bar */}
            <View style={styles.searchRow}>
              <View style={{ flex: 1 }}>
                <Input
                  placeholder="Search sales, brands, or deals..."
                  leftIcon="search-outline"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
              </View>
              <Pressable
                style={[
                  styles.filterBtn,
                  (filters.city || filters.minDiscount > 0 || filters.dealType !== 'all') &&
                    styles.filterBtnActive,
                ]}
                onPress={() => setFilterModalOpen(true)}>
                <Ionicons
                  name="options-outline"
                  size={20}
                  color={
                    filters.city || filters.minDiscount > 0 || filters.dealType !== 'all'
                      ? colors.textInverse
                      : colors.textPrimary
                  }
                />
              </Pressable>
            </View>

            {/* Category Pills */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoriesRow}>
              <CategoryChip
                label="All"
                selected={selectedCategory === null}
                onPress={() => setSelectedCategory(null)}
              />
              {categories.map((cat) => (
                <CategoryChip
                  key={cat.id}
                  label={cat.name}
                  icon={(cat.icon as any) || 'pricetag-outline'}
                  selected={selectedCategory === cat.id}
                  onPress={() => setSelectedCategory(cat.id)}
                />
              ))}
            </ScrollView>

            {/* Instagram-Style Feed Header */}
            <View style={styles.aiSectionHeader}>
              <View style={styles.aiTitleRow}>
                <View style={styles.sparkleIconWrap}>
                  <Ionicons name="sparkles" size={16} color={colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitle}>
                    {selectedCategoryName ? `${selectedCategoryName} Feed` : 'For You'}
                  </Text>
                  <Text style={styles.aiSectionSubtitle} numberOfLines={1}>
                    {followedBrandIds.length > 0
                      ? 'Followed brands first • Then trending discovery'
                      : 'Latest & trending verified sales in Pakistan'}
                  </Text>
                </View>
              </View>

              <Pressable
                style={styles.personalizeBtn}
                onPress={() => router.push('/(consumer)/onboarding' as any)}>
                <Ionicons name="options-outline" size={13} color={colors.primary} />
                <Text style={styles.personalizeBtnText}>Preferences</Text>
              </Pressable>
            </View>
          </View>
        }
        ListEmptyComponent={
          isLoading ? (
            <View style={styles.skeletonList}>
              <DealCardSkeleton />
              <DealCardSkeleton />
              <DealCardSkeleton />
            </View>
          ) : (
            <EmptyState
              title={
                selectedCategoryName
                  ? `No Deals in ${selectedCategoryName}`
                  : 'No Deals Available Right Now'
              }
              description={
                selectedCategoryName
                  ? `There are currently no active promotions in ${selectedCategoryName}. Explore another category or view all active deals.`
                  : 'No deals available right now. Check back later!'
              }
              icon="pricetag-outline"
              actionLabel="View All Deals"
              onAction={() => {
                setSearchQuery('');
                setSelectedCategory(null);
                setFilters(DEFAULT_FILTERS);
              }}
            />
          )
        }
        ListFooterComponent={
          isFetchingNextPage ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : null
        }
        renderItem={({ item }) => {
          interactionLogger.logInteraction(item.id, 'view', user?.id);
          const itemBrandName = item.brand?.name || item.brand_name || 'Khaadi';
          const isBrandFollowed = Boolean(
            (item as RankedFeedDeal).is_followed || followedBrandIds.includes(item.brand_id)
          );

          return (
            <View style={styles.dealItemContainer}>
              <DealCard
                title={item.title}
                brandName={itemBrandName}
                brandLogo={item.brand?.logo_url}
                discountLabel={`${item.discount_pct}% OFF`}
                isSponsored={Boolean(item.is_pinned)}
                price={(item as any).price || (item as any).discount_price || null}
                originalPrice={(item as any).original_price || null}
                imageUri={item.image_urls?.[0]}
                expiresLabel={formatExpiryLabel(item.end_date)}
                liked={likedDealIds.includes(item.id)}
                saved={savedDealIds.includes(item.id)}
                isFollowed={isBrandFollowed}
                feedReason={(item as RankedFeedDeal).feed_reason}
                likesCount={getDealLikes(item)}
                commentsCount={getDealComments(item)}
                onPress={() => handleCardPress(item)}
                onToggleLike={() => handleLikeToggle(item)}
                onToggleSave={() => handleSaveToggle(item)}
                onToggleFollow={() => handleFollowToggle(item.brand_id, itemBrandName)}
                onShare={() => handleShare(item)}
                onCommentPress={() => setCommentsModalDeal(item)}
              />
            </View>
          );
        }}
      />

      {/* Filter Modal */}
      <FilterModal
        visible={filterModalOpen}
        onClose={() => setFilterModalOpen(false)}
        filters={filters}
        onApply={(newFilters) => setFilters(newFilters)}
        onReset={() => setFilters(DEFAULT_FILTERS)}
      />

      {/* Guest Auth Prompt Modal */}
      <AuthRequiredModal
        visible={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
      />

      {/* In-App Notification Center Modal */}
      <NotificationCenterModal
        visible={notificationsModalOpen}
        onClose={() => setNotificationsModalOpen(false)}
        role="consumer"
        userId={user?.id}
      />

      {/* Social Deal Share Modal */}
      <ShareDealModal
        visible={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        deal={activeShareDeal}
      />

      {/* Instagram-Style Comments Bottom Sheet Modal */}
      <CommentsSheetModal
        visible={Boolean(commentsModalDeal)}
        deal={commentsModalDeal}
        onClose={() => setCommentsModalDeal(null)}
        onCommentAdded={(newComment, totalComments) => {
          if (commentsModalDeal) {
            setDynamicCommentsMap((prev) => ({
              ...prev,
              [commentsModalDeal.id]: totalComments,
            }));
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#090A0E',
  },
  headerBar: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
  brandLogoImg: {
    width: 122,
    height: 44,
  },
  brandTitleText: {
    ...typography.h1,
    fontSize: 26,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  iconSquareBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#141721',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#202432',
    position: 'relative',
  },
  notificationDot: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FF4500',
  },
  notificationBtn: {
    padding: spacing[2],
  },
  listContent: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[8],
    gap: spacing[4],
  },
  headerComponent: {
    gap: spacing[4],
    marginBottom: spacing[2],
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[2],
  },
  filterBtn: {
    width: 48,
    height: 48,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  categoriesRow: {
    gap: spacing[2],
  },
  section: {
    gap: spacing[2],
  },
  sectionTitle: {
    ...typography.label,
    color: colors.textPrimary,
  },
  featuredRow: {
    gap: spacing[3],
  },
  featuredCardWrap: {
    width: 280,
  },
  aiSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing[1],
  },
  aiTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    flex: 1,
  },
  sparkleIconWrap: {
    width: 32,
    height: 32,
    borderRadius: radii.full,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiSectionSubtitle: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 1,
  },
  personalizeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.primaryLight,
  },
  personalizeBtnText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  recsCardWrap: {
    width: 280,
    position: 'relative',
  },
  aiReasonChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radii.full,
    alignSelf: 'flex-start',
    marginBottom: 6,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.3)',
  },
  aiReasonChipText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },

  aiEmptyStateCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing[5],
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    gap: spacing[2],
  },
  aiEmptyStateTitle: {
    fontFamily: typography.bodyMedium.fontFamily,
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  aiEmptyStateText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  setPrefBtn: {
    marginTop: spacing[2],
    backgroundColor: colors.primary,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    borderRadius: radii.full,
  },
  setPrefBtnText: {
    fontFamily: typography.caption.fontFamily,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textInverse,
  },
  dealItemContainer: {
    marginBottom: spacing[1],
  },
  skeletonList: {
    gap: spacing[4],
    paddingVertical: spacing[4],
  },
  footerLoader: {
    paddingVertical: spacing[4],
    alignItems: 'center',
  },
});
