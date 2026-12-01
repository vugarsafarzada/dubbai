#!/usr/bin/env node
// Builds progress/<JOB_ID>/render/props.json and render/public/ (symlinks) for the DubbedVideo composition.
// Usage: node tools/remotion/scripts/build-props.mjs <JOB_ID>
// Exit codes: 0 ok, 1 missing/invalid input.
// Contract: docs/CONVENTIONS.md and tools/remotion/README.md

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REMOTION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(REMOTION_DIR, '..', '..');
const DUBBAI = path.join(ROOT, 'tools', 'bin', 'dubbai.mjs');
const EM_DASH_CHAR = String.fromCharCode(0x2014); // never write the literal character (lint-dash)
const EM_DASH = new RegExp(EM_DASH_CHAR, "g");
const CLIP_EXTS = ['.mp3', '.wav', '.m4a'];

const rel = (p) => path.relative(ROOT, p);
function fail(msg, code = 1) {
  console.error(`build-props: ERROR: ${msg}`);
  process.exit(code);
}
const warnings = [];
const warn = (msg) => {
  warnings.push(msg);
  console.warn(`build-props: warning: ${msg}`);
};
function readJson(file, what) {
  if (!fs.existsSync(file)) fail(`missing ${what}: ${rel(file)}`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`invalid JSON in ${rel(file)}: ${e.message}`);
  }
}
function requireFile(file, what, hint = '') {
  if (!fs.existsSync(file)) fail(`missing ${what}: ${rel(file)}${hint ? ` (${hint})` : ''}`);
  return file;
}
function ffprobe(file) {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    return JSON.parse(out);
  } catch (e) {
    fail(`ffprobe failed on ${rel(file)}: ${e.stderr || e.message}`);
  }
}
const parseRate = (r) => {
  if (!r || r === '0/0') return NaN;
  const [a, b] = String(r).split('/').map(Number);
  return b ? a / b : a;
};
function mediaDuration(file) {
  const p = ffprobe(file);
  const d = Number(p.format?.duration ?? p.streams?.find((s) => s.duration)?.duration);
  if (!Number.isFinite(d) || d <= 0) fail(`could not read duration of ${rel(file)}`);
  return d;
}
const round3 = (n) => Math.round(n * 1000) / 1000;
const cleanText = (s, where) => {
  const str = String(s ?? '');
  if (str.includes(EM_DASH_CHAR)) warn(`em dash replaced with "-" in ${where}`);
  return str.replace(EM_DASH, '-').trim();
};
// Remotion's render file server answers 404 for any file whose final path component is a symlink
// (it lstat()s the file), but it follows symlinked DIRECTORIES. So render/public/ holds one symlink per
// real media directory (realpath, so chains like source/input.mp4 -> input/... are resolved) and props
// reference "<alias>/<real file name>". Nothing is copied, even for multi GB videos.
const dirAliases = new Map(); // real directory -> alias inside public/
function expose(file, alias) {
  const real = fs.realpathSync(file);
  const dir = path.dirname(real);
  let a = dirAliases.get(dir);
  if (!a) {
    const used = new Set(dirAliases.values());
    a = alias;
    for (let n = 2; used.has(a); n++) a = `${alias}${n}`;
    dirAliases.set(dir, a);
  }
  return `${a}/${path.basename(real)}`;
}

// ---------- main ----------
const jobId = process.argv[2];
if (!jobId || jobId.startsWith('-')) fail('usage: build-props.mjs <JOB_ID>');
const jobDir = path.join(ROOT, 'progress', jobId);
const job = readJson(path.join(jobDir, 'job.json'), 'job.json (is the JOB_ID right?)');
const settings = readJson(path.join(ROOT, 'assets', 'settings.json'), 'assets/settings.json');
const k = job.kickoff ?? {};

const mode = k.dubbingType;
if (!['subtitle', 'voiceover', 'both'].includes(mode)) fail(`kickoff.dubbingType is "${mode}", expected subtitle|voiceover|both. Finish kickoff first.`);
if (!k.targetLanguage) fail('kickoff.targetLanguage is not set. Finish kickoff first.');
const wantsSubs = mode !== 'voiceover';
const wantsDub = mode !== 'subtitle';

