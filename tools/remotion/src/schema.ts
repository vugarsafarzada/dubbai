// Props contract of the DubbedVideo composition. Documented in tools/remotion/README.md.
// render/props.json (written by scripts/build-props.mjs) must match this schema.
import { z } from 'zod';
import { zColor } from '@remotion/zod-types';

export const styleSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  fontFamily: z.string(),
  fontSource: z.enum(['google', 'local']),
  fontCssUrl: z.string().optional(), // https://fonts.googleapis.com/css2?family=...; when set it is loaded instead of the package lookup
  fontFile: z.string().optional(),
  fontWeight: z.number().min(100).max(900),
  fontSizePct: z.number().positive(),
  lineHeight: z.number().positive(),
  textTransform: z.enum(['none', 'uppercase', 'lowercase']),
  color: zColor(),
  stroke: z.object({ enabled: z.boolean(), color: zColor(), widthPx: z.number().min(0) }),
  shadow: z.object({ enabled: z.boolean(), color: zColor(), blurPx: z.number().min(0), offsetYPx: z.number() }),
  background: z.object({
    enabled: z.boolean(),
    color: zColor(),
    opacity: z.number().min(0).max(1),
    paddingXPct: z.number().min(0),
    paddingYPct: z.number().min(0),
    radiusPx: z.number().min(0),
  }),
  position: z.object({
    anchor: z.enum(['bottom', 'top']),
    marginPct: z.number().min(0),
    maxWidthPct: z.number().positive().max(100),
    align: z.enum(['left', 'center', 'right']),
  }),
  maxLines: z.number().int().positive(),
  canCoverBurnedIn: z.boolean().optional(), // deprecated, ignored
});

export const cueSchema = z.object({
  id: z.string(),
  start: z.number().min(0),
  end: z.number().min(0),
  text: z.string(),
  speaker: z.string().nullable(),
});

export const regionSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});

// On-screen text (titles, captions, labels) that is blurred and replaced by its translation.
export const onscreenItemSchema = z.object({
  id: z.string(),
  start: z.number().min(0),
  end: z.number().min(0),
  box: regionSchema, // normalized to the full frame
  blurBox: regionSchema.optional(), // tight box around the original letters (tighten_text_boxes.py); blur uses it, text uses box
  lines: z.number().int().positive(),
  align: z.enum(['left', 'center', 'right']).optional(),
  color: z.string(), // detected text color
  text: z.string(), // translated text
});

export const clipSchema = z.object({
  id: z.string(),
  src: z.string(),
  start: z.number().min(0),
  end: z.number().min(0),
  volumeDb: z.number(),
});

export const safeAreaSchema = z.object({
  verticalBottomPct: z.number().min(0).max(45),
  verticalTopPct: z.number().min(0).max(45),
  verticalSidePct: z.number().min(0).max(30),
  landscapeBottomPct: z.number().min(0).max(45),
  landscapeTopPct: z.number().min(0).max(45),
  landscapeSidePct: z.number().min(0).max(30),
});

export const dubbedVideoSchema = z.object({
  videoSrc: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive(),
  durationInSeconds: z.number().positive(),
  mode: z.enum(['subtitle', 'voiceover', 'both']),
  // BCP 47 code of the subtitle language (kickoff.targetLanguage). Sets lang="..." so textTransform
  // follows the language rules (Azerbaijani/Turkish: i -> İ, ı -> I).
  language: z.string().nullable(),
  subtitles: z.array(cueSchema),
  style: styleSchema,
  blurRegion: regionSchema.nullable().optional(),
  // Per old caption boxes with times (burned_in_track.json). null/absent: blur the static blurRegion all the time.
  blurTrack: z.array(regionSchema.extend({ start: z.number(), end: z.number() })).nullable().optional(),
  // Center (0..1 of the frame) where new cues are centered: median center of the old caption boxes, duration weighted
  // (build-props, from burned_in_track.json). null/absent: the center of blurRegion.
  subtitleAnchor: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).nullable().optional(),
  coverRegion: regionSchema.nullable().optional(), // deprecated alias of blurRegion (old props.json)
  // On-screen text items (kickoff.translateOnScreenText). Times already extended by 0.1 s on both ends.
  onscreenText: z.array(onscreenItemSchema).optional(),
  // Blur radius in px at 1080p of the shorter side (assets/settings.json burnedInBlurPx); scaled by min(width, height) / 1080 when drawn.
  blurPx: z.number().min(0).optional(),
  // Subtitle safe area (assets/settings.json subtitleSafeArea, owner rule 2026-12-01). Absent: built-in defaults.
  safeArea: safeAreaSchema.optional(),
  // Zoom of the VIDEO layers only (video, blur, on-screen text). Subtitles are never zoomed. Default 1.
  videoZoom: z.number().positive().optional(),
  // Public path of the local font file (style.fontSource "local"), set by build-props. null for Google fonts.
  fontSrc: z.string().nullable(),
  audio: z.object({
    ambientSrc: z.string().nullable(),
    originalVocalsSrc: z.string().nullable(),
    duckDb: z.number(),
    gapDb: z.number(),
    ambientDb: z.number(),
    clips: z.array(clipSchema),
  }),
});

export type SubtitleStyle = z.infer<typeof styleSchema>;
export type Cue = z.infer<typeof cueSchema>;
export type Region = z.infer<typeof regionSchema>;
export type OnscreenItem = z.infer<typeof onscreenItemSchema>;
export type DubClip = z.infer<typeof clipSchema>;
export type SafeAreaSettings = z.infer<typeof safeAreaSchema>;
export type DubbedVideoProps = z.infer<typeof dubbedVideoSchema>;

// Used by the Studio when no --props are given. Renders a placeholder (no video).
export const defaultProps: DubbedVideoProps = {
  videoSrc: '',
  width: 1920,
  height: 1080,
  fps: 30,
  durationInSeconds: 5,
  mode: 'subtitle',
  language: 'az',
  subtitles: [
    { id: 's0001', start: 0.5, end: 4.5, text: 'Salam! Bu, DubbAI subtitr nümunəsidir: ə ğ ı ö ş ü ç', speaker: 'SPK1' },
  ],
  style: {
    id: 'clean-box',
    name: 'Clean Box',
    fontFamily: 'Inter',
    fontSource: 'google',
    fontWeight: 700,
    fontSizePct: 4.6,
    lineHeight: 1.25,
    textTransform: 'none',
    color: '#fffcf2',
    stroke: { enabled: false, color: '#000000', widthPx: 0 },
    shadow: { enabled: false, color: '#000000', blurPx: 0, offsetYPx: 0 },
    background: { enabled: true, color: '#252422', opacity: 1, paddingXPct: 1.6, paddingYPct: 0.8, radiusPx: 10 },
    position: { anchor: 'bottom', marginPct: 7, maxWidthPct: 86, align: 'center' },
    maxLines: 2,
    canCoverBurnedIn: true,
  },
  blurRegion: null,
  blurPx: 28,
  fontSrc: null,
  audio: { ambientSrc: null, originalVocalsSrc: null, duckDb: -20, gapDb: -8, ambientDb: 0, clips: [] },
};
