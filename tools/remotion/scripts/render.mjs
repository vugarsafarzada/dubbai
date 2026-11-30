#!/usr/bin/env node
// Renders output/<JOB_ID>/vN.mp4 with the DubbedVideo composition and registers it as a version.
// Usage: node tools/remotion/scripts/render.mjs <JOB_ID> [--notes "..."] [--rebuild] [--crf 18] [--concurrency N]
//        [--skip-blur-check]  (debugging only)
//        --check-only vN [--dismiss "8.0-8.25:shirt print"]...  re-run the blur check on an existing version, no render
//        --safe-area-only vN   re-run the subtitle safe area check on an existing version, no render
// After the render, subtitle/both jobs with a blur run the whole-video blur check automatically (see blur-check.mjs),
// and every subtitle/both job runs the subtitle safe area check (tools/pipeline/check_subtitle_safe_area.py).
// Exit codes: 0 ok, 1 error, 2 blur holes found, 3 subtitles outside the safe area or cut
// (on 2 or 3 the vN.mp4 stays, but it is NOT ready for the owner).

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkOnlyCli, needsBlurCheck, recordSkipped, runBlurCheck } from './blur-check.mjs';
import { readJob, writeJob } from '../../bin/dubbai.mjs';

const REMOTION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(REMOTION_DIR, '..', '..');
const DUBBAI = path.join(ROOT, 'tools', 'bin', 'dubbai.mjs');
const AGENT = 'remotion-engineer';

function fail(msg, code = 1) {
  console.error(`render: ERROR: ${msg}`);
  process.exit(code);
}
function dubbai(args, { capture = false, quiet = false } = {}) {
  const r = spawnSync('node', [DUBBAI, ...args], { cwd: ROOT, encoding: 'utf8', stdio: capture ? 'pipe' : quiet ? 'ignore' : 'inherit' });
  if (r.status !== 0) {
    if (capture) fail(`dubbai ${args[0]} failed: ${r.stderr || r.stdout}`);
    console.error(`render: warning: dubbai ${args[0]} exited ${r.status}`);
  }
  return capture ? r.stdout.trim() : '';
}
const logJob = (id, msg) => dubbai(['log', id, AGENT, msg], { quiet: true });

// ---------- args ----------
const argv = process.argv.slice(2);
const jobId = argv[0];
if (!jobId || jobId.startsWith('-')) fail('usage: render.mjs <JOB_ID> [--notes "..."] [--rebuild] [--crf 18] [--concurrency N]');
const opt = (name, def = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def;
};
if (argv.includes('--check-only')) checkOnlyCli(argv); // exits

/** Subtitle safe area check (owner rule 2026-12-01). Records versions[].safeAreaCheck. Returns 'pass' | 'fail' | 'error'. */
function runSafeAreaCheck(file) {
  const video = path.join(ROOT, 'output', jobId, file);
  const py = spawnSync(path.join(ROOT, 'tools', 'bin', 'py'),
    [path.join(ROOT, 'tools', 'pipeline', 'check_subtitle_safe_area.py'), jobId, '--video', video], { cwd: ROOT, encoding: 'utf8' });
  process.stdout.write(py.stdout || '');
  const v = file.replace(/\.mp4$/, '');
  let status = 'error';
  let violations = 0;
  if (py.status === 0 || py.status === 3) {
    const res = JSON.parse(fs.readFileSync(path.join(ROOT, 'progress', jobId, 'render', 'qa', `safe_area_${v}.json`), 'utf8'));
    status = res.status;
    violations = res.violations.length;
  } else {
    console.error(`render: safe area check ERROR (exit ${py.status}): ${(py.stderr || '').slice(-500)}`);
  }
  try {
    const j = readJob(jobId);
    const ver = j.versions.find((x) => x.file === file);
    if (ver) {
      ver.safeAreaCheck = { status, violations, checkedAt: new Date().toISOString() };
      writeJob(j);
    }
  } catch (e) {
    console.error('render: could not record safeAreaCheck:', e.message);
  }
  if (status === 'fail') {
    const bar = '!'.repeat(72);
    console.error(`\n${bar}\nSUBTITLES OUTSIDE THE SAFE AREA in ${file} (${violations} cue(s)). NOT READY for the owner.\nSee progress/${jobId}/render/qa/safe_area_${v}.json, fix and re-render.\n${bar}\n`);
    logJob(jobId, `${v} NOT READY for owner: ${violations} subtitle cue(s) outside the safe area or cut`);
  } else if (status === 'error') {
    logJob(jobId, `${v} safe area check ERROR, version not verified`);
  } else {
    logJob(jobId, `${v} subtitle safe area check: pass`);
  }
  return status;
}
const safeOnly = opt('--safe-area-only');
if (safeOnly) {
  const f = safeOnly.endsWith('.mp4') ? safeOnly : `${safeOnly}.mp4`;
  if (!fs.existsSync(path.join(ROOT, 'output', jobId, f))) fail(`output/${jobId}/${f} not found`);
  const st = runSafeAreaCheck(f);
  process.exit(st === 'fail' ? 3 : st === 'error' ? 1 : 0);
}
const rebuild = argv.includes('--rebuild');
const skipBlurCheck = argv.includes('--skip-blur-check');
const crf = Number(opt('--crf', '18'));
if (!Number.isInteger(crf) || crf < 1 || crf > 51) fail('--crf must be an integer 1..51');
const concurrency = opt('--concurrency');

