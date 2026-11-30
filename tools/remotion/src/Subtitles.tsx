// Style driven subtitle layer + burned-in subtitle blur.
import React, { useMemo } from 'react';
import { AbsoluteFill, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Video } from '@remotion/media';
import type { Cue, Region, SubtitleStyle } from './schema';

const COVER_PAD = 0.02; // 2% of width/height on each side of the detected region

const withOpacity = (color: string, opacity: number): string =>
  opacity >= 1 ? color : `color-mix(in srgb, ${color} ${Math.round(opacity * 1000) / 10}%, transparent)`;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export const padRegion = (r: Region): Region => {
  const x = clamp01(r.x - COVER_PAD);
  const y = clamp01(r.y - COVER_PAD);
  return { x, y, w: clamp01(r.x + r.w + COVER_PAD) - x, h: clamp01(r.y + r.h + COVER_PAD) - y };
};

const useActiveCues = (cues: Cue[]): Cue[] => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  return useMemo(() => cues.filter((c) => t >= c.start && t < c.end && c.text.trim() !== ''), [cues, t]);
};

// Size base of every style value: the video's SHORTER side (so a vertical 720x1280 video looks like the 16:9 preview).
export const sizeBase = (width: number, height: number): number => Math.min(width, height);

const textStyle = (style: SubtitleStyle, fontFamily: string, height: number, width: number): React.CSSProperties => {
  const base = sizeBase(width, height);
  const scale = base / 1080; // style px values are defined at 1080p of the shorter side
  const shadows: string[] = [];
  if (style.shadow.enabled) {
    shadows.push(`0px ${style.shadow.offsetYPx * scale}px ${style.shadow.blurPx * scale}px ${style.shadow.color}`);
  }
  const bg = style.background;
  return {
    fontFamily,
    fontWeight: style.fontWeight,
    fontSize: (style.fontSizePct / 100) * base,
    lineHeight: style.lineHeight,
    textTransform: style.textTransform,
    color: style.color,
    whiteSpace: 'pre-line',
    overflowWrap: 'break-word',
    textShadow: shadows.length ? shadows.join(', ') : undefined,
    // Stroke is drawn centered on the glyph edge; paint-order puts the fill on top so the visible outline = widthPx.
    WebkitTextStroke: style.stroke.enabled && style.stroke.widthPx > 0 ? `${style.stroke.widthPx * 2 * scale}px ${style.stroke.color}` : undefined,
    paintOrder: 'stroke fill',
    // Per line box (like TV subtitles) when the style has a background.
    backgroundColor: bg.enabled ? withOpacity(bg.color, bg.opacity) : undefined,
    padding: bg.enabled ? `${(bg.paddingYPct / 100) * base}px ${(bg.paddingXPct / 100) * width}px` : undefined,
    borderRadius: bg.enabled ? bg.radiusPx * scale : undefined,
    boxDecorationBreak: 'clone',
    WebkitBoxDecorationBreak: 'clone',
  };
};

// Two stacked layers with identical layout: boxes below, text above. With a single span, the box of
// line N+1 is painted over the descenders of line N (commas, cedillas) when paddingY > half leading.
const cell: React.CSSProperties = { gridArea: '1 / 1' };
const CueText: React.FC<{ cue: Cue; style: React.CSSProperties; lang: string | null }> = ({ cue, style, lang }) => (
  <div data-cue={cue.id} lang={lang ?? undefined} style={{ display: 'inline-grid', maxWidth: '100%' }}>
    <div style={cell} aria-hidden>
      <span style={{ ...style, color: 'transparent', WebkitTextStroke: undefined, textShadow: undefined }}>{cue.text}</span>
    </div>
    <div style={cell}>
      <span style={{ ...style, backgroundColor: 'transparent' }}>{cue.text}</span>
    </div>
  </div>
);

/**
 * Text area for cover mode. One line of text is vertically centered in the (padded) region.
 * Width: the wider of the region and style maxWidthPct, centered on the region, clamped to the frame,
 * so short burned-in regions do not force narrow, many-line wrapping.
 * Extra lines grow away from the nearest frame edge (upward for bottom regions), never off-screen.
 */
const coverTextArea = (r: Region, style: SubtitleStyle, width: number, height: number): React.CSSProperties => {
  const textW = Math.min(width, Math.max(r.w * width, (style.position.maxWidthPct / 100) * width));
  const centerX = (r.x + r.w / 2) * width;
  const left = Math.min(Math.max(0, centerX - textW / 2), width - textW);
  // Layout height of one line. Inline vertical padding is drawn outside the line box, so it is not counted.
  const lineBox = (style.fontSizePct / 100) * sizeBase(width, height) * style.lineHeight;
  const inset = Math.max(0, (r.h * height - lineBox) / 2);
  const bottomRegion = r.y + r.h / 2 >= 0.5;
  const base: React.CSSProperties = {
    position: 'absolute',
    left,
    width: textW,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: 0.01 * sizeBase(width, height),
  };
  return bottomRegion
    ? { ...base, top: 0, height: (r.y + r.h) * height, justifyContent: 'flex-end', paddingBottom: inset }
    : { ...base, top: r.y * height, bottom: 0, justifyContent: 'flex-start', paddingTop: inset };
};


