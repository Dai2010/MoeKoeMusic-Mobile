import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Text } from 'tamagui';

import { usePlayer, usePlayerProgressSelector } from '@/features/player/store';
import type { LyricCharacter } from '@/features/player/types';

export const LYRIC_OFFSET_MS = 240;

type TextColor = ComponentProps<typeof Text>['color'];

function parseHexColor(value: string): [number, number, number] | null {
  const match = value.trim().match(/^#([0-9a-fA-F]{6})$/);
  if (!match) {
    return null;
  }
  const int = parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

/** 把当前字的进度映射成从待唱色到已唱色的插值颜色，模拟桌面端逐字填色。 */
function mixColor(from: string, to: string, progress: number): TextColor {
  const ratio = Math.max(0, Math.min(1, progress));
  const fromRgb = parseHexColor(from);
  const toRgb = parseHexColor(to);
  if (!fromRgb || !toRgb) {
    return (ratio >= 0.5 ? to : from) as TextColor;
  }

  const channel = (index: number) =>
    Math.round(fromRgb[index] + (toRgb[index] - fromRgb[index]) * ratio);

  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})` as TextColor;
}

type KaraokeLineProps = {
  characters: LyricCharacter[];
  activeColor: TextColor;
  inactiveColor: TextColor;
  fontSize: number;
  lineHeight: number;
  fontWeight: ComponentProps<typeof Text>['fontWeight'];
};

/** 当前歌词行的逐字渲染：用音频进度插值颜色，并在播放时用 rAF 软时钟补帧。 */
export function KaraokeLine({
  characters,
  activeColor,
  inactiveColor,
  fontSize,
  lineHeight,
  fontWeight,
}: KaraokeLineProps) {
  const positionMs = usePlayerProgressSelector(({ positionMs: current }) => current);
  const { playing } = usePlayer();
  const [frameTimeMs, setFrameTimeMs] = useState(() => positionMs + LYRIC_OFFSET_MS);
  const anchorRef = useRef({ baseMs: positionMs + LYRIC_OFFSET_MS, wallMs: 0 });

  useEffect(() => {
    anchorRef.current = { baseMs: positionMs + LYRIC_OFFSET_MS, wallMs: Date.now() };
  }, [positionMs]);

  useEffect(() => {
    if (!playing) {
      return;
    }

    let raf = 0;
    let lastPaint = 0;
    const tick = () => {
      const now = Date.now();
      if (now - lastPaint >= 33) {
        lastPaint = now;
        const { baseMs, wallMs } = anchorRef.current;
        setFrameTimeMs(baseMs + (now - wallMs));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const nowMs = playing ? frameTimeMs : positionMs + LYRIC_OFFSET_MS;
  const fromColor = String(inactiveColor);
  const toColor = String(activeColor);

  return (
    <Text
      suppressHighlighting
      textAlign="center"
      color={inactiveColor}
      fontSize={fontSize}
      lineHeight={lineHeight}
      fontWeight={fontWeight}>
      {characters.map((character, index) => {
        const duration = Math.max(character.endMs - character.startMs, 1);
        const progress =
          nowMs <= character.startMs
            ? 0
            : nowMs >= character.endMs
              ? 1
              : (nowMs - character.startMs) / duration;
        return (
          <Text
            key={`${index}-${character.startMs}`}
            color={mixColor(fromColor, toColor, progress)}
            fontSize={fontSize}
            lineHeight={lineHeight}
            fontWeight={fontWeight}>
            {character.text}
          </Text>
        );
      })}
    </Text>
  );
}
