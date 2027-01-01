import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { startTransition, useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View as RNView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Spinner, Text, View, XStack, YStack } from 'tamagui';

import { Artwork } from '@/components/ui/artwork';
import { MiniPlayer, MINI_PLAYER_HEIGHT } from '@/components/ui/mini-player';
import { showToast } from '@/components/ui/toast';
import { MaxContentWidth } from '@/constants/theme';
import { isLoggedIn } from '@/features/account/user-api';
import {
  fetchFollowedArtists,
  unfollowArtist,
  type FollowedArtist,
} from '@/features/artist/follow-api';
import { useHasTrack } from '@/features/player/store';
import { useIsDark, usePalette } from '@/hooks/use-palette';

type ScreenState = {
  loading: boolean;
  refreshing: boolean;
  loggedIn: boolean;
  items: FollowedArtist[];
  error: string;
};

export default function FollowedArtistsScreen() {
  const palette = usePalette();
  const isDark = useIsDark();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const hasTrack = useHasTrack();
  const requestIdRef = useRef(0);
  const [unfollowingId, setUnfollowingId] = useState<string | null>(null);
  const [state, setState] = useState<ScreenState>({
    loading: true,
    refreshing: false,
    loggedIn: isLoggedIn(),
    items: [],
    error: '',
  });

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (!isLoggedIn()) {
      setState({
        loading: false,
        refreshing: false,
        loggedIn: false,
        items: [],
        error: '',
      });
      return;
    }

    const requestId = ++requestIdRef.current;
    startTransition(() => {
      setState((current) => ({
        ...current,
        loading: mode === 'initial' && !current.items.length,
        refreshing: mode === 'refresh',
        loggedIn: true,
        error: '',
      }));
    });

    try {
      const items = await fetchFollowedArtists();
      if (requestId !== requestIdRef.current) {
        return;
      }
      startTransition(() => {
        setState({
          loading: false,
          refreshing: false,
          loggedIn: true,
          items,
          error: '',
        });
      });
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return;
      }
      startTransition(() => {
        setState((current) => ({
          ...current,
          loading: false,
          refreshing: false,
          error: error instanceof Error ? error.message : '关注歌手加载失败',
        }));
      });
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load('initial');
    }, [load])
  );

  const handleUnfollow = useCallback(
    async (artist: FollowedArtist) => {
      if (unfollowingId) {
        return;
      }
      setUnfollowingId(artist.id);
      try {
        await unfollowArtist(artist.id);
        setState((current) => ({
          ...current,
          items: current.items.filter((item) => item.id !== artist.id),
        }));
        showToast(`已取消关注 ${artist.name}`);
      } catch (error) {
        showToast(error instanceof Error ? error.message : '取消关注失败');
      } finally {
        setUnfollowingId(null);
      }
    },
    [unfollowingId]
  );

  function openArtist(artist: FollowedArtist) {
    router.push({
      pathname: '/artist/[id]',
      params: { id: artist.id, name: artist.name, avatar: artist.avatarUrl ?? '' },
    });
  }

  const listBottomInset = insets.bottom + (hasTrack ? MINI_PLAYER_HEIGHT + 26 : 16) + 16;
  const countText = state.loading
    ? '加载中…'
    : state.items.length
      ? `${state.items.length} 位歌手`
      : '';

  return (
    <View flex={1} backgroundColor={palette.background}>
      <LinearGradient
        colors={[isDark ? 'rgba(255, 126, 182, 0.16)' : 'rgba(255, 92, 158, 0.14)', 'transparent']}
        style={styles.headerGlow}
      />

      <FlatList
        data={state.items}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={state.refreshing}
            onRefresh={() => void load('refresh')}
            tintColor={palette.accent}
            colors={[palette.accent]}
            progressViewOffset={insets.top}
          />
        }
        contentContainerStyle={{
          alignSelf: 'center',
          width: '100%',
          maxWidth: MaxContentWidth,
          paddingHorizontal: 12,
          paddingTop: insets.top + 8,
          paddingBottom: listBottomInset,
        }}
        ListHeaderComponent={
          <YStack gap={14} paddingBottom={14} paddingHorizontal={4}>
            <XStack
              width={38}
              height={38}
              borderRadius={19}
              alignItems="center"
              justifyContent="center"
              backgroundColor={palette.card}
              borderWidth={StyleSheet.hairlineWidth}
              borderColor={palette.border}
              transition="quickest"
              pressStyle={{ opacity: 0.6, scale: 0.94 }}
              onPress={() => router.back()}>
              <Ionicons name="chevron-back" size={20} color={palette.text} />
            </XStack>
            <YStack gap={4}>
              <Text color={palette.text} fontSize={26} fontWeight="800" letterSpacing={0.3}>
                关注的歌手
              </Text>
              {countText ? (
                <Text color={palette.textTertiary} fontSize={12.5}>
                  {countText}
                </Text>
              ) : null}
            </YStack>
          </YStack>
        }
        ListEmptyComponent={
          state.loading ? (
            <YStack alignItems="center" paddingVertical={70}>
              <Spinner size="large" color={palette.accent} />
            </YStack>
          ) : !state.loggedIn ? (
            <YStack alignItems="center" paddingVertical={60} gap={14} paddingHorizontal={28}>
              <Ionicons name="person-circle-outline" size={42} color={palette.textTertiary} />
              <Text color={palette.textTertiary} fontSize={13} textAlign="center">
                登录后查看关注的歌手
              </Text>
              <XStack
                height={42}
                paddingHorizontal={26}
                borderRadius={21}
                alignItems="center"
                justifyContent="center"
                backgroundColor={palette.accent}
                transition="quickest"
                pressStyle={{ opacity: 0.8, scale: 0.97 }}
                onPress={() => router.push('/login')}>
                <Text color={palette.onAccent} fontSize={14} fontWeight="700">
                  去登录
                </Text>
              </XStack>
            </YStack>
          ) : state.error ? (
            <YStack alignItems="center" paddingVertical={60} gap={12} paddingHorizontal={28}>
              <Ionicons name="cloud-offline-outline" size={36} color={palette.textTertiary} />
              <Text color={palette.textTertiary} fontSize={13} textAlign="center">
                {state.error}
              </Text>
              <Text
                color={palette.accent}
                fontSize={14}
                fontWeight="600"
                pressStyle={{ opacity: 0.6 }}
                onPress={() => void load('initial')}
                suppressHighlighting>
                重试
              </Text>
            </YStack>
          ) : (
            <YStack alignItems="center" paddingVertical={60} gap={10}>
              <Ionicons name="people-outline" size={38} color={palette.textTertiary} />
              <Text color={palette.textTertiary} fontSize={13}>
                还没有关注任何歌手
              </Text>
            </YStack>
          )
        }
        renderItem={({ item }) => {
          const busy = unfollowingId === item.id;
          return (
            <XStack
              alignItems="center"
              gap={12}
              padding={10}
              marginBottom={8}
              borderRadius={18}
              backgroundColor={palette.card}
              borderWidth={StyleSheet.hairlineWidth}
              borderColor={palette.border}>
              <XStack
                flex={1}
                alignItems="center"
                gap={12}
                transition="quickest"
                pressStyle={{ opacity: 0.65 }}
                onPress={() => openArtist(item)}>
                <Artwork uri={item.avatarUrl} size={52} circle />
                <YStack flex={1} gap={2}>
                  <Text color={palette.text} fontSize={15} fontWeight="600" numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text color={palette.textTertiary} fontSize={11.5}>
                    歌手
                  </Text>
                </YStack>
              </XStack>

              <XStack
                height={30}
                paddingHorizontal={11}
                alignItems="center"
                justifyContent="center"
                borderRadius={999}
                backgroundColor={palette.cardAlt}
                borderWidth={StyleSheet.hairlineWidth}
                borderColor={palette.border}
                opacity={busy ? 0.6 : 1}
                transition="quickest"
                pressStyle={{ opacity: 0.65, scale: 0.97 }}
                disabled={Boolean(unfollowingId)}
                onPress={() => void handleUnfollow(item)}>
                {busy ? (
                  <Spinner size="small" color={palette.textSecondary} />
                ) : (
                  <Text color={palette.textSecondary} fontSize={12.5} fontWeight="600">
                    取消关注
                  </Text>
                )}
              </XStack>
            </XStack>
          );
        }}
      />

      <RNView
        pointerEvents="box-none"
        style={[styles.miniDock, { bottom: Math.max(insets.bottom, 12) }]}>
        <RNView pointerEvents="box-none" style={styles.miniDockInner}>
          <MiniPlayer />
        </RNView>
      </RNView>
    </View>
  );
}

const styles = StyleSheet.create({
  headerGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 320,
  },
  miniDock: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  miniDockInner: {
    width: '100%',
    maxWidth: 680,
  },
});