const FEATHER = 0.006; // soft edge radius, fraction of the frame height

/**
 * A blurred, muted copy of the source video, aligned with the frame, visible only inside the region
 * (solid core = padded region, soft ramp of FEATHER outside it). The blur is applied to the full-frame copy
 * and then masked, so the blur never fades to transparent at the region border.
 * blurPx is defined at 1080p of the shorter side and scaled by min(width, height) / 1080.
 */
export type BlurCue = Region & { start: number; end: number };

export const BlurPatch: React.FC<{ regions: Region[]; videoSrc: string | null; blurPx: number }> = ({ regions, videoSrc, blurPx }) => {
  const { width, height } = useVideoConfig();
  if (!videoSrc || regions.length === 0) return null;
  const base = sizeBase(width, height);
  const f = FEATHER * base;
  // Soft white rectangles on black as an SVG alpha mask (union of all active boxes).
  const rects = regions
    .map((r) => `<rect x='${r.x * width}' y='${r.y * height}' width='${r.w * width}' height='${r.h * height}' rx='${f}' fill='white'/>`)
    .join('');
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}' viewBox='0 0 ${width} ${height}'>` +
    `<defs><filter id='b' x='-20%' y='-20%' width='140%' height='140%'><feGaussianBlur stdDeviation='${f / 2}'/></filter></defs>` +
    `<g filter='url(#b)'>${rects}</g></svg>`;
  const url = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  const mask: React.CSSProperties = {
    WebkitMaskImage: url,
    maskImage: url,
    WebkitMaskSize: '100% 100%',
    maskSize: '100% 100%',
    WebkitMaskRepeat: 'no-repeat',
    maskRepeat: 'no-repeat',
  };
  const scale = base / 1080;
  return (
    <AbsoluteFill data-blur="burned-in" style={mask}>
      <AbsoluteFill style={{ filter: `blur(${blurPx * scale}px)` }}>
        <Video src={staticFile(videoSrc)} muted objectFit="contain" style={{ width: '100%', height: '100%' }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const alignToFlex ={ left: 'flex-start', center: 'center', right: 'flex-end' } as const;

/** Boxes of old burned-in captions to blur right now (track, or the padded static region when there is no track). */
export const useBurnedInBoxes = (blurRegion: Region | null, blurTrack: BlurCue[] | null): Region[] => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!blurRegion) return [];
  if (!blurTrack) return [padRegion(blurRegion)];
  const t = frame / fps;
  return blurTrack.filter((c) => t >= c.start && t < c.end);
};

/**
 * Subtitle text layer. The blur of old captions is drawn by DubbedVideo (one shared BlurLayer);
 * here only the new text is placed (on the old caption region when there is one).
 */
export const SubtitleLayer: React.FC<{
  cues: Cue[];
  style: SubtitleStyle;
  blurRegion: Region | null;
  fontFamily: string;
  language: string | null;
}> = ({ cues, style, blurRegion, fontFamily, language }) => {
  const { width, height } = useVideoConfig();
  const active = useActiveCues(cues);
  const tStyle = textStyle(style, fontFamily, height, width);

  if (blurRegion) {
    const r = padRegion(blurRegion);
    return (
      <AbsoluteFill>
        <div style={coverTextArea(r, style, width, height)}>
          {active.map((cue) => (
            <div key={cue.id} style={{ maxWidth: '100%' }}>
              <CueText cue={cue} lang={language} style={tStyle} />
            </div>
          ))}
        </div>
      </AbsoluteFill>
    );
  }

  if (!active.length) return null;
  const pos = style.position;
  const margin = (pos.marginPct / 100) * height;
  return (
    <AbsoluteFill
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: pos.anchor === 'bottom' ? 'flex-end' : 'flex-start',
        alignItems: alignToFlex[pos.align],
        paddingBottom: pos.anchor === 'bottom' ? margin : 0,
        paddingTop: pos.anchor === 'top' ? margin : 0,
        paddingLeft: ((100 - pos.maxWidthPct) / 200) * width,
        paddingRight: ((100 - pos.maxWidthPct) / 200) * width,
        gap: 0.01 * sizeBase(width, height),
      }}
    >
      {active.map((cue) => (
        <div key={cue.id} style={{ maxWidth: (pos.maxWidthPct / 100) * width, textAlign: pos.align }}>
          <CueText cue={cue} lang={language} style={tStyle} />
        </div>
      ))}
    </AbsoluteFill>
  );
};
