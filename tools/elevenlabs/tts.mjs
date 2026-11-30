#!/usr/bin/env node
// ElevenLabs REST fallback for DubbAI TTS (preferred path is the ElevenLabs MCP).
// Usage: node tools/elevenlabs/tts.mjs <JOB_ID> [--only s0001,s0007] [--force] [--dry-run]
// Reads:  progress/<JOB_ID>/translation/translation.<lang>.json, voices/voice_assignments.json,
//         assets/voice-cast/cast.json, assets/settings.json, .env (ELEVENLABS_API_KEY)
// Writes: progress/<JOB_ID>/voices/tts/<segment id>.mp3 and voices/tts/manifest.json

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const JOB = args[0];
if (!JOB || JOB === '--help') {
  console.log('usage: node tools/elevenlabs/tts.mjs <JOB_ID> [--only s0001,s0002] [--force] [--dry-run]');
  process.exit(JOB ? 0 : 1);
}
const flag = (n) => args.includes(n);
const only = (() => { const i = args.indexOf('--only'); return i >= 0 ? new Set(args[i + 1].split(',')) : null; })();

const dubbai = (...a) => execFileSync('node', [path.join(ROOT, 'tools/bin/dubbai.mjs'), ...a], { stdio: ['ignore', 'pipe', 'inherit'] });
const log = (m) => dubbai('log', JOB, 'voice-director', m);
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const die = (m) => { console.error(`tts: ${m}`); try { log(`TTS error: ${m}`); } catch {} process.exit(1); };

function loadEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
loadEnv();

const jobDir = path.join(ROOT, 'progress', JOB);
const job = readJson(path.join(jobDir, 'job.json'));
const lang = job.kickoff.targetLanguage || die('kickoff.targetLanguage missing');
const trPath = path.join(jobDir, 'translation', `translation.${lang}.json`);
const asPath = path.join(jobDir, 'voices', 'voice_assignments.json');
if (!fs.existsSync(trPath)) die(`missing ${path.relative(ROOT, trPath)}`);
if (!fs.existsSync(asPath)) die(`missing ${path.relative(ROOT, asPath)} (casting first)`);
const tr = readJson(trPath);
const assignments = readJson(asPath).assignments;
const cast = readJson(path.join(ROOT, 'assets/voice-cast/cast.json')).voices;
const settings = readJson(path.join(ROOT, 'assets/settings.json'));
const model = settings.elevenlabsModel || 'eleven_v3';

const voiceFor = new Map();
for (const a of assignments) {
  const v = cast.find((c) => c.voiceId === a.voiceId);
  if (!v) die(`speaker ${a.speaker}: voice ${a.voiceId} is not in assets/voice-cast/cast.json (only cast voices allowed)`);
  voiceFor.set(a.speaker, v);
}

const key = process.env.ELEVENLABS_API_KEY;
if (!key && !flag('--dry-run')) die('ELEVENLABS_API_KEY not set (put it in .env) or use the ElevenLabs MCP');

const outDir = path.join(jobDir, 'voices', 'tts');
fs.mkdirSync(outDir, { recursive: true });
const manifestPath = path.join(outDir, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? readJson(manifestPath) : { model, clips: {} };

async function synth(seg, voice, prev, next) {
  const s = voice.settings || {};
  const body = {
    text: seg.tts || seg.target,
    model_id: model,
    language_code: lang,
    voice_settings: {
      stability: s.stability ?? 0.5,
      similarity_boost: s.similarityBoost ?? 0.8,
      style: s.style ?? 0.3,
      use_speaker_boost: true,
      speed: s.speed ?? 1.0,
    },
    seed: 42,
  };
  if (prev) body.previous_text = prev;
  if (next) body.next_text = next;
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${voice.voiceId}?output_format=mp3_44100_128`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, { method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' }, body: JSON.stringify(body) });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    const txt = await res.text();
    if (res.status === 400 && /language_code|previous_text|next_text/i.test(txt) && (body.language_code || body.previous_text)) {
      delete body.language_code; delete body.previous_text; delete body.next_text; continue;
    }
    if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 1500 * attempt)); continue; }
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 300)}`);
  }
  throw new Error('failed after 3 attempts');
}

const segs = tr.segments;
let made = 0, skipped = 0;
log(`TTS start: ${segs.length} segments, model ${model}${only ? `, only ${[...only].join(',')}` : ''}`);
for (let i = 0; i < segs.length; i++) {
  const seg = segs[i];
  if (only && !only.has(seg.id)) continue;
  const out = path.join(outDir, `${seg.id}.mp3`);
  if (fs.existsSync(out) && !flag('--force')) { skipped++; continue; }
  const voice = voiceFor.get(seg.speaker) || die(`segment ${seg.id}: speaker ${seg.speaker} has no assignment`);
  const sameSpk = (j) => segs[j] && segs[j].speaker === seg.speaker ? segs[j].target : null;
  if (flag('--dry-run')) { console.log(`${seg.id} ${seg.speaker} -> ${voice.name}: ${seg.tts || seg.target}`); continue; }
  const buf = await synth(seg, voice, sameSpk(i - 1), sameSpk(i + 1));
  fs.writeFileSync(out, buf);
  manifest.clips[seg.id] = { voiceId: voice.voiceId, voiceName: voice.name, text: seg.tts || seg.target, createdAt: new Date().toISOString() };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  made++;
  console.log(`ok ${seg.id} (${voice.name})`);
}
if (!flag('--dry-run')) log(`TTS done: ${made} generated, ${skipped} already existed`);
