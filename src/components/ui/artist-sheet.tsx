import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet, Spinner, Text, XStack, YStack } from 'tamagui';

import { Artwork } from '@/components/ui/artwork';
import { showToast } from '@/components/ui/toast';
import { isLoggedIn } from '@/features/account/user-api';
import { resolveArtistByName, splitArtistNames } from '@/features/artist/artist-api';
import {
  fetchFollowedArtists,
  followArtist,
  unfollowArtist,
} from '@/features/artist/follow-api';
import { usePalette } from '@/hooks/use-palette';

type ArtistSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  artistText: string;
};

type ArtistRow = {
  key: string;
  name: string;
  id: string | null;
  avatarUrl: string | null;
  followed: boolean;
  followBusy: boolean;
  resolving: boolean;
};

// 与播放队列弹层保持同一最大高度上限。
const SHEET_MAX_HEIGHT_RATIO = 0.68;
const SHEET_HEADER_HEIGHT = 78;

export function ArtistSheet({ open, onOpenChange, artistText }: ArtistSheetProps) {
  const palette = usePalette();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [rows, setRows] = useState<ArtistRow[]>([]);
  const frameBottomPadding = Math.max(insets.bottom, 16) + 6;
  const maxListHeight = Math.max(
    120,
    windowHeight * SHEET_MAX_HEIGHT_RATIO - SHEET_HEADER_HEIGHT - frameBottomPadding
  );

  useEffect(() => {
    if (!open) {
      return;
    }

    const names = splitArtistNames(artistText);
    if (!names.length) {
      setRows([]);
      return;
    }

    let cancelled = false;
    setRows(
      names.map((name, index) => ({
        key: `${index}-${name}`,
        name,
        id: null,
        avatarUrl: null,
        followed: false,
        followBusy: false,
        resolving: true,
      }))
    );

    void (async () => {
      const followedPromise = isLoggedIn()
        ? fetchFollowedArtists().catch(() => [])
        : Promise.resolve([]);
      const [resolved, followed] = await Promise.all([
        Promise.all(names.map((name) => resolveArtistByName(name).catch(() => null))),
        followedPromise,
      ]);
      if (cancelled) {
        return;
      }

      const followedIds = new Set(followed.map((item) => item.id));
      setRows(
        names.map((name, index) => {
          const artist = resolved[index];
          return {
            key: `${index}-${name}`,
            name,
            id: artist?.id ?? null,
            avatarUrl: artist?.avatarUrl ?? null,
            followed: artist ? followedIds.has(artist.id) : false,
            followBusy: false,
            resolving: false,
          };
        })
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [artistText, open]);

  async function handleToggleFollow(row: ArtistRow) {
    if (!row.id || row.followBusy || row.resolving) {
      return;
    }
    if (!isLoggedIn()) {
      showToast('请先登录后再关注');
      return;
    }

    setRows((current) =>
      current.map((item) => (item.key === row.key ? { ...item, followBusy: true } : item))
    );
    try {
      if (row.followed) {
        await unfollowArtist(row.id);
      } else {
        await followArtist(row.id);
      }
      setRows((current) =>
        current.map((item) =>
          item.key === row.key
            ? { ...item, followed: !row.followed, followBusy: false }
            : item
        )
      );
      showToast(row.followed ? `已取消关注 ${row.name}` : `已关注 ${row.name}`);
    } catch (error) {
      setRows((current) =>
        current.map((item) => (item.key === row.key ? { ...item, followBusy: false } : item))
      );
      showToast(error instanceof Error ? error.message : '操作失败');
    }
  }

  function openProfile(row: ArtistRow) {
    if (row.resolving) {
      return;
    }
    if (!row.id) {
      showToast('未找到该歌手');
      return;
    }
    onOpenChange(false);
    router.push({
      pathname: '/artist/[id]',
      params: { id: row.id, name: row.name, avatar: row.avatarUrl ?? '' },
    });
  }

  const resolving = rows.some((row) => row.resolving);

  return (
    <Sheet
      modal={false}
      open={open}
      onOpenChange={onOpenChange}
      snapPointsMode="fit"
      dismissOnSnapToBottom
      transition="medium"
      zIndex={100000}>
      <Sheet.Overlay
        transition="quick"
        backgroundColor="rgba(8, 8, 14, 0.42)"
        enterStyle={{ opacity: 0 }}
        exitStyle={{ opacity: 0 }}
      />
      <Sheet.Handle backgroundColor={palette.cardAlt} width={40} alignSelf="center" />
      <Sheet.Frame
        backgroundColor={palette.card}
        borderTopLeftRadius={26}
        borderTopRightRadius={26}
        paddingTop="$3"
        paddingBottom={frameBottomPadding}>
        <YStack paddingHorizontal="$4" paddingBottom="$3" gap={2}>
          <Text color={palette.text} fontSize={17} fontWeight="700">
            本歌曲的歌手
          </Text>
          <Text color={palette.textTertiary} fontSize={12}>
            {resolving ? '正在查找歌手…' : `共 ${rows.length} 位`}
          </Text>
        </YStack>

        <ScrollView
          showsVerticalScrollIndicator={false}
          bounces={false}
          style={{ maxHeight: maxListHeight }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
          {rows.length ? (
            rows.map((row) => (
              <XStack
                key={row.key}
                alignItems="center"
                gap={10}
                paddingVertical={8}
                paddingHorizontal={10}
                borderRadius={16}
                backgroundColor={palette.cardAlt}>
                <XStack
                  flex={1}
                  alignItems="center"
                  gap={12}
                  transition="quickest"
                  pressStyle={{ opacity: 0.65 }}
                  onPress={() => openProfile(row)}>
                  <Artwork uri={row.avatarUrl} size={46} circle />
                  <YStack flex={1} gap={2}>
                    <Text color={palette.text} fontSize={15} fontWeight="600" numberOfLines={2}>
                      {row.name}
                    </Text>
                    <Text color={palette.textTertiary} fontSize={11.5}>
                      {row.resolving ? '正在查找…' : row.id ? '歌手' : '未找到匹配歌手'}
                    </Text>
                  </YStack>
                </XStack>

                {row.resolving ? (
                  <Spinner size="small" color={palette.textTertiary} />
                ) : row.id ? (
                  <XStack
                    height={32}
                    minWidth={68}
                    paddingHorizontal={14}
                    alignItems="center"
                    justifyContent="center"
                    borderRadius={999}
                    backgroundColor={row.followed ? palette.card : palette.accent}
                    borderWidth={row.followed ? StyleSheet.hairlineWidth : 0}
                    borderColor={palette.border}
                    opacity={row.followBusy ? 0.6 : 1}
                    transition="quickest"
                    pressStyle={{ opacity: 0.7, scale: 0.96 }}
                    onPress={() => void handleToggleFollow(row)}>
                    {row.followBusy ? (
                      <Spinner
                        size="small"
                        color={row.followed ? palette.textSecondary : palette.onAccent}
                      />
                    ) : (
                      <Text
                        color={row.followed ? palette.textSecondary : palette.onAccent}
                        fontSize={13}
                        fontWeight="700">
                        {row.followed ? '已关注' : '关注'}
                      </Text>
                    )}
                  </XStack>
                ) : null}
              </XStack>
            ))
          ) : (
            <YStack alignItems="center" paddingVertical={24}>
              <Text color={palette.textTertiary} fontSize={13}>
                暂无歌手信息
              </Text>
            </YStack>
          )}
        </ScrollView>
      </Sheet.Frame>
    </Sheet>
  );
}
