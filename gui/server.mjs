#!/usr/bin/env node
// DubbAI local web GUI server. Zero npm dependencies (Node 24).
// Start: node gui/server.mjs   ->   http://127.0.0.1:<assets/settings.json guiPort>
// Contract: docs/CONVENTIONS.md. Jobs are created and changed ONLY through tools/bin/dubbai.mjs.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const GUI = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.realpathSync(path.resolve(GUI, '..'));
const P = {
  public: path.join(GUI, 'public'),
  data: path.join(GUI, 'data'),
  input: path.join(ROOT, 'input'),
  progress: path.join(ROOT, 'progress'),
  output: path.join(ROOT, 'output'),
  assets: path.join(ROOT, 'assets'),
  settings: path.join(ROOT, 'assets', 'settings.json'),
  styles: path.join(ROOT, 'assets', 'subtitle-styles'),
  fonts: path.join(ROOT, 'assets', 'fonts'),
  jargons: path.join(ROOT, 'assets', 'jargons'),
  cast: path.join(ROOT, 'assets', 'voice-cast', 'cast.json'),
  remotion: path.join(ROOT, 'tools', 'remotion'),
  cli: path.join(ROOT, 'tools', 'bin', 'dubbai.mjs'),
};
fs.mkdirSync(P.data, { recursive: true });

function readSettings() {
  try { return JSON.parse(fs.readFileSync(P.settings, 'utf8')); } catch { return {}; }
}
const PORT = Number(process.env.DUBBAI_GUI_PORT || readSettings().guiPort || 4747);
const HOST = '127.0.0.1';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const VIDEO_EXT = /\.(mp4|mov|mkv|webm|m4v|avi|mpg|mpeg|wmv|flv|ts|mts|m2ts|3gp)$/i;
const FONT_EXT = /\.(ttf|otf|woff2?)$/i;

// Curated Google Fonts with Latin Extended coverage used for Azerbaijani (ə ğ ı İ ö ş ü ç).
const GOOGLE_FONTS = [
  'Inter', 'Roboto', 'Roboto Condensed', 'Roboto Slab', 'Open Sans', 'Noto Sans', 'Noto Serif',
  'Montserrat', 'Poppins', 'Nunito', 'Rubik', 'Work Sans', 'Fira Sans', 'PT Sans', 'PT Serif',
  'IBM Plex Sans', 'Manrope', 'Raleway', 'Source Sans 3', 'Mulish', 'DM Sans', 'Ubuntu', 'Exo 2',
  'Merriweather', 'Lora', 'Playfair Display', 'Oswald', 'Arimo',
];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jsonl': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

// ---------- helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => new HttpError(400, msg);

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  const data = isBuf ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}
const json = (res, body, status = 200) => send(res, status, body);

async function readBody(req, limit = 5_000_000) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, 'body too large'); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8');
  if (!s) return {};
  try { return JSON.parse(s); } catch { throw bad('invalid JSON body'); }
}

// Resolve a path that must stay inside `base` (default ROOT), following symlinks.
function safeResolve(rel, base = ROOT) {
  if (typeof rel !== 'string' || rel.includes('\0')) throw bad('bad path');
  const abs = path.resolve(base, rel);
  if (abs !== base && !abs.startsWith(base + path.sep)) throw new HttpError(403, 'path outside allowed folder');
  let real = abs;
  try { real = fs.realpathSync(abs); } catch { /* may not exist yet */ }
  if (real !== ROOT && !real.startsWith(ROOT + path.sep)) throw new HttpError(403, 'path outside project');
  return abs;
}

function readJSON(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function readJSONL(file, max = 1000) {
  let txt = '';
  try { txt = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of txt.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch { /* skip */ } }
  return out.slice(-max);
}
function writeJSONFile(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}
function noDash(v) {
  if (typeof v === 'string') return v.replace(/\u2014/g, '-');
  if (Array.isArray(v)) return v.map(noDash);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noDash(x)]));
  return v;
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [P.cli, ...args], { cwd: ROOT, maxBuffer: 10_000_000 }, (err, stdout, stderr) => {
      if (err) return reject(new HttpError(500, (stderr || err.message).trim()));
      resolve(stdout.trim());
    });
  });
}

function jobDir(id) {
  if (!ID_RE.test(id || '')) throw bad('bad job id');
  return path.join(P.progress, id);
}
function readJob(id) {
  const j = readJSON(path.join(jobDir(id), 'job.json'));
  if (!j) throw new HttpError(404, `job not found: ${id}`);
  return j;
}

