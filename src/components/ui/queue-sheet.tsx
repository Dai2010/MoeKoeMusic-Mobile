import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, useWindowDimensions, View as RNView } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sheet, Text, XStack, YStack } from 'tamagui';

import type { AppPalette } from '@/constants/theme';
import { playerActions, usePlayer } from '@/features/player/store';
import type { PlayerTrack } from '@/features/player/types';
import { usePalette } from '@/hooks/use-palette';

type QueueSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const MODE_LABEL: Record<string, string> = {
  sequence: '顺序播放',
  shuffle: '随机播放',
  single: '单曲循环',
};

const QUEUE_ITEM_HEIGHT = 58;
const QUEUE_HEADER_HEIGHT = 78;
const QUEUE_MAX_HEIGHT_RATIO = 0.68;
const QUEUE_RENDER_ALL_LIMIT = 100;
const QUEUE_CONTENT_HORIZONTAL_PADDING = 12;
const QUEUE_CONTENT_BOTTOM_PADDING = 16;
const AUTO_SCROLL_EDGE = 72;
const AUTO_SCROLL_TICK_MS = 16;

type QueueRowData = {
  track: PlayerTrack;
  sourceIndex: number;
};

type QueueRowContentProps = {
  track: PlayerTrack;
  displayIndex: number;
  active: boolean;
  palette: AppPalette;
  onPress: () => void;
  onRemove: (event: { stopPropagation: () => void }) => void;
};

function QueueRowContent({
  track,
  displayIndex,
  active,
  palette,
  onPress,
  onRemove,
}: QueueRowContentProps) {
  const dimmed = Boolean(track.unavailable);
  return (
    <XStack
      flex={1}
      alignItems="center"
      gap={12}
      paddingHorizontal={12}
      borderRadius={14}
      backgroundColor={active ? palette.accentSoft : 'transparent'}
      opacity={dimmed ? (active ? 0.62 : 0.4) : 1}
      transition="quickest"
      pressStyle={{ opacity: 0.65 }}
      onPress={onPress}>
      <XStack width={34} flexShrink={0} justifyContent="center">
        {active ? (
          <Ionicons name="pulse" size={16} color={palette.accent} />
        ) : (
          <Text
            width={34}
            numberOfLines={1}
            textAlign="center"
            color={palette.textTertiary}
            fontSize={12.5}
            fontVariant={['tabular-nums']}>
            {displayIndex + 1}
          </Text>
        )}
      </XStack>
      <YStack flex={1} gap={1}>
        <Text
          color={active ? palette.accent : palette.text}
          fontSize={14.5}
          fontWeight={active ? '700' : '500'}
          numberOfLines={1}>
          {track.title}
        </Text>
        <Text color={palette.textTertiary} fontSize={11.5} numberOfLines={1}>
          {track.artist || '未知歌手'}
        </Text>
      </YStack>
      <XStack
        width={30}
        height={30}
        alignItems="center"
        justifyContent="center"
        transition="quickest"
        pressStyle={{ opacity: 0.5, scale: 0.9 }}
        onPress={onRemove}>
        <Ionicons name="close" size={15} color={palette.textTertiary} />
      </XStack>
    </XStack>
  );
}

type QueueRowProps = {
  row: QueueRowData;
  displayIndex: number;
  active: boolean;
  dragging: boolean;
  palette: AppPalette;
  onBeginDrag: (sourceIndex: number, fingerY: number) => void;
  onDragUpdate: (translationY: number, fingerY: number) => void;
  onDragEnd: () => void;
  onDragCancel: () => void;
  onJump: (sourceIndex: number) => void;
  onRemove: (sourceIndex: number) => void;
};

