import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View as RNView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet, Spinner, Text, View, XStack, YStack } from 'tamagui';

import { showToast } from '@/components/ui/toast';
import { isLoggedIn } from '@/features/account/user-api';
import {
  fetchCommentReplies,
  fetchSongComments,
  sendFloorReply,
  sendSongComment,
  setCommentLike,
  uploadCommentImage,
  type CommentImage,
  type SongComment,
} from '@/features/comments/comment-api';
import type { PlayerTrack } from '@/features/player/types';
import { usePalette } from '@/hooks/use-palette';
import { formatPlayCount } from '@/lib/format';

const PAGE_SIZE = 20;
const COMMENT_LIKE_COLOR = '#FF3B5C';

type CommentSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  track: PlayerTrack | null;
};

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

type PendingCommentImage = {
  uri: string;
  base64: string;
  width: number;
  height: number;
  mimeType: string;
};

function formatCommentTime(value: string): string {
  const text = value.trim();
  if (!text) {
    return '';
  }

  const parts = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (parts) {
    return Number(parts[1]) === new Date().getFullYear()
      ? `${parts[2]}-${parts[3]}`
      : `${parts[1]}-${parts[2]}-${parts[3]}`;
  }

  return text;
}

function CommentAvatar({ uri, size = 36 }: { uri: string | null; size?: number }) {
  const palette = usePalette();

  return (
    <View
      width={size}
      height={size}
      borderRadius={size / 2}
      overflow="hidden"
      alignItems="center"
      justifyContent="center"
      backgroundColor={palette.cardAlt}
      flexShrink={0}>
      {uri ? (
        <Image source={{ uri }} style={{ width: size, height: size }} contentFit="cover" transition={150} />
      ) : (
        <Ionicons name="person" size={Math.round(size * 0.5)} color={palette.textTertiary} />
      )}
    </View>
  );
}