function uniquePath(dir, name) {
  const ext = path.extname(name); const base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name); let n = 2;
  while (fs.existsSync(p) || fs.existsSync(p + '.part')) p = path.join(dir, `${base}-${n++}${ext}`);
  return p;
}
function cleanFileName(raw) {
  let n = String(raw || '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:]/g, '_').replace(/\u2014/g, '-').trim();
  n = path.basename(n).replace(/^\.+/, '');
  if (!n) throw bad('empty file name');
  return n.slice(0, 200);
}

// ---------- jobs ----------
function jobSummary(j) {
  return {
    id: j.id, inputName: j.inputName, status: j.status, percent: j.progress?.percent ?? 0,
    currentStage: j.progress?.currentStage ?? null, eta: j.progress?.eta ?? null,
    createdAt: j.createdAt, updatedAt: j.updatedAt, final: j.final ?? null,
    kickoffDone: j.stages?.find((s) => s.key === 'kickoff')?.status === 'done',
  };
}
function listJobs() {
  if (!fs.existsSync(P.progress)) return [];
  const out = [];
  for (const id of fs.readdirSync(P.progress)) {
    const j = readJSON(path.join(P.progress, id, 'job.json'));
    if (j && j.id) out.push(jobSummary(j));
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
function tailLog(id, lines = 400) {
  let txt = '';
  try { txt = fs.readFileSync(path.join(jobDir(id), 'PROGRESS_LOG.md'), 'utf8'); } catch { return []; }
  return txt.split('\n').filter((l) => l.trim()).slice(-lines);
}
function listOutputs(id, job) {
  const dir = path.join(P.output, id);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /\.mp4$/i.test(f)); } catch { return []; }
  const vnum = (f) => { const m = /^v(\d+)\.mp4$/i.exec(f); return m ? Number(m[1]) : 1e9; };
  return files.sort((a, b) => (b === 'final.mp4') - (a === 'final.mp4') || vnum(a) - vnum(b) || a.localeCompare(b)).map((f) => {
    const st = fs.statSync(path.join(dir, f));
    const v = (job.versions || []).find((x) => x.file === f);
    return { file: f, size: st.size, mtime: st.mtime.toISOString(), notes: v?.notes ?? '', blurCheck: v?.blurCheck ?? null, registered: !!v,
      isFinal: f === 'final.mp4', approved: job.final === f, url: `/media/output/${encodeURIComponent(id)}/${encodeURIComponent(f)}` };
  });
}
function jobState(id) {
  const job = readJob(id);
  const dir = jobDir(id);
  const burned = readJSON(path.join(dir, 'subtitles', 'burned_in_region.json'));
  return {
    job,
    log: tailLog(id),
    messages: readJSONL(path.join(dir, 'agents', 'messages.jsonl'), 300),
    voiceAssignments: readJSON(path.join(dir, 'voices', 'voice_assignments.json')),
    voiceXlsx: fs.existsSync(path.join(dir, 'voices', 'voice_assignments.xlsx')) ? `/media/progress/${encodeURIComponent(id)}/voices/voice_assignments.xlsx` : null,
    burnedIn: burned,
    outputs: listOutputs(id, job),
    hasProps: fs.existsSync(path.join(dir, 'render', 'props.json')),
    chatRunning: chats.has(chatKey(id)),
    remotion: remotionStatus(),
    lastTargetLanguage: readSettings().lastTargetLanguage ?? null,
    lastKickoff: readSettings().lastKickoff ?? null,
    // the untouched original (crop/trim editor in the kickoff form); null when the input is a folder
    sourceMedia: job.inputPath && fs.existsSync(path.join(ROOT, job.inputPath)) && fs.statSync(path.join(ROOT, job.inputPath)).isFile()
      ? `/media/${job.inputPath.split('/').map(encodeURIComponent).join('/')}` : null,
    cropRunning: crops.has(id),
  };
}

// ---------- assets ----------
function listStyles() {
  if (!fs.existsSync(P.styles)) return [];
  return fs.readdirSync(P.styles).filter((f) => f.endsWith('.json')).sort()
    .map((f) => readJSON(path.join(P.styles, f))).filter(Boolean);
}
function listLocalFonts() {
  try { return fs.readdirSync(P.fonts).filter((f) => FONT_EXT.test(f)).sort(); } catch { return []; }
}
function listJargons() {
  const out = {};
  if (!fs.existsSync(P.jargons)) return out;
  for (const lang of fs.readdirSync(P.jargons).sort()) {
    const d = path.join(P.jargons, lang);
    if (!fs.statSync(d).isDirectory()) continue;
    out[lang] = fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort().map((f) => {
      const g = readJSON(path.join(d, f), {});
      return { group: f.replace(/\.json$/, ''), value: `${lang}/${f.replace(/\.json$/, '')}`, description: g.description || '',
        language: g.language || lang, entries: Array.isArray(g.entries) ? g.entries : [] };
    });
  }
  return out;
}
function listInputs() {
  try {
    return fs.readdirSync(P.input).filter((f) => !f.startsWith('.') && !f.endsWith('.part')).map((f) => {
      const st = fs.statSync(path.join(P.input, f));
      return { name: f, path: `input/${f}`, size: st.size, mtime: st.mtime.toISOString(), isDir: st.isDirectory(), isVideo: VIDEO_EXT.test(f) };
    }).sort((a, b) => b.mtime.localeCompare(a.mtime));
  } catch { return []; }
}

// ---------- SSE (on POST responses read with fetch) ----------
function sseStart(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  return (event, data) => { if (!res.writableEnded && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
}

// ---------- crop / trim (kickoff.crop, kickoff.trim) ----------
// `dubbai.mjs crop` re-encodes the source; it can take minutes, so it runs in the background. The crop stage shows
// its state (running/done/failed); the chef waits for it before any other stage. Output: progress/<id>/tmp/crop.log
const crops = new Map(); // job id -> child process
function maybeStartCrop(id) {
  if (crops.has(id)) return;
  const st = readJob(id).stages.find((s) => s.key === 'crop');
  if (st?.status !== 'pending') return;
  const logFile = path.join(jobDir(id), 'tmp', 'crop.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'w');
  const proc = spawn(process.execPath, [P.cli, 'crop', id], { cwd: ROOT, stdio: ['ignore', out, out] });
  crops.set(id, proc);
  const done = () => { crops.delete(id); try { fs.closeSync(out); } catch { /* closed */ } try { maybeStartCrop(id); } catch { /* job gone */ } };
  proc.on('close', done);
  proc.on('error', done);
}

// ---------- link preview (yt-dlp metadata only, nothing is downloaded) ----------
const previews = new Map(); // url -> { at, data }
function linkPreview(url) {
  const hit = previews.get(url);
  if (hit && Date.now() - hit.at < 10 * 60_000) return Promise.resolve(hit.data);
  return new Promise((resolve, reject) => {
    execFile('yt-dlp', ['-J', '--no-playlist', '--skip-download', '--no-warnings', url], { cwd: ROOT, timeout: 45_000, maxBuffer: 50_000_000 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (String(stderr || '').split('\n').find((l) => /error/i.test(l)) || err.message).replace(/^ERROR:\s*/, '').trim();
        return reject(new HttpError(422, msg.slice(0, 300) || 'no preview for this link'));
      }
      let d; try { d = JSON.parse(stdout); } catch { return reject(new HttpError(422, 'no preview for this link')); }
      if (d._type === 'playlist') d = (d.entries || []).find(Boolean) || d;
      const ytId = /youtube/i.test(d.extractor || '') && /^[\w-]{11}$/.test(d.id || '') ? d.id : null;
      const data = {
        title: d.title || null, uploader: d.uploader || d.channel || null, duration: Number(d.duration) || null,
        thumbnail: d.thumbnail || (d.thumbnails || []).slice(-1)[0]?.url || null,
        width: d.width || null, height: d.height || null, site: d.extractor_key || d.extractor || null,
        url: d.webpage_url || url, embed: ytId ? `https://www.youtube-nocookie.com/embed/${ytId}` : null,
        stream: !ytId && d.url && /^https:/.test(d.url) && /mp4|webm/i.test(d.ext || '') ? d.url : null,
      };
      previews.set(url, { at: Date.now(), data });
      resolve(data);
    });
  });
}

// ---------- yt-dlp download ----------
// Downloads into a hidden temp folder inside input/ first (so an existing file with the same title is never
// reused or overwritten), then moves the result to input/<title>.mp4 with a -2, -3... suffix when needed.
async function handleDownload(req, res) {
  const { url } = await readBody(req);
  if (!url || !/^https?:\/\/\S+$/i.test(url)) throw bad('enter a valid http(s) URL');
  const emit = sseStart(res);
  const tmpRel = `input/.download-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpAbs = path.join(ROOT, tmpRel);
  fs.mkdirSync(tmpAbs, { recursive: true });
  const args = ['-o', `${tmpRel}/%(title).80s.%(ext)s`, '-f', 'bv*+ba/b', '--merge-output-format', 'mp4',
    '--no-playlist', '--progress', '--newline', '--print', 'after_move:filepath', url];
  emit('log', { line: `yt-dlp ${url}` });
  const proc = spawn('yt-dlp', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let filepath = null; let stderrTail = [];
  const onLines = (buf, isOut) => {
    for (const line of buf.toString('utf8').split(/\r?\n|\r/)) {
      const l = line.trim(); if (!l) continue;
      if (isOut && fs.existsSync(path.resolve(ROOT, l))) filepath = l;
      if (!isOut) { stderrTail.push(l); stderrTail = stderrTail.slice(-20); }
      emit('log', { line: l });
    }
  };
  proc.stdout.on('data', (b) => onLines(b, true));
  proc.stderr.on('data', (b) => onLines(b, false));
  proc.on('error', (e) => { fs.rmSync(tmpAbs, { recursive: true, force: true }); emit('error', { message: `cannot run yt-dlp: ${e.message}` }); res.end(); });
  proc.on('close', (code) => {
    try {
      const src = filepath ? path.resolve(ROOT, filepath) : null;
      if (code === 0 && src && src.startsWith(tmpAbs + path.sep)) {
        const dest = uniquePath(P.input, cleanFileName(path.basename(src)));
        fs.renameSync(src, dest);
        emit('done', { path: path.relative(ROOT, dest), name: path.basename(dest) });
      } else {
        emit('error', { message: `yt-dlp failed (exit ${code}). ${stderrTail.filter((l) => /error/i.test(l)).slice(-3).join(' ')}`.trim() });
      }
    } catch (e) {
      emit('error', { message: `download finished but the file could not be moved: ${e.message}` });
    } finally {
      fs.rmSync(tmpAbs, { recursive: true, force: true });
      res.end();
    }
  });
}

// ---------- upload ----------
async function handleUpload(req, res) {
  const raw = req.headers['x-filename'];
  if (!raw) throw bad('missing X-Filename header');
  let name; try { name = cleanFileName(decodeURIComponent(String(raw))); } catch (e) { throw e instanceof HttpError ? e : bad('bad file name'); }
  if (!VIDEO_EXT.test(name)) throw bad('only video files are accepted');
  fs.mkdirSync(P.input, { recursive: true });
  const dest = uniquePath(P.input, name);
  const part = dest + '.part';
  try {
    await pipeline(req, fs.createWriteStream(part));
    fs.renameSync(part, dest);
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw new HttpError(500, `upload failed: ${e.message}`);
  }
  json(res, { path: path.relative(ROOT, dest), name: path.basename(dest), size: fs.statSync(dest).size });
}

// ---------- chef chat (Claude Code CLI) ----------
const chats = new Map(); // key -> { proc, text, tools[], startedAt }
const chatKey = (jobId) => jobId || '__global__';
function chatPaths(jobId) {
  if (jobId) { const d = path.join(jobDir(jobId), 'chat'); return { dir: d, session: path.join(d, 'session.json'), log: path.join(d, 'chat.jsonl') }; }
  return { dir: P.data, session: path.join(P.data, 'session.json'), log: path.join(P.data, 'chat.jsonl') };
}
function appendChat(file, role, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), role, text: noDash(text) }) + '\n');
}
function summarizeTool(name, input = {}) {
  const pick = input.description || input.command || input.file_path || input.path || input.pattern || input.url || input.query
    || input.prompt || input.skill || input.subagent_type || '';
  const s = String(pick).replace(/\s+/g, ' ').trim();
  return s.length > 140 ? s.slice(0, 137) + '...' : s;
}

async function handleChat(req, res) {
  const body = await readBody(req);
  const jobId = body.jobId || null;
  const message = String(body.message || '').trim();
  if (!message) throw bad('empty message');
  if (!jobId) throw bad('chat lives in the job screen: jobId is required');
  readJob(jobId);
  const key = chatKey(jobId);
  if (chats.has(key)) throw new HttpError(409, 'the chef is still answering the previous message');
  const cp = chatPaths(jobId);
  const session = readJSON(cp.session);
  let prompt = message;
  if (!session?.sessionId) {
    prompt = jobId
      ? `You are the DubbAI chef. Read CLAUDE.md. Active job: ${jobId}.\n\n${message}`
      : `You are the DubbAI chef. Read CLAUDE.md. No job is selected (global chat from the GUI).\n\n${message}`;
  }
  appendChat(cp.log, 'user', message);
  const mode = readSettings().chefPermissionMode || 'bypassPermissions';
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', mode];
  if (session?.sessionId) args.push('--resume', session.sessionId);

  const emit = sseStart(res);
  const state = { proc: null, text: '', tools: [], startedAt: new Date().toISOString() };
  chats.set(key, state);
  let proc;
  try {
    proc = spawn('claude', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
  } catch (e) {
    chats.delete(key);
    emit('error', { message: `cannot start claude: ${e.message}` }); return res.end();
  }
  state.proc = proc;
  emit('start', { resumed: !!session?.sessionId });

  let sessionId = session?.sessionId || null;
  const deltaMsgIds = new Set(); let curMsgId = null; let resultText = null; let isError = false; let stderr = '';
  const addText = (t) => { state.text += t; emit('text', { delta: t }); };
  const handleEvent = (ev) => {
    if (ev.session_id) sessionId = ev.session_id;
    if (ev.type === 'stream_event' && !ev.parent_tool_use_id) {
      const e = ev.event || {};
      if (e.type === 'message_start') curMsgId = e.message?.id || null;
      if (e.type === 'content_block_start' && e.content_block?.type === 'text' && state.text && !state.text.endsWith('\n\n')) addText('\n\n');
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { if (curMsgId) deltaMsgIds.add(curMsgId); addText(e.delta.text); }
    } else if (ev.type === 'assistant') {
      const content = ev.message?.content || [];
      for (const b of content) {
        if (b.type === 'tool_use') {
          const t = { name: b.name, summary: summarizeTool(b.name, b.input), sub: !!ev.parent_tool_use_id };
          state.tools.push(t); emit('tool', t);
        } else if (b.type === 'text' && !ev.parent_tool_use_id && !deltaMsgIds.has(ev.message?.id)) {
          if (state.text && !state.text.endsWith('\n\n')) addText('\n\n');
          addText(b.text);
        }
      }
    } else if (ev.type === 'result') {
      resultText = ev.result ?? null; isError = !!ev.is_error;
    }
  };
  let buf = '';
  proc.stdout.on('data', (b) => {
    buf += b.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { handleEvent(JSON.parse(line)); } catch { /* ignore non JSON */ }
    }
  });
  proc.stderr.on('data', (b) => { stderr = (stderr + b.toString('utf8')).slice(-4000); });
  proc.on('error', (e) => { stderr += `\n${e.message}`; });
  proc.on('close', (code) => {
    chats.delete(key);
    if (sessionId) writeJSONFile(cp.session, { sessionId, updatedAt: new Date().toISOString(), jobId });
    let text = state.text.trim() || (resultText ?? '').trim();
    if (state.killed) text = (text ? text + '\n\n' : '') + (readJSON(path.join(jobDir(jobId), 'job.json'))?.status === 'done' ? '(stopped: job approved)' : '(stopped by user)');
    if (text) appendChat(cp.log, 'assistant', text);
    if ((code !== 0 && !state.killed) || (isError && !text)) {
      const msg = `claude exited with code ${code}. ${stderr.trim().split('\n').slice(-3).join(' ')}`.trim();
      if (!text) appendChat(cp.log, 'assistant', `(error) ${msg}`);
      emit('error', { message: msg });
    }
    emit('done', { text, sessionId });
    res.end();
  });
}

// ---------- Remotion Studio ----------
let studio = null; // { proc, jobId, port, ready, error, log[] }
function remotionStatus() {
  if (!studio) return { running: false };
  return { running: !!studio.proc && studio.proc.exitCode === null, jobId: studio.jobId, port: studio.port, ready: studio.ready, url: `http://localhost:${studio.port}`, error: studio.error || null };
}
function killStudio() {
  if (!studio?.proc || studio.proc.exitCode !== null) { studio = null; return; }
  try { process.kill(-studio.proc.pid, 'SIGTERM'); } catch { try { studio.proc.kill('SIGTERM'); } catch { /* gone */ } }
  studio = null;
}
function portAnswers(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1500 }, (r) => { r.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}
function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false));
  });
}
async function handleRemotion(req, res) {
  const { jobId } = await readBody(req);
  readJob(jobId);
  if (!fs.existsSync(path.join(P.remotion, 'package.json'))) {
    throw new HttpError(409, 'Remotion project not found: tools/remotion/package.json is missing. Ask the chef to set up tools/remotion first.');
  }
  const props = path.join(jobDir(jobId), 'render', 'props.json');
  if (!fs.existsSync(props)) {
    throw new HttpError(409, 'This job has no render/props.json yet. The render stage creates it; ask the chef to prepare the render first.');
  }
  const port = Number(readSettings().remotionStudioPort || 3123);
  if (studio && studio.jobId === jobId && studio.proc.exitCode === null && studio.ready) {
    return json(res, { ok: true, url: `http://localhost:${port}`, reused: true });
  }
  killStudio();
  // wait for the old process to free the port
  for (let i = 0; i < 20 && await portInUse(port); i++) await new Promise((r) => setTimeout(r, 250));
  if (await portInUse(port)) throw new HttpError(409, `Port ${port} is used by another program. Stop it or change remotionStudioPort in assets/settings.json.`);
  const args = ['remotion', 'studio', '--port', String(port), '--public-dir', path.join(jobDir(jobId), 'render', 'public'), '--props', props, '--no-open'];
  const proc = spawn('npx', args, { cwd: P.remotion, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  studio = { proc, jobId, port, ready: false, error: null, log: [] };
  const cur = studio;
  const keep = (b) => { cur.log.push(...b.toString('utf8').split('\n').filter(Boolean)); cur.log = cur.log.slice(-50); };
  proc.stdout.on('data', keep); proc.stderr.on('data', keep);
  proc.on('error', (e) => { cur.error = e.message; });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null || cur.error) break;
    if (await portAnswers(port)) { cur.ready = true; break; }
    await new Promise((r) => setTimeout(r, 700));
  }
  if (!cur.ready) {
    const tail = cur.log.slice(-6).join(' | ');
    if (studio === cur) killStudio();
    throw new HttpError(500, `Remotion Studio did not start. ${cur.error || ''} ${tail}`.trim());
  }
  json(res, { ok: true, url: `http://localhost:${port}` });
}

