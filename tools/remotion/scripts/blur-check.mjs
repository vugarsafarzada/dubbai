#!/usr/bin/env node
// Whole-video blur coverage check for one rendered version (used by render.mjs, also a CLI).
// 1. Render a blur-only pass (props copy with subtitles: [] and onscreenText: [], muted, reduced scale)
//    into progress/<J>/render/qa/blur_only_vN.mp4.
// 2. Run tools/pipeline/check_blur_coverage.py on it (4 fps Apple Vision OCR on the caption band).
// 3. Save progress/<J>/render/qa/blur_check_vN.json {status, holes[], checkedAt, ...}, record it on the version in
//    job.json (versions[].blurCheck) and log it.
// status: pass (no holes) | holes (undismissed holes) | dismissed (all holes dismissed with a reason) | error | skipped
//
// CLI: node tools/remotion/scripts/blur-check.mjs <JOB_ID> <vN|vN.mp4> [--dismiss "8.0-8.25:shirt print"]... [--rerender] [--video <mp4>] [--scale 1]
// Exit codes: 0 pass/dismissed/skipped, 2 holes, 1 error.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readJob, writeJob, log as jobLog } from '../../bin/dubbai.mjs';

const REMOTION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(REMOTION_DIR, '..', '..');
const AGENT = 'remotion-engineer';
export const DEFAULT_SCALE = 1;
export const DEFAULT_CRF = 28;

const logJob = (id, msg) => { try { jobLog(id, AGENT, msg); } catch (e) { console.error('blur-check: log failed', e.message); } };
const noDash = (s) => String(s).replaceAll('\u2014', '-');

export function needsBlurCheck(props) {
  return (props.mode === 'subtitle' || props.mode === 'both') && !!(props.blurTrack || props.blurRegion || props.coverRegion);
}

/** "8.0-8.25:shirt print" -> {start, end, reason} */
export function parseDismiss(spec) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*:\s*(.+?)\s*$/.exec(spec);
  if (!m) throw new Error(`bad --dismiss "${spec}" (expected "START-END:reason", seconds)`);
  return { start: Number(m[1]), end: Number(m[2]), reason: noDash(m[3]) };
}

function summarize(holes) {
  const open = holes.filter((h) => !h.dismissed);
  return open.length ? 'holes' : holes.length ? 'dismissed' : 'pass';
}

/** Core: returns the result object (also persisted). */
export function runBlurCheck(jobId, file, { dismiss = [], rerender = false, video = null, scale = DEFAULT_SCALE, crf = DEFAULT_CRF } = {}) {
  const version = file.replace(/\.mp4$/, '');
  const jobDir = path.join(ROOT, 'progress', jobId);
  const qaDir = path.join(jobDir, 'render', 'qa');
  fs.mkdirSync(qaDir, { recursive: true });
  const resultFile = path.join(qaDir, `blur_check_${version}.json`);
  const blurVideo = video ? path.resolve(video) : path.join(qaDir, `blur_only_${version}.mp4`);
  const prev = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, 'utf8')) : null;
  const result = { version: file, status: 'error', holes: [], checkedAt: new Date().toISOString(), blurOnly: path.relative(ROOT, blurVideo), scale, crf, note: '' };
  try {
    const propsFile = path.join(jobDir, 'render', 'props.json');
    const props = JSON.parse(fs.readFileSync(propsFile, 'utf8'));
    if (!video && (rerender || !fs.existsSync(blurVideo))) {
      const bo = path.join(qaDir, `props_blur_only_${version}.json`);
      fs.writeFileSync(bo, JSON.stringify({ ...props, subtitles: [], onscreenText: [] }));
      const args = ['remotion', 'render', 'src/index.ts', 'DubbedVideo', blurVideo, `--props=${bo}`,
        `--public-dir=${path.join(jobDir, 'render', 'public')}`, '--codec=h264', `--crf=${crf}`, '--pixel-format=yuv420p',
        '--muted', '--overwrite', `--scale=${scale}`, '--log=error'];
      console.log(`blur-check: rendering blur-only pass ${path.relative(ROOT, blurVideo)} (scale ${scale}, crf ${crf})`);
      const r = spawnSync('npx', args, { cwd: REMOTION_DIR, stdio: 'inherit' });
      if (r.status !== 0 || !fs.existsSync(blurVideo)) throw new Error(`blur-only render failed (exit ${r.status})`);
    }
    const py = spawnSync(path.join(ROOT, 'tools', 'bin', 'py'),
      [path.join(ROOT, 'tools', 'pipeline', 'check_blur_coverage.py'), jobId, '--video', blurVideo], { cwd: ROOT, encoding: 'utf8' });
    process.stdout.write(py.stdout || '');
    if (py.status !== 0 && py.status !== 2) throw new Error(`check_blur_coverage.py exited ${py.status}: ${(py.stderr || '').slice(-500)}`);
    const cov = JSON.parse(fs.readFileSync(path.join(jobDir, 'tmp', 'blur_coverage.json'), 'utf8'));
    let holes = cov.holes.map((h) => ({ start: h.start, end: h.end, text: noDash(h.texts?.[0] ?? '') }));
    // carry over earlier dismissals (same overlapping range), then apply new ones
    const dismissals = [...(prev?.holes ?? []).filter((h) => h.dismissed).map((h) => ({ start: h.start, end: h.end, reason: h.dismissed })), ...dismiss];
    for (const h of holes) {
      const d = dismissals.find((x) => h.start < x.end && h.end > x.start);
      if (d) h.dismissed = d.reason;
    }
    const unmatched = dismiss.filter((d) => !holes.some((h) => h.start < d.end && h.end > d.start));
    if (unmatched.length) result.note = `dismiss ranges matching no hole: ${unmatched.map((d) => `${d.start}-${d.end}`).join(', ')}`;
    result.holes = holes;
    result.status = summarize(holes);
  } catch (e) {
    result.status = 'error';
    result.note = noDash(e.message);
  }
  fs.writeFileSync(resultFile, JSON.stringify(result, null, 2));
  recordOnVersion(jobId, file, result);
  reportResult(jobId, result);
  return result;
}

