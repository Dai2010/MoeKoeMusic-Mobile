import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Text, YStack } from 'tamagui';

import { findActiveLyricIndex, resolveLyricsMode } from '@/features/player/lyrics';
import { usePlayerProgressSelector } from '@/features/player/store';
import type { LyricLine, LyricsMode, LyricsStatus } from '@/features/player/types';
import { usePalette } from '@/hooks/use-palette';

import { KaraokeLine, LYRIC_OFFSET_MS } from './karaoke-line';

type InlineLyricsProps = {
  lines: LyricLine[];
  status: LyricsStatus;
  mode: LyricsMode;
  width: number;
  height: number;
  onPress: () => void;
};

function subtitleFor(line: LyricLine, mode: LyricsMode): string | undefined {
  return mode === 'romanization' ? line.romanized : line.translated;
}

export function InlineLyrics({ lines, status, mode, width, height, onPress }: InlineLyricsProps) {
  const palette = usePalette();
  const scrollRef = useRef<ScrollView>(null);
  const rowLayouts = useRef<{ y: number; height: number }[]>([]);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const activeIndex = usePlayerProgressSelector(({ positionMs }) =>
    findActiveLyricIndex(lines, positionMs + LYRIC_OFFSET_MS)
  );
  const activeMode = resolveLyricsMode(lines, mode);
  const verticalPadding = Math.max(0, height / 2 - 14);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) {
      return;
    }
    if (activeIndex < 0) {
      scroll.scrollTo({ y: 0, animated: false });
      return;
    }

    const layout = rowLayouts.current[activeIndex];
    if (!layout) {
      return;
    }
    scroll.scrollTo({
      y: Math.max(0, layout.y + layout.height / 2 - height / 2),
      animated: true,
    });
  }, [activeIndex, activeMode, height, layoutVersion, lines, verticalPadding]);

  const showLines = status === 'ready' && lines.length > 0;
  const placeholder =
    status === 'error'
      ? '歌词加载失败'
      : status === 'empty'
        ? '暂无歌词'
        : '歌词加载中…';

  return (
    <YStack
      height={height}
      width={width}
      alignItems="center"
      justifyContent="center"
      transition="quickest"
      pressStyle={{ opacity: 0.72 }}
      onPress={onPress}>
      {showLines ? (
        <MaskedView
          style={styles.mask}
          androidRenderingMode="hardware"
          maskElement={
            <LinearGradient
              colors={['transparent', 'black', 'black', 'transparent']}
              locations={[0, 0.16, 0.84, 1]}
              style={styles.mask}
            />
          }>
          <ScrollView
            ref={scrollRef}
            pointerEvents="none"
            scrollEnabled={false}
            showsVerticalScrollIndicator={false}
            onContentSizeChange={() => setLayoutVersion((version) => version + 1)}
            contentContainerStyle={{ paddingVertical: verticalPadding }}>
            {lines.map((line, index) => {
              const subtitle = subtitleFor(line, activeMode);
              const active = index === activeIndex;
              return (
                <YStack
                  key={`${line.timeMs}-${index}`}
                  onLayout={(event) => {
                    const { y, height: rowHeight } = event.nativeEvent.layout;
                    rowLayouts.current[index] = { y, height: rowHeight };
                  }}
                  justifyContent="center"
                  paddingVertical={4}
                  paddingHorizontal={16}>
                  {active && line.characters?.length ? (
                    <KaraokeLine
                      characters={line.characters}
                      activeColor={palette.accent}
                      inactiveColor={palette.textSecondary}
                      fontSize={14.5}
                      lineHeight={20}
                      fontWeight="700"
                    />
                  ) : (
                    <Text
                      suppressHighlighting
                      textAlign="center"
                      color={active ? palette.accent : palette.textSecondary}
                      opacity={active ? 1 : 0.55}
                      fontSize={14.5}
                      lineHeight={20}
                      fontWeight={active ? '700' : '500'}>
                      {line.text}
                    </Text>
                  )}
                  {subtitle ? (
                    <Text
                      suppressHighlighting
                      textAlign="center"
                      color={active ? palette.accent : palette.textSecondary}
                      opacity={active ? 0.85 : 0.45}
                      fontSize={11.5}
                      lineHeight={16}>
                      {subtitle}
                    </Text>
                  ) : null}
                </YStack>
              );
            })}
          </ScrollView>
        </MaskedView>
      ) : (
        <Text color={palette.textTertiary} fontSize={12.5}>
          {placeholder}
        </Text>
      )}
    </YStack>
  );
}

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    width: '100%',
  },
});
