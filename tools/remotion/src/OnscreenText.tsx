// On-screen text translation: the translated text is drawn centered in the box of the original text.
// The original is hidden by the shared blur layer (DubbedVideo), this file only draws the new text.
import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { OnscreenItem, SubtitleStyle } from './schema';

export const useActiveOnscreen = (items: OnscreenItem[]): OnscreenItem[] => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  return items.filter((i) => t >= i.start && t < i.end);
};

const LINE_HEIGHT = 1.15;
const WIDTH_SAFETY = 0.97; // never touch the box border
const REF_SIZE = 100; // measure at 100 px, widths scale linearly

let ctx: CanvasRenderingContext2D | null = null;
const measure = (text: string, font: string): number => {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * REF_SIZE * 0.55;
  ctx.font = font;
  return ctx.measureText(text).width;
};

/** Split words into at most `lines` lines minimizing the widest line (greedy + binary search on the max width). */
export const balancedLines = (words: string[], lines: number, wordWidth: (s: string) => number): string[] => {
  if (words.length <= 1 || lines <= 1) return [words.join(' ')];
  const space = wordWidth(' ');
  const w = words.map(wordWidth);
  const pack = (maxW: number): string[] | null => {
    const out: string[] = [];
    let cur: string[] = [];
    let curW = 0;
    for (let i = 0; i < words.length; i++) {
      const add = cur.length ? space + w[i] : w[i];
      if (cur.length && curW + add > maxW) {
        out.push(cur.join(' '));
        cur = [words[i]];
        curW = w[i];
      } else {
        cur.push(words[i]);
        curW += add;
      }
    }
    if (cur.length) out.push(cur.join(' '));
    return out.length <= lines ? out : null;
  };
  let lo = Math.max(...w);
  let hi = w.reduce((a, b) => a + b, 0) + space * words.length;
  let best = pack(hi) as string[];
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    const r = pack(mid);
    if (r) {
      best = r;
      hi = mid;
    } else lo = mid;
  }
  return best;
};

const parseHex = (c: string): [number, number, number] => {
  let h = c.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  if (!/^[0-9a-fA-F]{6}/.test(h)) return [255, 255, 255];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const luminance = (c: string): number => {
  const [r, g, b] = parseHex(c);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

type Fit = { lines: string[]; fontSize: number };
export const fitText = (text: string, boxW: number, boxH: number, nLines: number, font: (size: number) => string): Fit => {
  const words = text.split(/\s+/).filter(Boolean);
  const wordWidth = (s: string) => measure(s, font(REF_SIZE));
  const lines = balancedLines(words, nLines, wordWidth);
  const widest = Math.max(...lines.map(wordWidth), 1);
  const byWidth = (boxW * WIDTH_SAFETY * REF_SIZE) / widest;
  const byHeight = boxH / (lines.length * LINE_HEIGHT);
  return { lines, fontSize: Math.max(4, Math.min(byWidth, byHeight)) };
};

const Item: React.FC<{ item: OnscreenItem; style: SubtitleStyle; fontFamily: string; language: string | null }> = ({
  item,
  style,
  fontFamily,
  language,
}) => {
  const { width, height } = useVideoConfig();
  const boxW = item.box.w * width;
  const boxH = item.box.h * height;
  const fit = useMemo(
    () => fitText(item.text, boxW, boxH, item.lines, (size) => `${style.fontWeight} ${size}px ${fontFamily}`),
    [item.text, boxW, boxH, item.lines, style.fontWeight, fontFamily],
  );
  const light = luminance(item.color) > 0.5;
  const em = fit.fontSize;
  const shadow = light
    ? `0 ${0.04 * em}px ${0.14 * em}px rgba(0,0,0,0.65), 0 0 ${0.05 * em}px rgba(0,0,0,0.45)`
    : `0 ${0.04 * em}px ${0.14 * em}px rgba(255,255,255,0.7), 0 0 ${0.05 * em}px rgba(255,255,255,0.45)`;
  return (
    <div
      data-onscreen={item.id}
      lang={language ?? undefined}
      style={{
        position: 'absolute',
        left: item.box.x * width,
        top: item.box.y * height,
        width: boxW,
        height: boxH,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        textAlign: 'center',
        fontFamily,
        fontWeight: style.fontWeight,
        fontSize: fit.fontSize,
        lineHeight: LINE_HEIGHT,
        color: item.color,
        textShadow: shadow,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
      }}
    >
      {fit.lines.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
    </div>
  );
};

export const OnscreenTextLayer: React.FC<{
  items: OnscreenItem[];
  style: SubtitleStyle;
  fontFamily: string;
  language: string | null;
}> = ({ items, style, fontFamily, language }) => {
  const active = useActiveOnscreen(items);
  if (!active.length) return null;
  return (
    <AbsoluteFill>
      {active.map((it) => (
        <Item key={it.id} item={it} style={style} fontFamily={fontFamily} language={language} />
      ))}
    </AbsoluteFill>
  );
};
