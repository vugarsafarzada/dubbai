#!/usr/bin/env node
// DubbAI job manager. Single writer for job.json, PROGRESS_LOG.md and agents/messages.jsonl.
// Usage: node tools/bin/dubbai.mjs <command> [...args]   (run `help` for the list)
// Zero dependencies. Contract: docs/CONVENTIONS.md

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const P = {
  input: path.join(ROOT, 'input'),
  progress: path.join(ROOT, 'progress'),
  output: path.join(ROOT, 'output'),
  assets: path.join(ROOT, 'assets'),
  settings: path.join(ROOT, 'assets', 'settings.json'),
};

export const STAGES = [
  { key: 'intake', title: 'Intake', weight: 5, applies: 'all', agent: 'media-engineer' },
  { key: 'kickoff', title: 'Kickoff', weight: 5, applies: 'all', agent: 'chef' },
  { key: 'audio_separation', title: 'Audio separation', weight: 10, applies: 'all', agent: 'audio-engineer' },
  { key: 'transcription', title: 'Transcription', weight: 10, applies: 'all', agent: 'transcriber' },
  { key: 'diarization', title: 'Speaker diarization', weight: 10, applies: 'all', agent: 'transcriber' },
  { key: 'translation', title: 'Translation', weight: 15, applies: 'all', agent: 'translator' },
  { key: 'subtitle_region', title: 'Burned-in subtitle check', weight: 5, applies: 'subtitle', agent: 'visual-analyst' },
  { key: 'onscreen_text', title: 'On-screen text', weight: 5, applies: 'onscreen', agent: 'visual-analyst' },
  { key: 'casting', title: 'Voice casting', weight: 5, applies: 'voiceover', agent: 'voice-director' },
  { key: 'tts', title: 'Voice generation', weight: 15, applies: 'voiceover', agent: 'voice-director' },
  { key: 'mix', title: 'Audio mix', weight: 5, applies: 'voiceover', agent: 'audio-engineer' },
  { key: 'render', title: 'Render', weight: 10, applies: 'all', agent: 'remotion-engineer' },
  { key: 'review', title: 'Review', weight: 5, applies: 'all', agent: 'chef' },
];

const JOB_STATUS = ['kickoff', 'running', 'waiting_user', 'review', 'done', 'failed', 'paused'];
const STAGE_STATUS = ['pending', 'running', 'done', 'skipped', 'failed', 'waiting_user'];
const SUBDIRS = ['source', 'audio', 'transcript', 'translation', 'subtitles', 'voices/tts', 'render/public', 'render/renders', 'agents', 'chat', 'tmp'];