// Source video
const sourceDir = path.join(jobDir, 'source');
const srcName = fs.existsSync(sourceDir) ? fs.readdirSync(sourceDir).find((f) => /^input\.[^.]+$/.test(f)) : null;
if (!srcName) fail(`no source video found: ${rel(sourceDir)}/input.<ext>`);
const srcPath = path.join(sourceDir, srcName);
if (!fs.existsSync(srcPath)) fail(`source symlink is broken: ${rel(srcPath)} (input file moved or deleted?)`);
const probe = ffprobe(srcPath);
const vs = probe.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
if (!vs) fail(`no video stream in ${rel(srcPath)}`);
let width = Number(vs.width);
let height = Number(vs.height);
const rotation = Number(
  vs.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? vs.tags?.rotate ?? 0,
);
if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width]; // phone videos: display size, not coded size
let fps = parseRate(vs.avg_frame_rate);
if (!Number.isFinite(fps) || fps <= 0 || fps > 120) fps = parseRate(vs.r_frame_rate);
if (!Number.isFinite(fps) || fps <= 0) fail(`could not read fps of ${rel(srcPath)}`);
fps = round3(fps);
const durationInSeconds = round3(Number(probe.format?.duration ?? vs.duration));
if (!Number.isFinite(durationInSeconds) || durationInSeconds <= 0) fail(`could not read duration of ${rel(srcPath)}`);
if (width % 2 || height % 2) warn(`odd video size ${width}x${height}; h264 needs even dimensions, Remotion may fail`);

// Translation -> subtitles
const lang = k.targetLanguage;
const tr = readJson(path.join(jobDir, 'translation', `translation.${lang}.json`), `translation for "${lang}"`);
if (!Array.isArray(tr.segments) || !tr.segments.length) fail(`translation.${lang}.json has no segments`);
const segments = [...tr.segments].sort((a, b) => a.start - b.start);
for (const s of segments) {
  if (!s.id || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start) {
    fail(`bad segment in translation.${lang}.json: ${JSON.stringify(s).slice(0, 200)}`);
  }
}
const subtitles = segments.map((s) => ({
  id: s.id,
  start: round3(s.start),
  end: round3(Math.min(s.end, durationInSeconds)),
  text: cleanText(s.subtitle ?? s.target, `subtitle ${s.id}`),
  speaker: s.speaker ?? null,
}));
if (wantsSubs) {
  const empty = subtitles.filter((c) => !c.text).map((c) => c.id);
  if (empty.length) warn(`segments without subtitle text (not shown): ${empty.join(', ')}`);
}

// Style
const styleId = k.subtitleStyle || settings.defaultSubtitleStyle;
if (!styleId) fail('kickoff.subtitleStyle is not set and assets/settings.json has no defaultSubtitleStyle');
const style = readJson(path.join(ROOT, 'assets', 'subtitle-styles', `${styleId}.json`), `subtitle style "${styleId}"`);
// Per-job override: kickoff.subtitleStyleOverrides is deep-merged over the shared style (the style file is never edited).
const deepMerge = (a, b) => {
  for (const [key, v] of Object.entries(b)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && a[key] && typeof a[key] === 'object') deepMerge(a[key], v);
    else a[key] = v;
  }
  return a;
};
if (k.subtitleStyleOverrides && typeof k.subtitleStyleOverrides === 'object') {
  deepMerge(style, k.subtitleStyleOverrides);
  console.log(`Style overrides applied: ${JSON.stringify(k.subtitleStyleOverrides)}`);
}
let fontFile = null;
if (style.fontSource === 'local') {
  if (!style.fontFile) fail(`style ${styleId} has fontSource "local" but no fontFile`);
  fontFile = requireFile(path.join(ROOT, 'assets', 'fonts', style.fontFile), `font file of style ${styleId}`);
}