// ---------- static & media ----------
async function serveFile(req, res, abs, { download = false, filename = null } = {}) {
  let st;
  try { st = await fsp.stat(abs); } catch { throw new HttpError(404, 'not found'); }
  if (!st.isFile()) throw new HttpError(404, 'not found');
  const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'Last-Modified': st.mtime.toUTCString() };
  if (download) {
    const name = filename || path.basename(abs);
    const ascii = name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '').trim() || 'download';
    headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    let start, end;
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1; }
      else { const n = Number(m[2]); start = Math.max(0, st.size - n); end = st.size - 1; }
    }
    if (start === undefined || start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return pipeline(fs.createReadStream(abs, { start, end }), res).catch(() => {});
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  return pipeline(fs.createReadStream(abs), res).catch(() => {});
}

// Rendered versions download as "<video name>_<version>.mp4" (output/<job>/v2.mp4 -> "My clip_v2.mp4", final -> "My clip_final.mp4")
function outputDownloadName(rel) {
  const parts = rel.split('/');
  if (parts.length !== 3 || parts[0] !== 'output' || !/\.mp4$/i.test(parts[2])) return null;
  let job = null;
  try { job = readJob(parts[1]); } catch { return null; }
  const base = String(job?.inputName || '').replace(/\.[^.]+$/, '').replace(/[\/\\:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base ? `${base}_${parts[2].replace(/\.mp4$/i, '')}.mp4` : null;
}
const MEDIA_ROOTS = new Set(['output', 'progress', 'input', 'assets']);
async function serveMedia(req, res, rel, query) {
  const first = rel.split('/')[0];
  if (!MEDIA_ROOTS.has(first)) throw new HttpError(403, 'not allowed');
  const abs = safeResolve(rel, ROOT);
  const download = query.get('download') === '1';
  return serveFile(req, res, abs, { download, filename: download ? outputDownloadName(rel) : null });
}
async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const abs = safeResolve(rel, P.public);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return serveFile(req, res, path.join(P.public, 'index.html'));
  return serveFile(req, res, abs);
}

// ---------- router ----------
const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp(`^${pattern}$`), fn });