function CommentRow({
  item,
  onReply,
  onLike,
  onImagePress,
}: {
  item: SongComment;
  onReply?: (comment: SongComment) => void;
  onLike?: (comment: SongComment) => void;
  onImagePress?: (images: CommentImage[], index: number) => void;
}) {
  const palette = usePalette();

  return (
    <XStack gap={10} paddingVertical={10}>
      <CommentAvatar uri={item.userPic} />
      <YStack flex={1} gap={4}>
        <XStack alignItems="center" gap={6}>
          <Text flex={1} color={palette.textSecondary} fontSize={12.5} fontWeight="600" numberOfLines={1}>
            {item.userName}
          </Text>
          <Text color={palette.textTertiary} fontSize={11}>
            {formatCommentTime(item.timeText)}
          </Text>
        </XStack>

        {item.isReply && item.replyToName ? (
          <Text color={palette.textTertiary} fontSize={12.5} numberOfLines={1}>
            回复{' '}
            <Text color={palette.accent} fontWeight="600">
              @{item.replyToName}
            </Text>
          </Text>
        ) : null}

        {item.content ? (
          <Text color={palette.text} fontSize={14.5} lineHeight={21}>
            {item.content}
          </Text>
        ) : null}

        {item.images.length ? (
          <XStack flexWrap="wrap" gap={6} marginTop={2}>
            {item.images.map((image, index) => (
              <XStack
                key={`${image.url}-${index}`}
                width={78}
                height={78}
                borderRadius={10}
                overflow="hidden"
                backgroundColor={palette.cardAlt}
                transition="quickest"
                pressStyle={{ opacity: 0.75, scale: 0.97 }}
                onPress={() => onImagePress?.(item.images, index)}>
                <Image
                  source={{ uri: image.url }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={150}
                />
              </XStack>
            ))}
          </XStack>
        ) : null}

        <XStack alignItems="center" gap={16} marginTop={2}>
          <XStack
            alignItems="center"
            gap={4}
            transition="quickest"
            pressStyle={{ opacity: 0.6, scale: 0.94 }}
            onPress={() => onLike?.(item)}>
            <Ionicons
              name={item.liked ? 'heart' : 'heart-outline'}
              size={13.5}
              color={item.liked ? COMMENT_LIKE_COLOR : palette.textTertiary}
            />
            <Text
              color={item.liked ? COMMENT_LIKE_COLOR : palette.textTertiary}
              fontSize={11.5}>
              {formatPlayCount(item.likeCount) || '0'}
            </Text>
          </XStack>
          {onReply ? (
            <XStack
              alignItems="center"
              gap={4}
              transition="quickest"
              pressStyle={{ opacity: 0.6 }}
              onPress={() => onReply(item)}>
              <Ionicons name="chatbubble-outline" size={12.5} color={palette.textTertiary} />
              <Text color={palette.textTertiary} fontSize={11.5}>
                {item.replyCount > 0 ? `${formatPlayCount(item.replyCount)} 条回复` : '回复'}
              </Text>
            </XStack>
          ) : null}
        </XStack>
      </YStack>
    </XStack>
  );
}

function StateHint({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: 'chatbubbles-outline' | 'lock-closed-outline';
  title: string;
  subtitle: string;
  onPress?: () => void;
}) {
  const palette = usePalette();

  return (
    <YStack
      flex={1}
      alignItems="center"
      justifyContent="center"
      gap={8}
      pressStyle={onPress ? { opacity: 0.65 } : undefined}
      onPress={onPress}>
      <Ionicons name={icon} size={34} color={palette.textTertiary} />
      <Text color={palette.textSecondary} fontSize={15.5} fontWeight="600">
        {title}
      </Text>
      <Text color={palette.textTertiary} fontSize={12.5}>
        {subtitle}
      </Text>
    </YStack>
  );
}

export function CommentSheet({ open, onOpenChange, track }: CommentSheetProps) {
  const palette = usePalette();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const mixsongid = track?.albumAudioId ?? '';
  const frameHeight = Math.min(height * 0.82, 760);
  const bottomPadding = Math.max(insets.bottom, 12) + 4;

  const [sessionKey, setSessionKey] = useState('');
  const [loggedIn, setLoggedIn] = useState(() => isLoggedIn());
  const [comments, setComments] = useState<SongComment[]>([]);
  const [total, setTotal] = useState(0);
  const [specialId, setSpecialId] = useState('');
  const [resourceName, setResourceName] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<LoadStatus>('idle');
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [replyTarget, setReplyTarget] = useState<SongComment | null>(null);
  const [replies, setReplies] = useState<SongComment[]>([]);
  const [replyPage, setReplyPage] = useState(1);
  const [replyHasMore, setReplyHasMore] = useState(false);
  const [replyStatus, setReplyStatus] = useState<LoadStatus>('idle');
  const [replyLoadingMore, setReplyLoadingMore] = useState(false);
  const [replyErrorMsg, setReplyErrorMsg] = useState('');

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingImages, setPendingImages] = useState<PendingCommentImage[]>([]);
  const [imageViewer, setImageViewer] = useState<{ images: CommentImage[]; index: number } | null>(
    null
  );
  const [viewerIndex, setViewerIndex] = useState(0);
  const replySeqRef = useRef(0);
  const likingIdsRef = useRef<Set<string>>(new Set());

  const openKey = open ? `${track?.hash ?? ''}|${mixsongid}` : '';
  if (openKey !== sessionKey) {
    setSessionKey(openKey);
    if (openKey) {
      likingIdsRef.current.clear();
      setLoggedIn(isLoggedIn());
      setImageViewer(null);
      setViewerIndex(0);
      setReplyTarget(null);
      setReplies([]);
      setReplyPage(1);
      setReplyHasMore(false);
      setReplyStatus('idle');
      setReplyLoadingMore(false);
      setReplyErrorMsg('');
      setInput('');
      setSending(false);
      setPendingImages([]);
      setComments([]);
      setTotal(0);
      setPage(1);
      setHasMore(false);
      setSpecialId('');
      setResourceName('');
      setErrorMsg('');
      setLoadingMore(false);
      setStatus(mixsongid ? 'loading' : 'ready');
    }
  }

  useEffect(() => {
    replySeqRef.current += 1;
    if (!open || !mixsongid) {
      return;
    }

    let cancelled = false;
    fetchSongComments({ mixsongid, page: 1, pagesize: PAGE_SIZE })
      .then((result) => {
        if (cancelled) {
          return;
        }
        setComments(result.comments);
        setTotal(result.total);
        setHasMore(result.hasMore);
        setSpecialId(result.specialId);
        setResourceName(result.name);
        setPage(1);
        setStatus('ready');
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setErrorMsg(error instanceof Error ? error.message : '评论加载失败');
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [open, mixsongid]);

  async function reloadComments() {
    if (!mixsongid) {
      return;
    }

    setStatus('loading');
    try {
      const result = await fetchSongComments({ mixsongid, page: 1, pagesize: PAGE_SIZE });
      setComments(result.comments);
      setTotal(result.total);
      setHasMore(result.hasMore);
      setSpecialId(result.specialId || specialId);
      setResourceName(result.name || resourceName);
      setPage(1);
      setStatus('ready');
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : '评论加载失败');
      setStatus('error');
    }
  }

  async function loadMoreComments() {
    if (!mixsongid || loadingMore || !hasMore || status !== 'ready') {
      return;
    }

    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const result = await fetchSongComments({ mixsongid, page: nextPage, pagesize: PAGE_SIZE });
      setComments((previous) => {
        const seen = new Set(previous.map((item) => item.id));
        return [...previous, ...result.comments.filter((item) => !seen.has(item.id))];
      });
      setPage(nextPage);
      setHasMore(result.hasMore);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '加载更多失败');
    } finally {
      setLoadingMore(false);
    }
  }

  function openReplies(comment: SongComment) {
    if (!mixsongid) {
      return;
    }

    const seq = ++replySeqRef.current;
    setReplyTarget(comment);
    setReplies([]);
    setReplyPage(1);
    setReplyHasMore(false);
    setReplyErrorMsg('');
    setReplyLoadingMore(false);
    setReplyStatus('loading');
    setInput('');
    setPendingImages([]);

    fetchCommentReplies({
      mixsongid,
      specialId: comment.specialChildId || specialId,
      tid: comment.id,
      page: 1,
      pagesize: PAGE_SIZE,
    })
      .then((result) => {
        if (seq !== replySeqRef.current) {
          return;
        }
        setReplies(result.replies);
        setReplyHasMore(result.hasMore);
        setReplyStatus('ready');
      })
      .catch((error) => {
        if (seq !== replySeqRef.current) {
          return;
        }
        setReplyErrorMsg(error instanceof Error ? error.message : '回复加载失败');
        setReplyStatus('error');
      });
  }

  function closeReplies() {
    replySeqRef.current += 1;
    setReplyTarget(null);
    setReplies([]);
    setReplyHasMore(false);
    setReplyLoadingMore(false);
    setReplyStatus('idle');
    setInput('');
    setPendingImages([]);
  }

  async function loadMoreReplies() {
    if (!replyTarget || !mixsongid || replyLoadingMore || !replyHasMore || replyStatus !== 'ready') {
      return;
    }

    const seq = replySeqRef.current;
    setReplyLoadingMore(true);
    try {
      const nextPage = replyPage + 1;
      const result = await fetchCommentReplies({
        mixsongid,
        specialId: replyTarget.specialChildId || specialId,
        tid: replyTarget.id,
        page: nextPage,
        pagesize: PAGE_SIZE,
      });
      if (seq !== replySeqRef.current) {
        return;
      }
      setReplies((previous) => {
        const seen = new Set(previous.map((item) => item.id));
        return [...previous, ...result.replies.filter((item) => !seen.has(item.id))];
      });
      setReplyPage(nextPage);
      setReplyHasMore(result.hasMore);
    } catch (error) {
      if (seq === replySeqRef.current) {
        showToast(error instanceof Error ? error.message : '加载更多失败');
      }
    } finally {
      if (seq === replySeqRef.current) {
        setReplyLoadingMore(false);
      }
    }
  }

  function applyCommentLiked(scope: 'comments' | 'replies', id: string, liked: boolean) {
    const update = (previous: SongComment[]) =>
      previous.map((item) => {
        if (item.id !== id || item.liked === liked) {
          return item;
        }
        return {
          ...item,
          liked,
          likeCount: Math.max(0, item.likeCount + (liked ? 1 : -1)),
        };
      });

    if (scope === 'replies') {
      setReplies(update);
    } else {
      setComments(update);
    }
  }

  async function handleToggleLike(comment: SongComment, scope: 'comments' | 'replies') {
    if (!loggedIn) {
      onOpenChange(false);
      router.push('/login');
      return;
    }
    if (!mixsongid) {
      showToast('这首歌暂不支持评论');
      return;
    }

    const targetSpecialId = comment.specialChildId || specialId;
    if (!targetSpecialId) {
      showToast('无法点赞该评论');
      return;
    }

    const likeKey = `${scope}:${comment.id}`;
    if (likingIdsRef.current.has(likeKey)) {
      return;
    }

    const nextLiked = !comment.liked;
    const tid = scope === 'replies' && replyTarget ? replyTarget.id : comment.id;
    likingIdsRef.current.add(likeKey);
    applyCommentLiked(scope, comment.id, nextLiked);

    try {
      await setCommentLike({
        specialId: targetSpecialId,
        tid,
        cid: comment.id,
        reply: scope === 'replies',
        liked: nextLiked,
      });
    } catch (error) {
      applyCommentLiked(scope, comment.id, comment.liked);
      showToast(
        error instanceof Error ? error.message : nextLiked ? '点赞失败' : '取消点赞失败'
      );
    } finally {
      likingIdsRef.current.delete(likeKey);
    }
  }

  async function handleSend() {
    if (sending) {
      return;
    }
    if (!loggedIn) {
      onOpenChange(false);
      router.push('/login');
      return;
    }

    const content = input.trim();
    const hasImages = !replyTarget && pendingImages.length > 0;
    if (!content && !hasImages) {
      showToast(replyTarget ? '请输入回复内容' : '请输入评论内容或选择图片');
      return;
    }
    if (!mixsongid) {
      showToast('这首歌暂不支持评论');
      return;
    }

    setSending(true);
    try {
      if (replyTarget) {
        const seq = replySeqRef.current;
        await sendFloorReply({
          mixsongid,
          specialId: replyTarget.specialChildId || specialId,
          tid: replyTarget.id,
          name: replyTarget.specialChildName || resourceName,
          content,
          replyUserName: replyTarget.userName,
          replyContent: replyTarget.content,
        });
        setInput('');
        showToast('回复已发布');
        if (seq === replySeqRef.current) {
          const result = await fetchCommentReplies({
            mixsongid,
            specialId: replyTarget.specialChildId || specialId,
            tid: replyTarget.id,
            page: 1,
            pagesize: PAGE_SIZE,
          });
          if (seq === replySeqRef.current) {
            setReplies(result.replies);
            setReplyHasMore(result.hasMore);
            setReplyPage(1);
          }
        }
        setComments((previous) =>
          previous.map((item) =>
            item.id === replyTarget.id ? { ...item, replyCount: item.replyCount + 1 } : item
          )
        );
      } else {
        const uploadedImages: CommentImage[] = [];
        for (const image of pendingImages) {
          uploadedImages.push(
            await uploadCommentImage({
              base64: image.base64,
              mimeType: image.mimeType,
              width: image.width,
              height: image.height,
            })
          );
        }
        await sendSongComment({
          mixsongid,
          content,
          specialId: specialId || undefined,
          name: resourceName || undefined,
          title: track?.title,
          images: uploadedImages,
        });
        setInput('');
        setPendingImages([]);
        showToast('评论已发布');
        const result = await fetchSongComments({ mixsongid, page: 1, pagesize: PAGE_SIZE });
        setComments(result.comments);
        setTotal(result.total);
        setHasMore(result.hasMore);
        setSpecialId(result.specialId || specialId);
        setResourceName(result.name || resourceName);
        setPage(1);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '发送失败');
    } finally {
      setSending(false);
    }
  }

  async function pickImages() {
    if (sending || replyTarget) {
      return;
    }
    const remaining = 9 - pendingImages.length;
    if (remaining <= 0) {
      showToast('最多添加 9 张图片');
      return;
    }

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        base64: true,
        quality: 0.7,
      });
      if (result.canceled) {
        return;
      }

      const picked: PendingCommentImage[] = [];
      for (const asset of result.assets) {
        if (!asset.base64) {
          continue;
        }
        if ((asset.fileSize ?? 0) > 10 * 1024 * 1024) {
          showToast('单张图片不能超过 10MB');
          continue;
        }
        picked.push({
          uri: asset.uri,
          base64: asset.base64,
          width: asset.width ?? 0,
          height: asset.height ?? 0,
          mimeType: asset.mimeType || 'image/jpeg',
        });
      }
      if (!picked.length) {
        if (result.assets.length > 0) {
          showToast('图片读取失败');
        }
        return;
      }
      setPendingImages((previous) => [...previous, ...picked].slice(0, 9));
    } catch (error) {
      showToast(error instanceof Error ? error.message : '选择图片失败');
    }
  }

  function removePendingImage(index: number) {
    setPendingImages((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
  }

  function openImage(images: CommentImage[], index: number) {
    setImageViewer({ images, index });
    setViewerIndex(index);
  }

  const headerSubtitle = replyTarget
    ? `回复 @${replyTarget.userName}`
    : total > 0
      ? `${formatPlayCount(total)} 条评论`
      : track?.title || '当前歌曲';

  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={() => {
        if (imageViewer) {
          setImageViewer(null);
          return;
        }
        if (replyTarget) {
          closeReplies();
          return;
        }
        onOpenChange(false);
      }}>
      <Sheet
        modal={false}
        open={open}
        onOpenChange={onOpenChange}
        snapPointsMode="fit"
        dismissOnSnapToBottom
        moveOnKeyboardChange
        transition="medium"
        zIndex={120000}>
        <Sheet.Overlay
          transition="quick"
          backgroundColor="rgba(8, 8, 14, 0.42)"
          enterStyle={{ opacity: 0 }}
          exitStyle={{ opacity: 0 }}
        />
        <Sheet.Handle backgroundColor={palette.cardAlt} width={40} alignSelf="center" />
        <Sheet.Frame
          height={frameHeight}
          backgroundColor={palette.card}
          borderTopLeftRadius={26}
          borderTopRightRadius={26}
          paddingTop="$3"
          paddingBottom={0}>
          <YStack flex={1}>
            <XStack
              alignItems="center"
              justifyContent="space-between"
              gap={10}
              paddingHorizontal="$4"
              paddingBottom="$3">
              <XStack alignItems="center" gap={10} flex={1}>
                {replyTarget ? (
                  <XStack
                    width={34}
                    height={34}
                    borderRadius={17}
                    alignItems="center"
                    justifyContent="center"
                    backgroundColor={palette.cardAlt}
                    transition="quickest"
                    pressStyle={{ opacity: 0.6, scale: 0.94 }}
                    onPress={closeReplies}>
                    <Ionicons name="chevron-back" size={18} color={palette.textSecondary} />
                  </XStack>
                ) : null}
                <YStack gap={2} flex={1}>
                  <Text color={palette.text} fontSize={17} fontWeight="700" numberOfLines={1}>
                    {replyTarget ? '回复' : '评论'}
                  </Text>
                  <Text color={palette.textTertiary} fontSize={12} numberOfLines={1}>
                    {headerSubtitle}
                  </Text>
                </YStack>
              </XStack>
              <XStack
                width={34}
                height={34}
                borderRadius={17}
                alignItems="center"
                justifyContent="center"
                backgroundColor={palette.cardAlt}
                transition="quickest"
                pressStyle={{ opacity: 0.6, scale: 0.94 }}
                onPress={() => onOpenChange(false)}>
                <Ionicons name="close" size={17} color={palette.textSecondary} />
              </XStack>
            </XStack>

            <YStack flex={1}>
              {!mixsongid ? (
                <StateHint icon="lock-closed-outline" title="暂不支持评论" subtitle="这首歌缺少评论所需信息" />
              ) : replyTarget ? (
                replyStatus === 'loading' ? (
                  <YStack flex={1} alignItems="center" justifyContent="center" gap={12}>
                    <Spinner size="large" color={palette.accent} />
                    <Text color={palette.textTertiary} fontSize={13}>
                      回复加载中
                    </Text>
                  </YStack>
                ) : replyStatus === 'error' ? (
                  <StateHint
                    icon="chatbubbles-outline"
                    title={replyErrorMsg || '回复加载失败'}
                    subtitle="点击重试"
                    onPress={() => openReplies(replyTarget)}
                  />
                ) : (
                  <FlatList
                    data={replies}
                    keyExtractor={(item) => item.id}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    onEndReached={() => void loadMoreReplies()}
                    onEndReachedThreshold={0.4}
                    contentContainerStyle={{
                      paddingHorizontal: 14,
                      paddingBottom: bottomPadding,
                      flexGrow: replies.length ? undefined : 1,
                    }}
                    ListHeaderComponent={
                      <YStack
                        backgroundColor={palette.cardAlt}
                        borderRadius={14}
                        paddingHorizontal={12}
                        paddingVertical={10}
                        gap={4}
                        marginBottom={4}>
                        <Text color={palette.textSecondary} fontSize={12.5} fontWeight="600">
                          {replyTarget.userName}
                        </Text>
                        <Text color={palette.text} fontSize={14} lineHeight={20}>
                          {replyTarget.content}
                        </Text>
                      </YStack>
                    }
                    ListEmptyComponent={
                      <YStack flex={1} alignItems="center" justifyContent="center" gap={6} paddingVertical={40}>
                        <Text color={palette.textSecondary} fontSize={15} fontWeight="600">
                          还没有回复
                        </Text>
                        <Text color={palette.textTertiary} fontSize={12.5}>
                          来抢个沙发吧
                        </Text>
                      </YStack>
                    }
                    ListFooterComponent={
                      replyLoadingMore ? (
                        <YStack alignItems="center" paddingVertical={14}>
                          <Spinner size="small" color={palette.accent} />
                        </YStack>
                      ) : replies.length > 0 && !replyHasMore ? (
                        <Text color={palette.textTertiary} fontSize={12} textAlign="center" paddingVertical={14}>
                          没有更多回复了
                        </Text>
                      ) : null
                    }
                    renderItem={({ item }) => (
                      <CommentRow
                        item={item}
                        onImagePress={openImage}
                        onLike={(comment) => void handleToggleLike(comment, 'replies')}
                      />
                    )}
                  />
                )
              ) : status === 'loading' || status === 'idle' ? (
                <YStack flex={1} alignItems="center" justifyContent="center" gap={12}>
                  <Spinner size="large" color={palette.accent} />
                  <Text color={palette.textTertiary} fontSize={13}>
                    评论加载中
                  </Text>
                </YStack>
              ) : status === 'error' ? (
                <StateHint
                  icon="chatbubbles-outline"
                  title={errorMsg || '评论加载失败'}
                  subtitle="点击重试"
                  onPress={() => void reloadComments()}
                />
              ) : !comments.length ? (
                <StateHint icon="chatbubbles-outline" title="还没有评论" subtitle="来抢个沙发吧" />
              ) : (
                <FlatList
                  data={comments}
                  keyExtractor={(item) => item.id}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  onEndReached={() => void loadMoreComments()}
                  onEndReachedThreshold={0.4}
                  contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: bottomPadding }}
                  ListFooterComponent={
                    loadingMore ? (
                      <YStack alignItems="center" paddingVertical={14}>
                        <Spinner size="small" color={palette.accent} />
                      </YStack>
                    ) : !hasMore ? (
                      <Text color={palette.textTertiary} fontSize={12} textAlign="center" paddingVertical={14}>
                        没有更多评论了
                      </Text>
                    ) : null
                  }
                  renderItem={({ item }) => (
                    <CommentRow
                      item={item}
                      onReply={openReplies}
                      onImagePress={openImage}
                      onLike={(comment) => void handleToggleLike(comment, 'comments')}
                    />
                  )}
                />
              )}
            </YStack>

            {!loggedIn ? (
              <YStack
                paddingHorizontal={14}
                paddingTop={10}
                paddingBottom={bottomPadding}
                borderTopWidth={StyleSheet.hairlineWidth}
                borderTopColor={palette.border}>
                <XStack
                  height={42}
                  borderRadius={21}
                  alignItems="center"
                  justifyContent="center"
                  gap={6}
                  backgroundColor={palette.accentSoft}
                  borderWidth={StyleSheet.hairlineWidth}
                  borderColor={palette.accentBorder}
                  transition="quickest"
                  pressStyle={{ opacity: 0.7 }}
                  onPress={() => {
                    onOpenChange(false);
                    router.push('/login');
                  }}>
                  <Ionicons name="log-in-outline" size={16} color={palette.accent} />
                  <Text color={palette.accent} fontSize={13.5} fontWeight="700">
                    登录后发表评论
                  </Text>
                </XStack>
              </YStack>
            ) : (
              <YStack
                paddingHorizontal={14}
                paddingTop={10}
                paddingBottom={bottomPadding}
                borderTopWidth={StyleSheet.hairlineWidth}
                borderTopColor={palette.border}>
                {pendingImages.length ? (
                  <XStack gap={8} flexWrap="wrap" marginBottom={8}>
                    {pendingImages.map((image, index) => (
                      <XStack
                        key={`${image.uri}-${index}`}
                        width={58}
                        height={58}
                        borderRadius={10}
                        overflow="hidden"
                        backgroundColor={palette.cardAlt}>
                        <Image
                          source={{ uri: image.uri }}
                          style={StyleSheet.absoluteFill}
                          contentFit="cover"
                          transition={150}
                        />
                        <XStack
                          position="absolute"
                          top={2}
                          right={2}
                          width={18}
                          height={18}
                          borderRadius={9}
                          alignItems="center"
                          justifyContent="center"
                          backgroundColor="rgba(0, 0, 0, 0.6)"
                          pressStyle={{ opacity: 0.6 }}
                          onPress={() => removePendingImage(index)}>
                          <Ionicons name="close" size={12} color="#FFFFFF" />
                        </XStack>
                      </XStack>
                    ))}
                  </XStack>
                ) : null}
                <XStack alignItems="flex-end" gap={8}>
                  {!replyTarget ? (
                    <XStack
                      width={40}
                      height={40}
                      borderRadius={20}
                      alignItems="center"
                      justifyContent="center"
                      backgroundColor={palette.cardAlt}
                      borderWidth={StyleSheet.hairlineWidth}
                      borderColor={palette.border}
                      opacity={sending ? 0.5 : 1}
                      transition="quickest"
                      pressStyle={{ opacity: 0.6, scale: 0.94 }}
                      onPress={() => void pickImages()}>
                      <Ionicons name="image-outline" size={20} color={palette.textSecondary} />
                    </XStack>
                  ) : null}
                  <TextInput
                    value={input}
                    onChangeText={setInput}
                    placeholder={replyTarget ? `回复 @${replyTarget.userName}` : '说点什么…'}
                    placeholderTextColor={palette.textTertiary}
                    multiline
                    maxLength={300}
                    editable={!sending}
                    style={[
                      styles.composerInput,
                      {
                        color: palette.text,
                        backgroundColor: palette.cardAlt,
                        borderColor: palette.border,
                      },
                    ]}
                  />
                  <XStack
                    width={64}
                    height={40}
                    borderRadius={20}
                    alignItems="center"
                    justifyContent="center"
                    backgroundColor={palette.accent}
                    opacity={
                      (input.trim() || (!replyTarget && pendingImages.length > 0)) && !sending
                        ? 1
                        : 0.5
                    }
                    transition="quickest"
                    pressStyle={{ opacity: 0.85 }}
                    onPress={() => void handleSend()}>
                    {sending ? (
                      <Spinner size="small" color={palette.onAccent} />
                    ) : (
                      <Text color={palette.onAccent} fontSize={13.5} fontWeight="700">
                        发送
                      </Text>
                    )}
                  </XStack>
                </XStack>
              </YStack>
            )}
          </YStack>
        </Sheet.Frame>
      </Sheet>
      {imageViewer ? (
        <RNView style={styles.viewerOverlay}>
          <FlatList
            data={imageViewer.images}
            keyExtractor={(image, index) => `${image.url}-${index}`}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={imageViewer.index}
            getItemLayout={(_, index) => ({
              length: Math.max(width, 1),
              offset: Math.max(width, 1) * index,
              index,
            })}
            onMomentumScrollEnd={(event) => {
              const nextIndex = Math.round(
                event.nativeEvent.contentOffset.x / Math.max(width, 1)
              );
              setViewerIndex(
                Math.max(0, Math.min(imageViewer.images.length - 1, nextIndex))
              );
            }}
            renderItem={({ item: image }) => (
              <XStack
                width={width}
                height={height}
                alignItems="center"
                justifyContent="center"
                onPress={() => setImageViewer(null)}>
                <Image
                  source={{ uri: image.url }}
                  style={{ width, height }}
                  contentFit="contain"
                  transition={150}
                />
              </XStack>
            )}
          />
          <RNView
            pointerEvents="box-none"
            style={[styles.viewerTopBar, { paddingTop: insets.top + 10 }]}>
            <RNView pointerEvents="none">
              {imageViewer.images.length > 1 ? (
                <RNView
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: 'rgba(0, 0, 0, 0.45)',
                  }}>
                  <Text color="#FFFFFF" fontSize={13} fontWeight="600">
                    {viewerIndex + 1} / {imageViewer.images.length}
                  </Text>
                </RNView>
              ) : (
                <RNView />
              )}
            </RNView>
            <XStack
              width={38}
              height={38}
              borderRadius={19}
              alignItems="center"
              justifyContent="center"
              backgroundColor="rgba(255, 255, 255, 0.16)"
              transition="quickest"
              pressStyle={{ opacity: 0.65, scale: 0.94 }}
              onPress={() => setImageViewer(null)}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </XStack>
          </RNView>
        </RNView>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.96)',
    zIndex: 200000,
    elevation: 40,
  },
  viewerTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  composerInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 14.5,
    lineHeight: 20,
  },
});