const jobDir = path.join(ROOT, 'progress', jobId);
if (!fs.existsSync(path.join(jobDir, 'job.json'))) fail(`job not found: progress/${jobId}/job.json`);
if (!fs.existsSync(path.join(REMOTION_DIR, 'node_modules', '.bin', 'remotion'))) {
  fail(`Remotion is not installed. Run: (cd "${REMOTION_DIR}" && npm ci)`);
}
const propsFile = path.join(jobDir, 'render', 'props.json');
const publicDir = path.join(jobDir, 'render', 'public');

// ---------- props ----------
if (rebuild || !fs.existsSync(propsFile)) {
  const r = spawnSync('node', [path.join(REMOTION_DIR, 'scripts', 'build-props.mjs'), jobId], { stdio: 'inherit' });
  if (r.status !== 0) {
    process.exit(r.status ?? 1);
  }
} else {
  // Hint when inputs changed after props.json was written (props may be hand-tuned, so do not rebuild silently).
  const t = fs.statSync(propsFile).mtimeMs;
  const inputs = ['translation', 'subtitles', 'voices', 'audio'].map((d) => path.join(jobDir, d));
  const newer = [];
  const walk = (p) => {
    if (!fs.existsSync(p)) return;
    const st = fs.statSync(p);
    if (st.isDirectory()) fs.readdirSync(p).forEach((f) => walk(path.join(p, f)));
    else if (st.mtimeMs > t) newer.push(path.relative(jobDir, p));
  };
  inputs.forEach(walk);
  if (newer.length) console.warn(`render: warning: props.json is older than ${newer.slice(0, 5).join(', ')}${newer.length > 5 ? ' ...' : ''}. Use --rebuild to refresh.`);
}
const props = JSON.parse(fs.readFileSync(propsFile, 'utf8'));

// ---------- render ----------
const outRel = dubbai(['next-version', jobId], { capture: true });
const outAbs = path.resolve(ROOT, outRel);
const file = path.basename(outAbs);
fs.mkdirSync(path.dirname(outAbs), { recursive: true });

dubbai(['stage', jobId, 'render', 'running', `rendering ${file}`], { quiet: true });
logJob(jobId, `Render started: ${outRel} (mode=${props.mode}, style=${props.style?.id ?? '?'}, crf=${crf})`);

const args = [
  'remotion', 'render', 'src/index.ts', 'DubbedVideo', outAbs,
  `--props=${propsFile}`,
  `--public-dir=${publicDir}`,
  '--codec=h264',
  `--crf=${crf}`,
  '--pixel-format=yuv420p',
  '--audio-codec=aac',
  '--audio-bitrate=192k',
];
if (concurrency) args.push(`--concurrency=${concurrency}`);
const started = Date.now();
console.log(`render: npx ${args.join(' ')}`);
const r = spawnSync('npx', args, { cwd: REMOTION_DIR, stdio: 'inherit' });
const secs = ((Date.now() - started) / 1000).toFixed(1);

if (r.status !== 0 || !fs.existsSync(outAbs)) {
  if (fs.existsSync(outAbs)) fs.rmSync(outAbs); // never leave a broken vN.mp4 behind
  logJob(jobId, `Render FAILED after ${secs}s (exit ${r.status}). See terminal output.`);
  dubbai(['stage', jobId, 'render', 'failed', `remotion render exited ${r.status}`], { quiet: true });
  fail(`remotion render failed (exit ${r.status})`);
}

const defaultNotes = `mode=${props.mode}, style=${props.style?.id ?? '?'}, cues=${props.subtitles?.length ?? 0}, dubClips=${props.audio?.clips?.length ?? 0}${(props.blurRegion ?? props.coverRegion) ? ', burned-in blur' : ''}`;
const notes = opt('--notes') ?? defaultNotes;
dubbai(['version', jobId, file, notes], { quiet: true });
logJob(jobId, `Render done in ${secs}s: ${outRel}`);
dubbai(['stage', jobId, 'render', 'done', `${file} rendered`], { quiet: true });
console.log(outRel);

// ---------- blur coverage check (automatic, owner rule) ----------
if (needsBlurCheck(props)) {
  if (skipBlurCheck) {
    recordSkipped(jobId, file);
  } else {
    const res = runBlurCheck(jobId, file);
    if (res.status === 'holes') process.exit(2);
    if (res.status === 'error') process.exit(1);
  }
}

// ---------- subtitle safe area check (automatic, owner rule 2026-12-01) ----------
if (props.mode === 'subtitle' || props.mode === 'both') {
  const st = runSafeAreaCheck(file);
  if (st === 'fail') process.exit(3);
  if (st === 'error') process.exit(1);
}