route('GET', '/api/health', (req, res) => json(res, { ok: true, root: ROOT }));
route('GET', '/api/settings', (req, res) => json(res, readSettings()));
route('GET', '/api/inputs', (req, res) => json(res, listInputs()));
route('GET', '/api/jobs', (req, res) => json(res, listJobs()));
route('POST', '/api/jobs', async (req, res) => {
  const { path: p, url } = await readBody(req);
  if (!p) throw bad('missing input path');
  const abs = safeResolve(p, ROOT);
  if (!abs.startsWith(P.input + path.sep)) throw bad('input must be inside input/');
  if (!fs.existsSync(abs)) throw new HttpError(404, `input not found: ${p}`);
  const args = ['new', path.relative(ROOT, abs)];
  if (url) { if (!/^https?:\/\/\S+$/i.test(url)) throw bad('bad url'); args.push('--url', url); }
  const out = await runCli(args);
  const id = out.split('\n').pop().trim();
  json(res, { id });
});
route('GET', '/api/jobs/([^/]+)', (req, res, [id]) => json(res, jobState(decodeURIComponent(id))));
route('POST', '/api/jobs/([^/]+)/kickoff', async (req, res, [rawId]) => {
  const id = decodeURIComponent(rawId);
  readJob(id);
  const b = await readBody(req);
  const langs = /^[a-z]{2,3}$/;
  if (!langs.test(b.targetLanguage || '')) throw bad('choose a target language');
  if (!['subtitle', 'voiceover', 'both'].includes(b.dubbingType)) throw bad('choose a dubbing type');
  const useJargons = !!b.useJargons;
  let jargonGroup = null;
  if (useJargons) {
    const m = /^([a-z]{2,3})\/([a-z0-9-]+)$/.exec(b.jargonGroup || '');
    if (!m || m[1] !== b.targetLanguage || !fs.existsSync(path.join(P.jargons, m[1], `${m[2]}.json`))) throw bad('choose a jargon group of the target language');
    jargonGroup = b.jargonGroup;
  }
  const voice = b.dubbingType !== 'subtitle';
  const subs = b.dubbingType !== 'voiceover';
  const castingMode = voice ? b.castingMode : null;
  if (voice && !['auto', 'manual'].includes(castingMode)) throw bad('choose a casting mode');
  const subtitleStyle = subs ? b.subtitleStyle : null;
  if (subs && (!SLUG_RE.test(subtitleStyle || '') || !fs.existsSync(path.join(P.styles, `${subtitleStyle}.json`)))) throw bad('choose a subtitle style');
  const translateOnScreenText = b.translateOnScreenText === true;
  const keepOriginalVoices = voice ? b.keepOriginalVoices !== false : null;
  const speakingEmotions = voice ? b.speakingEmotions !== false : null;
  // crop / trim: normalized and validated by `dubbai.mjs kickoff` (errors come back as 500 with its message)
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const crop = b.crop && typeof b.crop === 'object' ? { x: num(b.crop.x), y: num(b.crop.y), w: num(b.crop.w), h: num(b.crop.h) } : null;
  const trim = b.trim && typeof b.trim === 'object' ? { start: num(b.trim.start) ?? 0, end: num(b.trim.end) } : null;
  const kickoff = { targetLanguage: b.targetLanguage, dubbingType: b.dubbingType, useJargons, jargonGroup, castingMode, subtitleStyle, translateOnScreenText, keepOriginalVoices, speakingEmotions, crop, trim };
  await runCli(['kickoff', id, JSON.stringify(kickoff)]);
  await runCli(['stage', id, 'kickoff', 'done']);
  maybeStartCrop(id);
  json(res, jobState(id));
});
route('DELETE', '/api/jobs/([^/]+)', async (req, res, [rawId]) => {
  const id = decodeURIComponent(rawId);
  readJob(id);
  const { outputs } = await readBody(req);
  const st = chats.get(chatKey(id));
  if (st?.proc) { st.killed = true; st.proc.kill('SIGTERM'); chats.delete(chatKey(id)); }
  if (studio && studio.jobId === id) killStudio();
  await runCli(['delete', id, ...(outputs ? ['--outputs'] : [])]);
  json(res, { ok: true, deleted: id, outputs: !!outputs });
});
route('POST', '/api/jobs/([^/]+)/finalize', async (req, res, [rawId]) => {
  const id = decodeURIComponent(rawId);
  readJob(id);
  const { file } = await readBody(req);
  if (!/^[A-Za-z0-9._-]+\.mp4$/.test(file || '') || file === 'final.mp4') throw bad('bad version file');
  if (!fs.existsSync(path.join(P.output, id, file))) throw new HttpError(404, 'version not found');
  await runCli(['finalize', id, file]);
  // Approved: everything stops (owner rule 2026-12-01). The chef chat of this job and its subagents are killed too.
  const st = chats.get(chatKey(id));
  if (st?.proc) { st.killed = true; st.proc.kill('SIGTERM'); }
  if (studio && studio.jobId === id) killStudio();
  json(res, jobState(id));
});