function QueueRow({
  row,
  displayIndex,
  active,
  dragging,
  palette,
  onBeginDrag,
  onDragUpdate,
  onDragEnd,
  onDragCancel,
  onJump,
  onRemove,
}: QueueRowProps) {
  const { track, sourceIndex } = row;

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .activateAfterLongPress(260)
        .runOnJS(true)
        .onStart((event) => {
          onBeginDrag(sourceIndex, event.absoluteY);
        })
        .onUpdate((event) => {
          onDragUpdate(event.translationY, event.absoluteY);
        })
        .onEnd(() => {
          onDragEnd();
        })
        .onFinalize(() => {
          onDragCancel();
        }),
    [sourceIndex, onBeginDrag, onDragUpdate, onDragEnd, onDragCancel]
  );

  return (
    <GestureDetector gesture={gesture}>
      <RNView style={[styles.rowWrap, { opacity: dragging ? 0 : 1 }]}>
        <QueueRowContent
          track={track}
          displayIndex={displayIndex}
          active={active}
          palette={palette}
          onPress={() => onJump(sourceIndex)}
          onRemove={(event) => {
            event.stopPropagation();
            onRemove(sourceIndex);
          }}
        />
      </RNView>
    </GestureDetector>
  );
}

type DragOverlayProps = {
  track: PlayerTrack;
  displayIndex: number;
  active: boolean;
  palette: AppPalette;
  rawY: ReturnType<typeof useSharedValue<number>>;
  originSlot: ReturnType<typeof useSharedValue<number>>;
  startScroll: ReturnType<typeof useSharedValue<number>>;
};

function DragOverlayRow({
  track,
  displayIndex,
  active,
  palette,
  rawY,
  originSlot,
  startScroll,
}: DragOverlayProps) {
  const animatedStyle = useAnimatedStyle(
    () => ({
      transform: [
        {
          translateY:
            originSlot.value * QUEUE_ITEM_HEIGHT - startScroll.value + rawY.value,
        },
        { scale: 1.02 },
      ],
    }),
    [rawY, originSlot, startScroll]
  );

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.overlayRow,
        {
          backgroundColor: palette.card,
          borderColor: palette.border,
        },
        animatedStyle,
      ]}>
      <QueueRowContent
        track={track}
        displayIndex={displayIndex}
        active={active}
        palette={palette}
        onPress={() => undefined}
        onRemove={() => undefined}
      />
    </Animated.View>
  );
}