// Burned-in subtitles (hidden with a blur; strength at 1080p height, scaled when drawn)
const blurPx = Number.isFinite(Number(settings.burnedInBlurPx)) ? Number(settings.burnedInBlurPx) : 28;
// Subtitle safe area (owner rule 2026-12-01): subtitles never in the zone social apps / players cover.
const SAFE_KEYS = ['verticalBottomPct', 'verticalTopPct', 'verticalSidePct', 'landscapeBottomPct', 'landscapeTopPct', 'landscapeSidePct'];
const safeArea = settings.subtitleSafeArea && SAFE_KEYS.every((key) => Number.isFinite(Number(settings.subtitleSafeArea[key])))
  ? Object.fromEntries(SAFE_KEYS.map((key) => [key, Number(settings.subtitleSafeArea[key])]))
  : undefined;
if (!safeArea) warn('assets/settings.json subtitleSafeArea missing or incomplete; Remotion uses its built-in safe area defaults');
let blurRegion = null;
let blurTrack = null;
let subtitleAnchor = null; // where new cues are centered: median center of the old caption boxes
if (wantsSubs) {
  const regionFile = path.join(jobDir, 'subtitles', 'burned_in_region.json');
  const br = readJson(regionFile, 'burned_in_region.json (run the subtitle_region stage; write {"detected": false} if the video has no subtitles)');
  if (br.detected) {
    const r = br.region ?? {};
    for (const key of ['x', 'y', 'w', 'h']) {
      if (!Number.isFinite(r[key]) || r[key] < 0 || r[key] > 1) fail(`burned_in_region.json region.${key} must be 0..1, got ${r[key]}`);
    }
    // Any style works: the old captions are hidden with a blur (canCoverBurnedIn is ignored).
    // Dynamic blur: follow the old captions (burned_in_track.json). Missing file -> static blurRegion for the whole video.
    const trackFile = path.join(jobDir, 'subtitles', 'burned_in_track.json');
    if (fs.existsSync(trackFile)) {
      const tr = readJson(trackFile, 'burned_in_track.json');
      const EXT = 0.12; // seconds added on both ends of each old caption
      // Extra box padding on each side (fraction of width/height). Tightened tracks (tighten_text_boxes.py) are already
      // padded around the letters, so they get none: extra padding is what made the blur cover empty background.
      const PAD = tr.tight === true ? 0 : 0.01;
      if (tr.tight !== true) warn('burned_in_track.json is not tightened: run tools/bin/py tools/pipeline/tighten_text_boxes.py ' + jobId + ' (blur boxes are bigger than the letters)');
      blurTrack = (tr.cues ?? []).map((c) => {
        const x = Math.max(0, c.box.x - PAD);
        const y = Math.max(0, c.box.y - PAD);
        return {
          start: round3(Math.max(0, c.start - EXT)),
          end: round3(Math.min(durationInSeconds, c.end + EXT)),
          x: round3(x),
          y: round3(y),
          w: round3(Math.min(1, c.box.x + c.box.w + PAD) - x),
          h: round3(Math.min(1, c.box.y + c.box.h + PAD) - y),
        };
      });
    }
    if (blurTrack?.length) {
      // Duration weighted median of the box centers (robust against a stray tall box).
      const wmedian = (items) => {
        const sorted = items.sort((a, b) => a[0] - b[0]);
        const half = sorted.reduce((t, i) => t + i[1], 0) / 2;
        let acc = 0;
        for (const [v, wt] of sorted) {
          acc += wt;
          if (acc >= half) return v;
        }
        return sorted[sorted.length - 1][0];
      };
      const cx = wmedian(blurTrack.map((c) => [c.x + c.w / 2, Math.max(0.001, c.end - c.start)]));
      const cy = wmedian(blurTrack.map((c) => [c.y + c.h / 2, Math.max(0.001, c.end - c.start)]));
      subtitleAnchor = { x: round3(cx), y: round3(cy) };
    }
    blurRegion = { x: r.x, y: r.y, w: r.w, h: r.h };
  }
}