route('GET', '/api/chat', (req, res, _m, q) => {
  const jobId = q.get('job') || null;
  if (jobId) readJob(jobId);
  const cp = chatPaths(jobId);
  const st = chats.get(chatKey(jobId));
  json(res, { messages: readJSONL(cp.log, 500), session: readJSON(cp.session), running: !!st, partial: st?.text || '', tools: st?.tools || [] });
});
route('POST', '/api/chat', handleChat);
route('POST', '/api/chat/stop', async (req, res) => {
  const { jobId } = await readBody(req);
  const st = chats.get(chatKey(jobId || null));
  if (st?.proc) { st.killed = true; st.proc.kill('SIGTERM'); }
  json(res, { ok: true, stopped: !!st });
});
route('POST', '/api/chat/reset', async (req, res) => {
  const { jobId } = await readBody(req);
  if (jobId) readJob(jobId);
  if (chats.has(chatKey(jobId || null))) throw new HttpError(409, 'chat is running');
  fs.rmSync(chatPaths(jobId || null).session, { force: true });
  json(res, { ok: true });
});

route('POST', '/api/upload', handleUpload);
route('POST', '/api/download', handleDownload);
route('GET', '/api/link-preview', async (req, res, _m, q) => {
  const url = (q.get('url') || '').trim();
  if (!/^https?:\/\/\S+$/i.test(url)) throw bad('enter a valid http(s) URL');
  json(res, await linkPreview(url));
});