export function QueueSheet({ open, onOpenChange }: QueueSheetProps) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { queue, index: currentIndex, mode } = usePlayer();
  const [order, setOrder] = useState<number[] | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    void playerActions.refreshQueueAvailability();
  }, [open, queue]);

  const rawY = useSharedValue(0);
  const originSlot = useSharedValue(0);
  const startScroll = useSharedValue(0);

  const listRef = useRef<FlatList<QueueRowData>>(null);
  const listWrapRef = useRef<RNView>(null);
  const scrollOffsetRef = useRef(0);
  const contentHeightRef = useRef(0);
  const queueLengthRef = useRef(queue.length);
  const orderRef = useRef<number[] | null>(null);
  const dragFromRef = useRef<number | null>(null);
  const dragOriginRef = useRef(0);
  const rawTranslationRef = useRef(0);
  const scrollStartRef = useRef(0);
  const fingerYRef = useRef(0);
  const lastDragEndRef = useRef(0);
  const listBoundsRef = useRef<{ top: number; height: number } | null>(null);
  const autoScrollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    queueLengthRef.current = queue.length;
    contentHeightRef.current =
      queue.length * QUEUE_ITEM_HEIGHT + QUEUE_CONTENT_BOTTOM_PADDING;
  }, [queue.length]);

  useEffect(
    () => () => {
      if (autoScrollTimerRef.current) {
        clearInterval(autoScrollTimerRef.current);
        autoScrollTimerRef.current = null;
      }
    },
    []
  );

  const applyOrderForTranslation = useCallback((translationY: number) => {
    const currentOrder = orderRef.current;
    const from = dragFromRef.current;
    if (!currentOrder || from === null) {
      return;
    }

    const count = currentOrder.length;
    if (count <= 1) {
      return;
    }

    const scrollDelta = scrollOffsetRef.current - scrollStartRef.current;
    const nextSlot = Math.max(
      0,
      Math.min(
        count - 1,
        dragOriginRef.current +
          Math.round((translationY + scrollDelta) / QUEUE_ITEM_HEIGHT)
      )
    );
    const currentSlot = currentOrder.indexOf(from);
    if (currentSlot < 0 || currentSlot === nextSlot) {
      return;
    }

    const nextOrder = [...currentOrder];
    nextOrder.splice(currentSlot, 1);
    nextOrder.splice(nextSlot, 0, from);
    orderRef.current = nextOrder;
    setOrder(nextOrder);
  }, []);

  const runAutoScrollTick = useCallback(() => {
    if (!orderRef.current) {
      return;
    }

    const bounds = listBoundsRef.current;
    if (!bounds) {
      return;
    }

    const fingerY = fingerYRef.current;
    const maxScroll = Math.max(0, contentHeightRef.current - bounds.height);
    const topEdge = bounds.top + AUTO_SCROLL_EDGE;
    const bottomEdge = bounds.top + bounds.height - AUTO_SCROLL_EDGE;
    let delta = 0;

    if (fingerY < topEdge && scrollOffsetRef.current > 0) {
      const ratio = Math.min(1, (topEdge - fingerY) / AUTO_SCROLL_EDGE);
      delta = -(4 + ratio * 18);
    } else if (fingerY > bottomEdge && scrollOffsetRef.current < maxScroll) {
      const ratio = Math.min(1, (fingerY - bottomEdge) / AUTO_SCROLL_EDGE);
      delta = 4 + ratio * 18;
    }

    if (!delta) {
      return;
    }

    const nextOffset = Math.max(0, Math.min(maxScroll, scrollOffsetRef.current + delta));
    if (nextOffset === scrollOffsetRef.current) {
      return;
    }

    scrollOffsetRef.current = nextOffset;
    listRef.current?.scrollToOffset({ offset: nextOffset, animated: false });
    applyOrderForTranslation(rawTranslationRef.current);
  }, [applyOrderForTranslation]);

  const handleBeginDrag = useCallback(
    (sourceIndex: number, fingerY: number) => {
      const count = queueLengthRef.current;
      if (count <= 1) {
        return;
      }

      if (autoScrollTimerRef.current) {
        clearInterval(autoScrollTimerRef.current);
        autoScrollTimerRef.current = null;
      }

      dragFromRef.current = sourceIndex;
      dragOriginRef.current = sourceIndex;
      rawTranslationRef.current = 0;
      fingerYRef.current = fingerY;
      scrollStartRef.current = scrollOffsetRef.current;

      rawY.set(0);
      originSlot.set(sourceIndex);
      startScroll.set(scrollOffsetRef.current);

      const initialOrder = Array.from({ length: count }, (_, slot) => slot);
      orderRef.current = initialOrder;
      setOrder(initialOrder);
      setDragFrom(sourceIndex);

      listWrapRef.current?.measureInWindow((_x, y, _width, measuredHeight) => {
        listBoundsRef.current = { top: y, height: measuredHeight };
      });

      autoScrollTimerRef.current = setInterval(runAutoScrollTick, AUTO_SCROLL_TICK_MS);
    },
    [originSlot, rawY, runAutoScrollTick, startScroll]
  );

  const handleDragUpdate = useCallback(
    (translationY: number, fingerY: number) => {
      if (dragFromRef.current === null) {
        return;
      }

      rawTranslationRef.current = translationY;
      fingerYRef.current = fingerY;
      rawY.set(translationY);
      applyOrderForTranslation(translationY);
    },
    [applyOrderForTranslation, rawY]
  );

  const endDrag = useCallback(
    (commit: boolean) => {
      if (autoScrollTimerRef.current) {
        clearInterval(autoScrollTimerRef.current);
        autoScrollTimerRef.current = null;
      }

      const currentOrder = orderRef.current;
      const from = dragFromRef.current;
      orderRef.current = null;
      dragFromRef.current = null;

      if (from === null || !currentOrder) {
        return;
      }

      rawTranslationRef.current = 0;
      fingerYRef.current = 0;
      rawY.set(0);
      originSlot.set(0);
      startScroll.set(0);
      lastDragEndRef.current = Date.now();
      setOrder(null);
      setDragFrom(null);

      const changed = currentOrder.some((sourceIndex, slot) => sourceIndex !== slot);
      if (commit && changed) {
        playerActions.reorderQueue(currentOrder);
      }
    },
    [originSlot, rawY, startScroll]
  );

  const handleDragEnd = useCallback(() => endDrag(true), [endDrag]);
  const handleDragCancel = useCallback(() => endDrag(false), [endDrag]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        endDrag(false);
      }
      onOpenChange(nextOpen);
    },
    [endDrag, onOpenChange]
  );

  const handleJump = useCallback((sourceIndex: number) => {
    if (dragFromRef.current !== null) {
      return;
    }
    if (Date.now() - lastDragEndRef.current < 300) {
      return;
    }
    void playerActions.jumpTo(sourceIndex);
  }, []);

  const handleRemove = useCallback((sourceIndex: number) => {
    if (dragFromRef.current !== null) {
      return;
    }
    playerActions.removeAt(sourceIndex);
  }, []);

  const displayRows = useMemo<QueueRowData[]>(() => {
    if (!order) {
      return queue.map((track, sourceIndex) => ({ track, sourceIndex }));
    }

    const rows: QueueRowData[] = [];
    for (const sourceIndex of order) {
      const track = queue[sourceIndex];
      if (track) {
        rows.push({ track, sourceIndex });
      }
    }
    return rows;
  }, [order, queue]);

  const frameBottomPadding = Math.max(insets.bottom, 16) + 6;
  const maxListHeight = Math.max(
    QUEUE_ITEM_HEIGHT * 3,
    height * QUEUE_MAX_HEIGHT_RATIO - QUEUE_HEADER_HEIGHT - frameBottomPadding
  );
  const listContentHeight = queue.length * QUEUE_ITEM_HEIGHT;
  const listHeight = Math.min(listContentHeight, maxListHeight);
  const listScrollable = listContentHeight > maxListHeight;
  const visibleRows = Math.ceil(maxListHeight / QUEUE_ITEM_HEIGHT);
  const renderAllRows = queue.length <= QUEUE_RENDER_ALL_LIMIT;
  const initialRows = renderAllRows ? queue.length : Math.max(24, visibleRows + 18);
  const batchRows = renderAllRows ? queue.length : 64;

  const scrollToCurrent = useCallback(() => {
    if (dragFromRef.current !== null) {
      return;
    }
    const targetSlot = displayRows.findIndex((row) => row.sourceIndex === currentIndex);
    if (targetSlot < 0) {
      return;
    }
    const maxOffset = Math.max(0, contentHeightRef.current - listHeight);
    const centeredOffset =
      targetSlot * QUEUE_ITEM_HEIGHT - Math.max(0, (listHeight - QUEUE_ITEM_HEIGHT) / 2);
    const offset = Math.min(maxOffset, Math.max(0, centeredOffset));
    listRef.current?.scrollToOffset({ offset, animated: true });
  }, [currentIndex, displayRows, listHeight]);

  const dragTrack = dragFrom !== null ? queue[dragFrom] : undefined;
  const dragDisplayIndex =
    dragFrom === null ? 0 : displayRows.findIndex((row) => row.sourceIndex === dragFrom);

  return (
    <Sheet
      modal={false}
      open={open}
      onOpenChange={handleOpenChange}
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
        <XStack
          alignItems="center"
          justifyContent="space-between"
          paddingHorizontal="$4"
          paddingBottom="$3">
          <YStack gap={2}>
            <Text color={palette.text} fontSize={17} fontWeight="700">
              播放队列
            </Text>
            <Text color={palette.textTertiary} fontSize={12}>
              {MODE_LABEL[mode]} · {queue.length} 首
            </Text>
          </YStack>
          <XStack alignItems="center" gap={8}>
            <XStack
              width={30}
              height={30}
              borderRadius={15}
              alignItems="center"
              justifyContent="center"
              backgroundColor={palette.cardAlt}
              transition="quickest"
              pressStyle={{ opacity: 0.6, scale: 0.92 }}
              onPress={scrollToCurrent}>
              <Ionicons name="locate" size={16} color={palette.textSecondary} />
            </XStack>
            <XStack
              alignItems="center"
              gap={5}
              paddingHorizontal={12}
              paddingVertical={7}
              borderRadius={999}
              backgroundColor={palette.cardAlt}
              transition="quickest"
              pressStyle={{ opacity: 0.6 }}
              onPress={() => {
                playerActions.clearQueue();
                onOpenChange(false);
              }}>
              <Ionicons name="trash-outline" size={14} color={palette.textSecondary} />
              <Text color={palette.textSecondary} fontSize={12.5} fontWeight="600">
                清空
              </Text>
            </XStack>
          </XStack>
        </XStack>

        <RNView
          ref={listWrapRef}
          collapsable={false}
          style={{ height: listHeight, overflow: 'visible' }}>
          <FlatList
            ref={listRef}
            data={displayRows}
            keyExtractor={(row) => `${row.track.hash}-${row.sourceIndex}`}
            extraData={`${currentIndex}:${dragFrom ?? ''}`}
            showsVerticalScrollIndicator={false}
            scrollEnabled={listScrollable && dragFrom === null}
            bounces={listScrollable}
            alwaysBounceVertical={false}
            overScrollMode="never"
            initialNumToRender={initialRows}
            maxToRenderPerBatch={batchRows}
            updateCellsBatchingPeriod={0}
            windowSize={renderAllRows ? 51 : 25}
            removeClippedSubviews={false}
            nestedScrollEnabled
            onScroll={(event) => {
              scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}
            getItemLayout={(_, itemIndex) => ({
              length: QUEUE_ITEM_HEIGHT,
              offset: QUEUE_ITEM_HEIGHT * itemIndex,
              index: itemIndex,
            })}
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingHorizontal: QUEUE_CONTENT_HORIZONTAL_PADDING,
              paddingBottom: QUEUE_CONTENT_BOTTOM_PADDING,
            }}
            renderItem={({ item, index: displayIndex }) => (
              <QueueRow
                row={item}
                displayIndex={displayIndex}
                active={item.sourceIndex === currentIndex}
                dragging={dragFrom === item.sourceIndex}
                palette={palette}
                onBeginDrag={handleBeginDrag}
                onDragUpdate={handleDragUpdate}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
                onJump={handleJump}
                onRemove={handleRemove}
              />
            )}
          />
          {dragTrack ? (
            <DragOverlayRow
              track={dragTrack}
              displayIndex={dragDisplayIndex >= 0 ? dragDisplayIndex : dragFrom ?? 0}
              active={dragFrom === currentIndex}
              palette={palette}
              rawY={rawY}
              originSlot={originSlot}
              startScroll={startScroll}
            />
          ) : null}
        </RNView>
      </Sheet.Frame>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  rowWrap: {
    height: QUEUE_ITEM_HEIGHT,
    borderRadius: 14,
  },
  overlayRow: {
    position: 'absolute',
    top: 0,
    left: QUEUE_CONTENT_HORIZONTAL_PADDING,
    right: QUEUE_CONTENT_HORIZONTAL_PADDING,
    height: QUEUE_ITEM_HEIGHT,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 30,
    elevation: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
});