const pad = (n) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function slugify(name) {
  return name
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/ə/gi, 'e').replace(/ı/g, 'i').replace(/[şŞ]/g, 's').replace(/[çÇ]/g, 'c').replace(/[ğĞ]/g, 'g')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'input';
}
export function makeJobId(inputName, d = new Date()) {
  const base = inputName.replace(/\.[^.]+$/, '');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}-${pad(d.getMinutes())}_${slugify(base)}`;
}

const jobDir = (id) => path.join(P.progress, id);
const jobFile = (id) => path.join(jobDir(id), 'job.json');
function die(msg) { console.error(`dubbai: ${msg}`); process.exit(1); }
function noDash(s) { return String(s).replace(/\u2014/g, '-'); }

export function readJob(id) {
  const f = jobFile(id);
  if (!fs.existsSync(f)) die(`job not found: ${id}`);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}
function recompute(job) {
  const total = job.stages.reduce((a, s) => a + s.weight, 0);
  const done = job.stages.filter((s) => s.status === 'done' || s.status === 'skipped').reduce((a, s) => a + s.weight, 0);
  job.progress.percent = total ? Math.round((done / total) * 100) : 0;
  const cur = job.stages.find((s) => !['done', 'skipped'].includes(s.status));
  job.progress.currentStage = cur ? cur.key : null;
  if (job.status === 'done') { job.progress.percent = 100; job.progress.currentStage = null; job.progress.eta = null; }
}

// Approved job (owner rule 2026-12-01): everything stops and the job is 100%. Open stages are closed (running or
// waiting -> done, pending or failed -> skipped), every agent is marked done, the ETA is cleared.
function closeJob(j) {
  const now = new Date().toISOString();
  for (const s of j.stages) {
    if (['done', 'skipped'].includes(s.status)) continue;
    s.status = ['running', 'waiting_user'].includes(s.status) ? 'done' : 'skipped';
    s.finishedAt = now;
    s.note = noDash(`${s.note ? s.note + '; ' : ''}closed at approval`);
  }
  for (const a of j.agents) if (a.status !== 'done') { a.status = 'done'; a.updatedAt = now; }
  j.status = 'done';
  j.progress.eta = null;
}

// Stop every process still working on this job (renders, checks, studio): any process whose command line names the
// job, except this process, its ancestors (the shell or chef that ran the command) and other dubbai.mjs calls.
function stopJobProcesses(id) {
  let rows;
  try { rows = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n'); } catch { return []; }
  const procs = rows.map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], cmd: m[3] }));
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const ancestors = new Set();
  for (let pid = process.pid; pid > 1 && !ancestors.has(pid); pid = byPid.get(pid)?.ppid ?? 0) ancestors.add(pid);
  const killed = [];
  for (const p of procs) {
    if (ancestors.has(p.pid) || !p.cmd.includes(id) || /dubbai\.mjs/.test(p.cmd)) continue;
    try { process.kill(p.pid, 'SIGTERM'); killed.push(`${p.pid} ${p.cmd.slice(0, 80)}`); } catch { /* gone */ }
  }
  return killed;
}
function refuseIfDone(j, what) {
  if (j.status === 'done') die(`job ${j.id} is approved (done): all work is stopped, ${what} refused. Stop now. To reopen: set-status ${j.id} review`);
}
export function writeJob(job) {
  job.updatedAt = new Date().toISOString();
  recompute(job);
  const f = jobFile(job.id);
  // Unique temp name per process: parallel agents writing at once used to share 'job.json.tmp' and corrupt it.
  const tmp = `${f}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(job, null, 2) + '\n');
  fs.renameSync(tmp, f);
}
export function log(id, agent, message) {
  const line = `${stamp()}: [${agent}] ${noDash(message).replace(/\n+/g, ' ')}\n`;
  fs.appendFileSync(path.join(jobDir(id), 'PROGRESS_LOG.md'), line);
  return line;
}
function readSettings() {
  try { return JSON.parse(fs.readFileSync(P.settings, 'utf8')); } catch { return {}; }
}
function writeSettings(s) { fs.writeFileSync(P.settings, JSON.stringify(s, null, 2) + '\n'); }