route('GET', '/api/styles', (req, res) => json(res, { styles: listStyles(), defaultStyle: readSettings().defaultSubtitleStyle || null }));
route('PUT', '/api/styles/([^/]+)', async (req, res, [rawId]) => {
  const id = decodeURIComponent(rawId);
  if (!SLUG_RE.test(id)) throw bad('style id must be kebab-case (a-z, 0-9, -)');
  const s = noDash(await readBody(req));
  if (typeof s !== 'object' || Array.isArray(s)) throw bad('bad style');
  s.id = id;
  if (!s.name) throw bad('name is required');
  if (s.fontSource === 'local') {
    if (!s.fontFile || !listLocalFonts().includes(s.fontFile)) throw bad('choose a local font file from assets/fonts/');
    delete s.fontCssUrl;
  } else {
    s.fontSource = 'google'; delete s.fontFile;
    // Google font chosen by pasting the fonts.google.com embed code: only the css2 stylesheet URL is stored
    if (s.fontCssUrl !== undefined && !/^https:\/\/fonts\.googleapis\.com\/css2\?[^"'\s<>]+$/.test(String(s.fontCssUrl))) throw bad('fontCssUrl must be a https://fonts.googleapis.com/css2?... link');
  }
  delete s.canCoverBurnedIn; // obsolete: burned-in subtitles are blurred, every style works
  // keep the documented key order
  const order = ['id', 'name', 'description', 'fontFamily', 'fontSource', 'fontCssUrl', 'fontFile', 'fontWeight', 'fontSizePct', 'lineHeight', 'textTransform',
    'color', 'stroke', 'shadow', 'background', 'position', 'maxLines'];
  const out = {};
  for (const k of order) if (s[k] !== undefined) out[k] = s[k];
  for (const k of Object.keys(s)) if (!(k in out)) out[k] = s[k];
  writeJSONFile(path.join(P.styles, `${id}.json`), out);
  json(res, out);
});
route('DELETE', '/api/styles/([^/]+)', (req, res, [rawId]) => {
  const id = decodeURIComponent(rawId);
  if (!SLUG_RE.test(id)) throw bad('bad style id');
  if (readSettings().defaultSubtitleStyle === id) throw new HttpError(409, 'this is the default style (assets/settings.json defaultSubtitleStyle), it cannot be deleted');
  const f = path.join(P.styles, `${id}.json`);
  if (!fs.existsSync(f)) throw new HttpError(404, 'style not found');
  fs.rmSync(f);
  json(res, { ok: true });
});
route('GET', '/api/fonts', (req, res) => json(res, { google: GOOGLE_FONTS, local: listLocalFonts() }));

route('GET', '/api/jargons', (req, res) => json(res, listJargons()));
route('PUT', '/api/jargons/([^/]+)/([^/]+)', async (req, res, [rawLang, rawGroup]) => {
  const lang = decodeURIComponent(rawLang); const group = decodeURIComponent(rawGroup);
  if (!LANG_RE.test(lang)) throw bad('bad language code');
  if (!SLUG_RE.test(group)) throw bad('group name must be kebab-case (a-z, 0-9, -)');
  const b = noDash(await readBody(req));
  const now = new Date().toISOString();
  const entries = (Array.isArray(b.entries) ? b.entries : []).filter((e) => e && String(e.source || '').trim() && String(e.jargon || '').trim())
    .map((e) => ({ source: String(e.source).trim(), jargon: String(e.jargon).trim(), note: String(e.note || ''), addedAt: e.addedAt || now, sourceJob: e.sourceJob ?? null }));
  const doc = { language: lang, group, description: String(b.description || ''), entries };
  writeJSONFile(path.join(P.jargons, lang, `${group}.json`), doc);
  json(res, doc);
});

route('GET', '/api/cast', (req, res) => json(res, { exists: fs.existsSync(P.cast), cast: readJSON(P.cast), path: 'assets/voice-cast/cast.json' }));
route('PUT', '/api/cast', async (req, res) => {
  const b = noDash(await readBody(req));
  if (!b || typeof b !== 'object') throw bad('bad cast');
  writeJSONFile(P.cast, b);
  json(res, { ok: true, cast: b });
});

route('GET', '/api/remotion', (req, res) => json(res, remotionStatus()));
route('POST', '/api/remotion', handleRemotion);
route('POST', '/api/remotion/stop', (req, res) => { killStudio(); json(res, { ok: true }); });

// ---------- server ----------
function hostAllowed(req) {
  const h = String(req.headers.host || '').toLowerCase();
  return h === `127.0.0.1:${PORT}` || h === `localhost:${PORT}`;
}
function originAllowed(req) {
  const o = req.headers.origin;
  if (!o) return true;
  return o === `http://127.0.0.1:${PORT}` || o === `http://localhost:${PORT}`;
}

const server = http.createServer(async (req, res) => {
  try {
    if (!hostAllowed(req)) throw new HttpError(403, 'bad host');
    const u = new URL(req.url, `http://${HOST}:${PORT}`);
    let pathname;
    try { pathname = decodeURIComponent(u.pathname); } catch { throw bad('bad url'); }
    if (pathname.includes('\0')) throw bad('bad url');
    if (pathname.startsWith('/api/')) {
      // CSRF guard: writes need a custom header (forces a CORS preflight that we never answer) and a local origin.
      if (req.method !== 'GET' && req.method !== 'HEAD' && (req.headers['x-dubbai'] !== '1' || !originAllowed(req))) throw new HttpError(403, 'forbidden');
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(u.pathname);
        if (m) return await r.fn(req, res, m.slice(1), u.searchParams);
      }
      throw new HttpError(404, 'no such endpoint');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
    if (pathname.startsWith('/media/')) return await serveMedia(req, res, pathname.slice('/media/'.length), u.searchParams);
    return await serveStatic(req, res, pathname);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: e.message });
    else res.end();
  }
});
server.requestTimeout = 0; // allow long uploads and chat streams

server.listen(PORT, HOST, () => {
  console.log(`DubbAI GUI: http://localhost:${PORT}  (root ${ROOT})`);
});
const shutdown = () => {
  killStudio();
  for (const st of chats.values()) try { st.proc?.kill('SIGTERM'); } catch { /* gone */ }
  server.close(); process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