export function recordOnVersion(jobId, file, result) {
  const j = readJob(jobId);
  const v = j.versions.find((x) => x.file === file);
  if (!v) { console.error(`blur-check: warning: ${file} not registered in job.json, result only in qa/ json`); return; }
  v.blurCheck = { status: result.status, holes: result.holes.length, dismissed: result.holes.filter((h) => h.dismissed).length, checkedAt: result.checkedAt };
  writeJob(j);
}

export function reportResult(jobId, r) {
  const fmt = (h) => `${h.start.toFixed(2)}-${h.end.toFixed(2)}s${h.dismissed ? ` [dismissed: ${h.dismissed}]` : ''} ${JSON.stringify(h.text)}`;
  const v = r.version.replace(/\.mp4$/, '');
  if (r.status === 'holes') {
    const open = r.holes.filter((h) => !h.dismissed);
    const bar = '!'.repeat(72);
    console.error(`\n${bar}\nBLUR HOLES in ${r.version}: old caption text readable at ${open.length} range(s). NOT READY for the owner.\n${open.map((h) => '  ' + fmt(h)).join('\n')}\nFix burned_in_track.json and re-render, or after LOOKING at the frame dismiss false hits:\n  node tools/remotion/scripts/render.mjs ${jobId} --check-only ${v} --dismiss "START-END:reason"\n${bar}\n`);
    logJob(jobId, `${v} NOT READY for owner: blur holes ${open.map((h) => `${h.start.toFixed(2)}-${h.end.toFixed(2)}`).join(', ')}`);
  } else if (r.status === 'error') {
    console.error(`blur-check: ERROR for ${r.version}: ${r.note}. The blur check did not run, so ${v} is NOT verified.`);
    logJob(jobId, `${v} blur check ERROR (version not verified): ${r.note}`);
  } else if (r.status === 'dismissed') {
    logJob(jobId, `${v} blur check: ${r.holes.length} hole(s), all dismissed: ${r.holes.map(fmt).join('; ')}`);
    console.log(`blur-check: ${r.version} OK (dismissed holes): ${r.holes.map(fmt).join('; ')}`);
  } else {
    logJob(jobId, `${v} blur check: pass (no holes)`);
    console.log(`blur-check: ${r.version} pass (no holes)`);
  }
}

export function recordSkipped(jobId, file) {
  const result = { version: file, status: 'skipped', holes: [], checkedAt: new Date().toISOString(), note: '--skip-blur-check (debugging only)' };
  const qaDir = path.join(ROOT, 'progress', jobId, 'render', 'qa');
  fs.mkdirSync(qaDir, { recursive: true });
  fs.writeFileSync(path.join(qaDir, `blur_check_${file.replace(/\.mp4$/, '')}.json`), JSON.stringify(result, null, 2));
  recordOnVersion(jobId, file, result);
  logJob(jobId, `${file.replace(/\.mp4$/, '')} blur check SKIPPED (--skip-blur-check), version not verified`);
  console.warn(`blur-check: WARNING: skipped for ${file}; it is NOT verified.`);
  return result;
}

/** CLI-style entry shared by render.mjs --check-only. argv excludes node and script. */
export function checkOnlyCli(argv) {
  const jobId = argv[0];
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const all = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));
  let ver = opt('--check-only') ?? argv[1];
  if (!jobId || jobId.startsWith('-') || !ver || ver.startsWith('-')) {
    console.error('usage: blur-check.mjs <JOB_ID> <vN> [--dismiss "START-END:reason"]... [--rerender] [--video f.mp4] [--scale 1]');
    process.exit(1);
  }
  const file = ver.endsWith('.mp4') ? ver : `${ver}.mp4`;
  if (!/^v\d+\.mp4$/.test(file)) { console.error('blur-check: version must look like v2'); process.exit(1); }
  if (!fs.existsSync(path.join(ROOT, 'output', jobId, file))) { console.error(`blur-check: output/${jobId}/${file} not found`); process.exit(1); }
  let dismiss;
  try { dismiss = all('--dismiss').map(parseDismiss); } catch (e) { console.error(e.message); process.exit(1); }
  for (const d of dismiss) logJob(jobId, `${file.replace(/\.mp4$/, '')} blur hole ${d.start}-${d.end} dismissed after visual check: ${d.reason}`);
  const r = runBlurCheck(jobId, file, { dismiss, rerender: argv.includes('--rerender'), video: opt('--video'), scale: Number(opt('--scale') ?? DEFAULT_SCALE) });
  process.exit(r.status === 'holes' ? 2 : r.status === 'error' ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) checkOnlyCli(process.argv.slice(2));