// ---------- commands ----------
const cmd = {
  help() {
    console.log(`DubbAI job manager
  new <input-file-or-folder> [--url <source-url>]   create job from a path inside input/
  list                                               list jobs (id, status, percent)
  status <job>                                       print job.json summary + last 15 log lines
  log <job> <agent> <message>                        append to PROGRESS_LOG.md
  stage <job> <stageKey> <status> [note]             set stage status (${STAGE_STATUS.join('|')})
  set-status <job> <status>                          set job status (${JOB_STATUS.join('|')})
  kickoff <job> <json>                               merge kickoff answers, skip non-applicable stages
  agent <job> <name> <status> [task] [model]         upsert agent activity (active|idle|done|failed)
  msg <job> <from> <to> <text>                       agent to agent message (agents/messages.jsonl)
  eta <job> <text>                                   set human readable ETA
  version <job> <file> [notes]                       register output/<job>/<file> as a version
  next-version <job>                                 print next free output path (vN.mp4)
  finalize <job> <vN.mp4>                            copy version to final.mp4, mark job done, stop all work (close)
  close <job>                                        stop all work on a done job: 100%, agents done, processes killed
  delete <job> [--outputs]                           delete progress/<job> (and output/<job> with --outputs)
  session-brief                                      summary of unfinished jobs (SessionStart hook)
  settings [key] [value]                             read or write assets/settings.json
  lint-dash [path]                                   find em dash characters (exit 1 if any)`);
  },

  new(input, ...rest) {
    if (!input) die('usage: new <input>');
    const urlIdx = rest.indexOf('--url');
    const url = urlIdx >= 0 ? rest[urlIdx + 1] : null;
    let abs = path.isAbsolute(input) ? input : path.resolve(ROOT, input);
    if (!fs.existsSync(abs)) abs = path.join(P.input, input);
    if (!fs.existsSync(abs)) die(`input not found: ${input}`);
    if (!abs.startsWith(P.input + path.sep)) die('input must live inside input/ (copy it there first)');
    const inputName = path.basename(abs);
    const now = new Date();
    let id = makeJobId(inputName, now);
    let n = 2;
    while (fs.existsSync(jobDir(id))) id = `${makeJobId(inputName, now)}-${n++}`;
    for (const d of SUBDIRS) fs.mkdirSync(path.join(jobDir(id), d), { recursive: true });
    fs.mkdirSync(path.join(P.output, id), { recursive: true });
    const ext = fs.statSync(abs).isDirectory() ? '' : path.extname(abs);
    fs.symlinkSync(path.relative(path.join(jobDir(id), 'source'), abs), path.join(jobDir(id), 'source', `input${ext}`));
    const settings = readSettings();
    const job = {
      id, inputName,
      inputPath: path.relative(ROOT, abs),
      source: { type: url ? 'url' : 'file', url },
      createdAt: now.toISOString(), updatedAt: now.toISOString(),
      status: 'kickoff',
      kickoff: { targetLanguage: settings.lastTargetLanguage ?? null, dubbingType: null, useJargons: null, jargonGroup: null, castingMode: null, subtitleStyle: settings.defaultSubtitleStyle ?? null, translateOnScreenText: null, keepOriginalVoices: null },
      stages: STAGES.map(({ applies, ...s }) => ({ ...s, applies, status: 'pending', startedAt: null, finishedAt: null, note: '' })),
      progress: { percent: 0, currentStage: 'intake', eta: null },
      agents: [],
      versions: [],
      final: null,
      outputDir: `output/${id}`,
    };
    fs.writeFileSync(path.join(jobDir(id), 'PROGRESS_LOG.md'), `# PROGRESS_LOG ${id}\n\nFormat: YYYY-MM-DD_HH:MM:SS: [agent] message\n\n`);
    fs.writeFileSync(path.join(jobDir(id), 'agents', 'messages.jsonl'), '');
    fs.writeFileSync(path.join(jobDir(id), 'chat', 'chat.jsonl'), '');
    writeJob(job);
    log(id, 'chef', `Job created from ${job.inputPath}${url ? ` (downloaded from ${url})` : ''}. Suggested target language from last run: ${job.kickoff.targetLanguage ?? 'none'}`);
    console.log(id);
  },

  list() {
    if (!fs.existsSync(P.progress)) return;
    for (const id of fs.readdirSync(P.progress).sort()) {
      if (!fs.existsSync(jobFile(id))) continue;
      const j = readJob(id);
      console.log(`${id}\t${j.status}\t${j.progress.percent}%\t${j.progress.currentStage ?? '-'}`);
    }
  },

  status(id) {
    const j = readJob(id);
    console.log(`${j.id}  status=${j.status}  ${j.progress.percent}%  stage=${j.progress.currentStage}  eta=${j.progress.eta ?? '-'}`);
    console.log('kickoff:', JSON.stringify(j.kickoff));
    for (const s of j.stages) console.log(`  [${s.status.padEnd(12)}] ${s.key}${s.note ? '  ' + s.note : ''}`);
    if (j.agents.length) console.log('agents:', j.agents.map((a) => `${a.name}:${a.status}`).join(', '));
    if (j.versions.length) console.log('versions:', j.versions.map((v) => v.file).join(', '), 'final:', j.final ?? '-');
    const lines = fs.readFileSync(path.join(jobDir(id), 'PROGRESS_LOG.md'), 'utf8').trim().split('\n').filter((l) => /^\d{4}-/.test(l));
    console.log('--- last log lines ---\n' + lines.slice(-15).join('\n'));
  },

  log(id, agent, ...msg) {
    if (!id || !agent || !msg.length) die('usage: log <job> <agent> <message>');
    readJob(id);
    process.stdout.write(log(id, agent, msg.join(' ')));
  },

  stage(id, key, status, ...note) {
    if (!STAGE_STATUS.includes(status)) die(`bad stage status: ${status}`);
    const j = readJob(id);
    const s = j.stages.find((x) => x.key === key);
    if (!s) die(`unknown stage: ${key}`);
    if (!['done', 'skipped'].includes(status)) refuseIfDone(j, `stage ${key} -> ${status}`);
    s.status = status;
    if (status === 'running' && !s.startedAt) s.startedAt = new Date().toISOString();
    if (['done', 'skipped', 'failed'].includes(status)) s.finishedAt = new Date().toISOString();
    if (note.length) s.note = noDash(note.join(' '));
    if (status === 'running' && j.status === 'kickoff' && key !== 'intake' && key !== 'kickoff') j.status = 'running';
    if (status === 'waiting_user') j.status = 'waiting_user';
    if (status === 'running' && j.status === 'waiting_user') j.status = 'running';
    writeJob(j);
    log(id, s.agent, `Stage ${key} -> ${status}${s.note && note.length ? `: ${s.note}` : ''}`);
  },

  'set-status'(id, status) {
    if (!JOB_STATUS.includes(status)) die(`bad job status: ${status}`);
    const j = readJob(id); j.status = status; writeJob(j);
    log(id, 'chef', `Job status -> ${status}`);
  },

  kickoff(id, json) {
    const j = readJob(id);
    const k = JSON.parse(json);
    Object.assign(j.kickoff, k);
    const t = j.kickoff.dubbingType;
    if (t && !['subtitle', 'voiceover', 'both'].includes(t)) die(`bad dubbingType: ${t}`);
    if (t) {
      for (const s of j.stages) {
        if (s.applies === 'onscreen') continue; // decided by translateOnScreenText below
        const applies = s.applies === 'all' || t === 'both' || s.applies === t;
        if (!applies) s.status = 'skipped';
        else if (s.status === 'skipped') s.status = 'pending';
      }
    }
    // on-screen text translation is its own yes/no question; jobs created before the stage existed get it added
    if (j.kickoff.translateOnScreenText !== undefined && j.kickoff.translateOnScreenText !== null) {
      let os = j.stages.find((s) => s.key === 'onscreen_text');
      if (!os) {
        const def = STAGES.find((s) => s.key === 'onscreen_text');
        os = { ...def, status: 'pending', startedAt: null, finishedAt: null, note: '' };
        j.stages.splice(j.stages.findIndex((s) => s.key === 'translation') + 1, 0, os);
      }
      if (j.kickoff.translateOnScreenText !== true) os.status = 'skipped';
      else if (os.status === 'skipped') os.status = 'pending';
    }
    if (j.kickoff.targetLanguage) {
      const st = readSettings(); st.lastTargetLanguage = j.kickoff.targetLanguage;
      // the whole answer set is the default for the next job's kickoff (GUI form and the chef's questions)
      if (j.kickoff.dubbingType) st.lastKickoff = { ...j.kickoff };
      writeSettings(st);
    }
    writeJob(j);
    log(id, 'chef', `Kickoff updated: ${JSON.stringify(j.kickoff)}`);
  },

  agent(id, name, status, task = '', model = '') {
    const j = readJob(id);
    if (status !== 'done') refuseIfDone(j, `agent ${name} -> ${status}`);
    let a = j.agents.find((x) => x.name === name);
    if (!a) { a = { name, model: model || null, status, task: '', updatedAt: null }; j.agents.push(a); }
    a.status = status; if (task) a.task = noDash(task); if (model) a.model = model;
    a.updatedAt = new Date().toISOString();
    writeJob(j);
    log(id, name, `Agent ${status}${task ? `: ${task}` : ''}`);
  },

  msg(id, from, to, ...text) {
    readJob(id);
    const rec = { ts: new Date().toISOString(), from, to, text: noDash(text.join(' ')) };
    fs.appendFileSync(path.join(jobDir(id), 'agents', 'messages.jsonl'), JSON.stringify(rec) + '\n');
    log(id, from, `-> ${to}: ${rec.text}`);
  },

  eta(id, ...text) {
    const j = readJob(id); j.progress.eta = noDash(text.join(' ')); writeJob(j);
  },

  'next-version'(id) {
    readJob(id);
    const dir = path.join(P.output, id);
    let n = 1; while (fs.existsSync(path.join(dir, `v${n}.mp4`))) n++;
    console.log(path.join('output', id, `v${n}.mp4`));
  },

  version(id, file, ...notes) {
    const j = readJob(id);
    const name = path.basename(file);
    if (!fs.existsSync(path.join(P.output, id, name))) die(`not found: output/${id}/${name}`);
    j.versions = j.versions.filter((v) => v.file !== name);
    j.versions.push({ file: name, createdAt: new Date().toISOString(), notes: noDash(notes.join(' ')) });
    if (j.status !== 'done') j.status = 'review';
    writeJob(j);
    log(id, 'remotion-engineer', `Version registered: output/${id}/${name}${notes.length ? ` (${notes.join(' ')})` : ''}`);
  },

  finalize(id, file) {
    const j = readJob(id);
    const src = path.join(P.output, id, path.basename(file));
    if (!fs.existsSync(src)) die(`not found: ${src}`);
    fs.copyFileSync(src, path.join(P.output, id, 'final.mp4'));
    j.final = path.basename(file);
    const r = j.stages.find((s) => s.key === 'review'); r.status = 'done'; r.finishedAt = new Date().toISOString();
    closeJob(j);
    writeJob(j);
    log(id, 'chef', `User approved ${j.final}; copied to output/${id}/final.mp4. Job done.`);
    cmd.close(id);
  },

  close(id) {
    // Stops all work on an approved job; finalize calls it, also safe to run again on any done job.
    const j = readJob(id);
    if (j.status !== 'done') die(`close: job ${id} is not done (status ${j.status}); approve a version with finalize first`);
    closeJob(j);
    writeJob(j);
    const killed = stopJobProcesses(id);
    log(id, 'chef', `Job closed: 100%, all stages and agents stopped${killed.length ? `, stopped processes: ${killed.join(' | ')}` : ''}`);
  },

  delete(id, ...flags) {
    // Permanently removes progress/<id>/; with --outputs also output/<id>/. The input file is never touched.
    if (!id || id.includes('/') || id.includes('..')) die('usage: delete <job> [--outputs]');
    readJob(id);
    fs.rmSync(jobDir(id), { recursive: true, force: true });
    const outDir = path.join(P.output, id);
    const withOutputs = flags.includes('--outputs');
    if (withOutputs) fs.rmSync(outDir, { recursive: true, force: true });
    console.log(`deleted progress/${id}${withOutputs ? ` and output/${id}` : fs.existsSync(outDir) ? ` (kept output/${id})` : ''}`);
  },

  'session-brief'() {
    // Printed by the SessionStart hook so every new session knows where work stopped.
    const out = ['[DubbAI] You are the chef. Read CLAUDE.md first. Talk to the owner in Azerbaijani. Never use the em dash.'];
    const ids = fs.existsSync(P.progress) ? fs.readdirSync(P.progress).filter((id) => fs.existsSync(jobFile(id))).sort() : [];
    const open = ids.map(readJob).filter((j) => j.status !== 'done');
    out.push(`[DubbAI] Jobs: ${ids.length} total, ${open.length} unfinished.`);
    for (const j of open) {
      const lines = fs.readFileSync(path.join(jobDir(j.id), 'PROGRESS_LOG.md'), 'utf8').trim().split('\n').filter((l) => /^\d{4}-/.test(l));
      out.push(`- ${j.id}: status=${j.status}, ${j.progress.percent}%, stage=${j.progress.currentStage}, updated=${j.updatedAt}`);
      for (const l of lines.slice(-3)) out.push(`    ${l}`);
    }
    if (open.length) out.push('[DubbAI] Launch the supervisor agent for unfinished jobs and ask the owner whether to continue.');
    console.log(out.join('\n'));
  },

  settings(key, value) {
    const s = readSettings();
    if (!key) return console.log(JSON.stringify(s, null, 2));
    if (value === undefined) return console.log(JSON.stringify(s[key] ?? null));
    try { s[key] = JSON.parse(value); } catch { s[key] = value; }
    writeSettings(s); console.log(JSON.stringify(s[key]));
  },

  'lint-dash'(target = ROOT) {
    const skip = new Set(['node_modules', '.venv', 'cache', '.git', 'input', 'output', 'dist', 'build', '.remotion']);
    const hits = [];
    const walk = (p) => {
      const st = fs.statSync(p);
      if (st.isDirectory()) { if (!skip.has(path.basename(p))) for (const f of fs.readdirSync(p)) walk(path.join(p, f)); return; }
      if (st.size > 2_000_000 || !/\.(md|json|jsonl|js|mjs|cjs|ts|tsx|jsx|css|html|py|txt|srt|vtt|yml|yaml)$/i.test(p)) return;
      fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (l.includes('\u2014')) hits.push(`${path.relative(ROOT, p)}:${i + 1}`); });
    };
    walk(path.resolve(target));
    if (hits.length) { console.log(hits.join('\n')); process.exit(1); }
    console.log('no em dash found');
  },
};

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [c, ...args] = process.argv.slice(2);
  if (!c || !cmd[c]) { cmd.help(); process.exit(c ? 1 : 0); }
  cmd[c](...args);
}