// Hold new cues while the old caption under them is still blurred (owner rule 2026-12-01): a new cue must not leave
// the screen before the old caption it covers, otherwise the empty blur patch shows. Each visible cue is extended to
// the end of every blur box it overlaps (chained), but never past the start of the next visible cue.
if (blurTrack?.length) {
  const visible = subtitles.filter((c) => c.text);
  const held = [];
  visible.forEach((c, i) => {
    const limit = Math.min(visible[i + 1]?.start ?? durationInSeconds, durationInSeconds);
    let end = c.end;
    for (let changed = true; changed; ) {
      changed = false;
      for (const b of blurTrack) {
        if (b.start < end && b.end > end && b.start < limit) {
          const next = round3(Math.min(b.end, limit));
          if (next > end) {
            end = next;
            changed = true;
          }
        }
      }
    }
    if (end > c.end) {
      held.push(`${c.id} +${(end - c.end).toFixed(2)}s`);
      c.end = end;
    }
  });
  if (held.length) console.log(`Cues held until the old caption under them is gone (${held.length}): ${held.join(', ')}`);
}

// On-screen text translation (kickoff.translateOnScreenText): titles/captions/labels blurred and replaced.
// blurBox (tighten_text_boxes.py): tight box around the original letters for the blur; box stays the text area.
const blurBoxOf = (bb) =>
  bb && ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(bb[key]) && bb[key] >= 0 && bb[key] <= 1) && bb.w > 0 && bb.h > 0
    ? { x: bb.x, y: bb.y, w: Math.min(bb.w, 1 - bb.x), h: Math.min(bb.h, 1 - bb.y) }
    : null;
const onscreenText = [];
if (k.translateOnScreenText === true) {
  const osFile = path.join(jobDir, 'onscreen', `onscreen_text.${lang}.json`);
  if (!fs.existsSync(osFile)) {
    warn(`translateOnScreenText is on but ${rel(osFile)} is missing; no on-screen text is rendered`);
  } else {
    const osj = readJson(osFile, 'onscreen_text json');
    const OS_EXT = 0.1; // seconds added on both ends of each item
    const noBlurBox = [];
    for (const it of osj.items ?? []) {
      const text = cleanText(it.target, `on-screen text ${it.id}`);
      if (it.translate !== true || !text) continue;
      const b = it.box ?? {};
      if (!['x', 'y', 'w', 'h'].every((key) => Number.isFinite(b[key]) && b[key] >= 0 && b[key] <= 1) || !(b.w > 0) || !(b.h > 0)) {
        warn(`on-screen text ${it.id} skipped: bad box ${JSON.stringify(b)}`);
        continue;
      }
      if (!Number.isFinite(it.start) || !Number.isFinite(it.end) || it.end <= it.start) {
        warn(`on-screen text ${it.id} skipped: bad times`);
        continue;
      }
      if (!blurBoxOf(it.blurBox)) noBlurBox.push(String(it.id));
      onscreenText.push({
        id: String(it.id),
        start: round3(Math.max(0, it.start - OS_EXT)),
        end: round3(Math.min(durationInSeconds, it.end + OS_EXT)),
        box: { x: b.x, y: b.y, w: Math.min(b.w, 1 - b.x), h: Math.min(b.h, 1 - b.y) },
        ...(blurBoxOf(it.blurBox) ? { blurBox: blurBoxOf(it.blurBox) } : {}),
        lines: Math.max(1, Math.round(Number(it.lines) || 1)),
        align: ['left', 'center', 'right'].includes(it.align) ? it.align : 'center',
        color: typeof it.color === 'string' && it.color ? it.color : '#ffffff',
        text,
      });
    }
    if (noBlurBox.length) warn(`on-screen items without blurBox (blur uses the whole text box): ${noBlurBox.join(', ')}. Run tools/bin/py tools/pipeline/tighten_text_boxes.py ${jobId}`);
  }
}

// Audio
const audio = {
  ambientSrc: null,
  originalVocalsSrc: null,
  duckDb: Number(settings.originalVocalsDuckDb ?? -20),
  gapDb: Number(settings.originalVocalsGapDb ?? -8),
  ambientDb: Number(settings.ambientDb ?? 0),
  clips: [],
};
if (wantsDub) {
  const vocals = requireFile(path.join(jobDir, 'audio', 'vocals.wav'), 'separated vocals', 'run the audio_separation stage');
  const ambient = requireFile(path.join(jobDir, 'audio', 'ambient.wav'), 'separated ambient', 'run the audio_separation stage');
  // kickoff.keepOriginalVoices: false = the original speakers are not heard at all (only ambient + dub).
  // null/undefined (jobs from before the question existed) keeps the old behavior: original voices ducked.
  if (k.keepOriginalVoices === false) console.log('keepOriginalVoices is off: original vocals are left out of the mix');
  else audio.originalVocalsSrc = expose(vocals, 'audio');
  audio.ambientSrc = expose(ambient, 'audio');

  const va = readJson(path.join(jobDir, 'voices', 'voice_assignments.json'), 'voice_assignments.json (run the casting stage)');
  const bySpeaker = new Map((va.assignments ?? []).map((a) => [a.speaker, a]));
  const ttsDir = path.join(jobDir, 'voices', 'tts');
  const missing = [];
  const unassigned = new Set();
  for (const s of segments) {
    const clipName = CLIP_EXTS.map((e) => `${s.id}${e}`).find((f) => fs.existsSync(path.join(ttsDir, f)));
    if (!clipName) {
      missing.push(s.id);
      continue;
    }
    if (s.speaker && !bySpeaker.has(s.speaker)) unassigned.add(s.speaker);
    const clipPath = path.join(ttsDir, clipName);
    const dur = mediaDuration(clipPath);
    const a = bySpeaker.get(s.speaker);
    audio.clips.push({
      id: s.id,
      src: expose(clipPath, 'tts'),
      start: round3(s.start),
      end: round3(s.start + dur),
      volumeDb: Number.isFinite(a?.volumeDb) ? a.volumeDb : 0,
    });
  }
  if (missing.length) {
    fail(`missing TTS clips in ${rel(ttsDir)} for segments: ${missing.join(', ')} (expected <segment_id>.mp3 or .wav)`);
  }
  if (unassigned.size) warn(`speakers without a voice assignment: ${[...unassigned].join(', ')}`);
  audio.clips.forEach((c, i) => {
    const next = audio.clips[i + 1];
    if (next && c.end > next.start + 0.05) {
      warn(`clip ${c.id} (${(c.end - c.start).toFixed(2)}s) overlaps next segment ${next.id} by ${(c.end - next.start).toFixed(2)}s; shorten the TTS text`);
    }
    if (c.end > durationInSeconds) warn(`clip ${c.id} ends after the video (${c.end}s > ${durationInSeconds}s); its tail is cut`);
  });
}

const videoSrc = expose(srcPath, 'video');
const fontSrc = fontFile ? expose(fontFile, 'fonts') : null;

// render/public: rebuild the directory symlinks from scratch (only links live here, never real files)
const renderDir = path.join(jobDir, 'render');
const publicDir = path.join(renderDir, 'public');
fs.mkdirSync(publicDir, { recursive: true });
for (const f of fs.readdirSync(publicDir)) fs.rmSync(path.join(publicDir, f), { recursive: true, force: true });
for (const [dir, alias] of dirAliases) fs.symlinkSync(dir, path.join(publicDir, alias), 'dir');

const props = {
  videoSrc,
  width,
  height,
  fps,
  durationInSeconds,
  mode,
  language: lang,
  subtitles,
  style,
  blurRegion,
  subtitleAnchor,
  blurTrack,
  blurPx,
  safeArea,
  onscreenText,
  fontSrc,
  audio,
};
const propsFile = path.join(renderDir, 'props.json');
fs.writeFileSync(propsFile, JSON.stringify(props, null, 2) + '\n');

const summary =
  `Props built: ${width}x${height} ${fps}fps ${durationInSeconds}s, mode=${mode}, style=${styleId}, ` +
  `cues=${subtitles.length}, blur=${blurRegion ? blurPx + 'px' + (blurTrack ? ` (track ${blurTrack.length} cues)` : ' (static)') : 'no'}, onscreenText=${onscreenText.length}, dubClips=${audio.clips.length}` +
  (warnings.length ? `, warnings=${warnings.length}` : '');
console.log(summary);
console.log(rel(propsFile));
try {
  execFileSync('node', [DUBBAI, 'log', jobId, 'remotion-engineer', summary + (warnings.length ? `. Warnings: ${warnings.join('; ')}` : '')], {
    stdio: 'ignore',
  });
} catch {
  /* logging must never break the build */
}
