// DubbAI GUI: router, sidebar, overview, new job, job view.
import { h, api, streamPost, toast, fmtBytes, fmtTime, ago, chip, LANGUAGES, langName, esc } from './lib.js';
import { createChat } from './chat.js';
import { renderStylesPage } from './styles.js';
import { renderAssetsPage } from './assets.js';

const main = document.getElementById('main');
const jobListEl = document.getElementById('job-list');
const styleNavEl = document.getElementById('style-subnav');
let jobs = [];
let cleanup = null; // teardown of the current page

// ---------- sidebar ----------
async function refreshJobs() {
  try { jobs = await api('GET', '/api/jobs'); } catch { return; }
  const cur = currentJobId();
  jobListEl.replaceChildren(...(jobs.length ? jobs.map((j) => {
    const unfinished = j.status !== 'done';
    return h('a', { class: `job-item${unfinished ? ' unfinished' : ''}${cur === j.id ? ' active' : ''}`, href: `#/job/${encodeURIComponent(j.id)}`, title: j.id },
      h('div', { class: 'name' }, j.inputName || j.id),
      h('div', { class: 'meta' }, chip(j.status), unfinished ? h('span', { class: 'continue-tag' }, 'continue') : h('span', {}, `${j.percent}%`)),
      h('div', { class: 'bar' }, h('i', { style: { width: `${j.percent}%` } })));
  }) : [h('div', { class: 'empty' }, 'No jobs yet.')]));
}
setInterval(refreshJobs, 3000);

// Collapsible sidebar (icon rail), remembered per browser.
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const sideToggle = document.getElementById('sidebar-toggle');
function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle('side-collapsed', collapsed);
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  sideToggle.dataset.icon = collapsed ? 'panel-right-open' : 'panel-left';
  sideToggle.title = label; sideToggle.setAttribute('aria-label', label);
  sideToggle.setAttribute('aria-expanded', String(!collapsed));
  store.set('dubbai.sidebarCollapsed', collapsed ? '1' : '0');
}
sideToggle.addEventListener('click', () => setSidebarCollapsed(!document.body.classList.contains('side-collapsed')));
setSidebarCollapsed(store.get('dubbai.sidebarCollapsed') === '1');

// Subtitle styles as sub-items of the "Subtitle styles" nav entry.
// The styles page keeps this in sync with a 'styles-nav' event ({ activeId, unsaved }).
let styleNavState = { activeId: null, unsaved: null };
async function refreshStyleNav() {
  let styles = [];
  try { ({ styles } = await api('GET', '/api/styles')); } catch { return; }
  const onStyles = location.hash.startsWith('#/styles');
  const items = styles.map((st) => h('a', {
    class: `subnav-item${onStyles && !styleNavState.unsaved && styleNavState.activeId === st.id ? ' active' : ''}`,
    href: `#/styles/${encodeURIComponent(st.id)}`,
    title: `${st.id}  ·  ${st.fontFamily}`,
    onclick: (e) => {
      // already on the styles page: let it switch in place (keeps the unsaved-changes check)
      if (window.dubbaiStyles && location.hash.startsWith('#/styles')) { e.preventDefault(); window.dubbaiStyles.select(st.id); }
    },
  }, h('span', { class: 'nm' }, st.name || st.id)));
  if (onStyles && styleNavState.unsaved) items.unshift(h('span', { class: 'subnav-item active' }, h('span', { class: 'nm' }, styleNavState.unsaved), h('span', { class: 'subnav-note' }, 'unsaved')));
  styleNavEl.replaceChildren(...items);
}
window.addEventListener('styles-nav', (e) => { styleNavState = { activeId: null, unsaved: null, ...e.detail }; refreshStyleNav(); });

function currentJobId() {
  const m = /^#\/job\/(.+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

// ---------- router ----------
async function route() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  const hash = location.hash || '#/';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.remove('active'));
  const nav = hash.startsWith('#/styles') ? 'styles' : hash.startsWith('#/assets') ? 'assets' : hash === '#/' ? 'home' : null;
  if (nav) document.querySelector(`[data-nav="${nav}"]`)?.classList.add('active');
  main.replaceChildren();
  main.scrollTop = 0;
  try {
    if (hash.startsWith('#/job/')) cleanup = await renderJob(currentJobId());
    else if (hash === '#/new') cleanup = await renderNew();
    else if (hash.startsWith('#/styles')) cleanup = await renderStylesPage(main);
    else if (hash.startsWith('#/assets')) cleanup = await renderAssetsPage(main);
    else cleanup = await renderHome();
  } catch (e) {
    main.replaceChildren(h('div', { class: 'notice' }, e.message));
  }
  refreshJobs();
  refreshStyleNav();
}
window.addEventListener('hashchange', route);
route();

// ---------- overview ----------
async function renderHome() {
  await refreshJobs();
  const unfinished = jobs.filter((j) => j.status !== 'done');
  const done = jobs.filter((j) => j.status === 'done');
  const row = (j) => h('div', { class: 'input-item' },
    h('div', { class: 'nm' }, h('div', { style: { fontWeight: 600 } }, j.inputName), h('div', { class: 'muted small' }, `${j.id}  ·  updated ${ago(j.updatedAt)}`)),
    chip(j.status), h('span', { class: 'mono small' }, `${j.percent}%`),
    h('a', { class: `btn btn-sm${j.status !== 'done' ? ' btn-accent' : ''}`, href: `#/job/${encodeURIComponent(j.id)}`, 'data-icon': j.status !== 'done' ? 'play' : 'arrow-right' }, j.status !== 'done' ? 'Continue' : 'Open'));
  main.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Overview'), h('div', { class: 'sub' }, 'Your dubbing jobs. Unfinished jobs are highlighted, open one to continue it.')),
      h('a', { class: 'btn btn-accent', href: '#/new', 'data-icon': 'plus' }, 'New job')),
    h('div', { class: 'stack' },
      h('div', { class: 'card' }, h('h2', {}, `Unfinished (${unfinished.length})`),
        h('div', { class: 'input-list', style: { maxHeight: 'none' } }, unfinished.length ? unfinished.map(row) : h('div', { class: 'empty' }, 'Nothing in progress.'))),
      h('div', { class: 'card' }, h('h2', {}, `Finished (${done.length})`),
        h('div', { class: 'input-list', style: { maxHeight: 'none' } }, done.length ? done.map(row) : h('div', { class: 'empty' }, 'No finished jobs yet.')))));
}

// ---------- new job ----------
async function createJob(pathRel, url) {
  const { id } = await api('POST', '/api/jobs', { path: pathRel, url: url || undefined });
  toast(`Job created: ${id}`);
  location.hash = `#/job/${encodeURIComponent(id)}`;
}

async function renderNew() {
  // (a) upload
  const fileInput = h('input', { type: 'file', accept: 'video/*,.mkv,.mov,.m4v,.ts', class: 'hidden' });
  const upBar = h('i', { style: { width: '0%' } });
  const upStatus = h('div', { class: 'muted small' });
  const upProgress = h('div', { class: 'hidden stack' }, h('div', { class: 'bar' }, upBar), upStatus);
  const drop = h('div', { class: 'drop', onclick: () => fileInput.click() },
    h('span', { class: 'icon-lg', 'data-icon': 'upload' }), h('div', { style: { fontWeight: 600, color: 'var(--text)' } }, 'Drop a video here'), h('div', { class: 'small' }, 'or click to choose a file. It is saved into input/.'));
  const doUpload = (file) => {
    if (!file) return;
    upProgress.classList.remove('hidden'); upStatus.textContent = `Uploading ${file.name}...`;
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('X-DubbAI', '1');
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) { const p = (e.loaded / e.total) * 100; upBar.style.width = `${p}%`; upStatus.textContent = `Uploading ${file.name}: ${p.toFixed(0)}% of ${fmtBytes(e.total)}`; } };
    xhr.onload = async () => {
      let d = {}; try { d = JSON.parse(xhr.responseText); } catch { /* empty */ }
      if (xhr.status !== 200) { upStatus.textContent = d.error || 'Upload failed'; toast(d.error || 'Upload failed', true); return; }
      upStatus.textContent = `Saved as ${d.path}. Creating job...`;
      try { await createJob(d.path); } catch (e) { toast(e.message, true); upStatus.textContent = e.message; }
    };
    xhr.onerror = () => { upStatus.textContent = 'Upload failed (network error)'; toast('Upload failed', true); };
    xhr.send(file);
  };
  fileInput.addEventListener('change', () => doUpload(fileInput.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); doUpload(e.dataTransfer.files[0]); });

  // (b) URL
  const urlInput = h('input', { type: 'url', placeholder: 'https://www.youtube.com/watch?v=...', class: 'grow' });
  const dlLog = h('div', { class: 'dl-log hidden' });
  // Preview as soon as a link is pasted or typed (yt-dlp metadata, nothing is downloaded yet)
  const previewEl = h('div', { class: 'link-preview hidden' });
  let previewSeq = 0; let previewTimer = null;
  const fmtDur = (s) => { if (!s) return null; s = Math.round(s); const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return `${hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm}:${String(ss).padStart(2, '0')}`; };
  async function showPreview() {
    const url = urlInput.value.trim();
    const seq = ++previewSeq;
    if (!/^https?:\/\/\S+\.\S+/i.test(url)) { previewEl.classList.add('hidden'); previewEl.replaceChildren(); return; }
    previewEl.classList.remove('hidden');
    previewEl.replaceChildren(h('div', { class: 'lp-media lp-loading' }, h('span', { class: 'muted small' }, 'Loading preview...')));
    try {
      const d = await api('GET', `/api/link-preview?url=${encodeURIComponent(url)}`);
      if (seq !== previewSeq) return;
      const thumb = d.thumbnail ? h('img', { src: d.thumbnail, alt: '', referrerpolicy: 'no-referrer' }) : h('span', { class: 'muted small' }, 'No thumbnail');
      let media;
      if (d.embed) media = h('iframe', { src: d.embed, title: d.title || 'preview', allow: 'encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' });
      else if (d.stream) {
        media = h('video', { src: d.stream, poster: d.thumbnail || undefined, controls: true, preload: 'metadata', playsinline: true });
        media.addEventListener('error', () => media.replaceWith(thumb), { once: true });
      } else media = thumb;
      const meta = [d.uploader, fmtDur(d.duration), d.width && d.height ? `${d.width}x${d.height}` : null, d.site].filter(Boolean).join('  ·  ');
      previewEl.replaceChildren(h('div', { class: 'lp-media' }, media),
        h('div', { class: 'lp-info' }, h('div', { class: 'lp-title', title: d.title || '' }, d.title || url), meta ? h('div', { class: 'muted small' }, meta) : null));
    } catch (e) {
      if (seq !== previewSeq) return;
      previewEl.replaceChildren(h('div', { class: 'notice plain small' }, `No preview: ${e.message}`));
    }
  }
  const schedulePreview = (ms) => { clearTimeout(previewTimer); previewTimer = setTimeout(showPreview, ms); };
  urlInput.addEventListener('paste', () => schedulePreview(30));
  urlInput.addEventListener('input', () => schedulePreview(600));
  const dlBtn = h('button', { class: 'btn btn-accent', 'data-icon': 'download' }, 'Download');
  dlBtn.onclick = async () => {
    const url = urlInput.value.trim();
    if (!url) return toast('Paste a URL first', true);
    dlBtn.disabled = true; dlLog.classList.remove('hidden'); dlLog.textContent = '';
    let result = null;
    try {
      await streamPost('/api/download', { url }, (ev, d) => {
        if (ev === 'log') { dlLog.textContent += d.line + '\n'; dlLog.scrollTop = dlLog.scrollHeight; }
        if (ev === 'done') result = d;
        if (ev === 'error') { dlLog.textContent += `ERROR: ${d.message}\n`; toast(d.message, true); }
      });
      if (result) { dlLog.textContent += `Saved ${result.path}. Creating job...\n`; await createJob(result.path, url); }
    } catch (e) { toast(e.message, true); dlLog.textContent += e.message + '\n'; }
    dlBtn.disabled = false;
  };

  // (c) existing
  const inputs = await api('GET', '/api/inputs');
  const listEl = h('div', { class: 'input-list' }, inputs.length ? inputs.map((f) => h('div', { class: 'input-item' },
    h('div', { class: 'nm', title: f.path }, h('div', {}, f.name), h('div', { class: 'muted small' }, `${f.isDir ? 'folder' : fmtBytes(f.size)}  ·  ${fmtTime(f.mtime)}`)),
    !f.isVideo && !f.isDir ? h('span', { class: 'tag' }, 'not a video?') : null,
    h('button', { class: 'btn btn-sm', onclick: async (e) => { e.target.disabled = true; try { await createJob(f.path); } catch (err) { toast(err.message, true); e.target.disabled = false; } }, 'data-icon': 'file-plus' }, 'Create job')))
    : h('div', { class: 'empty' }, 'input/ is empty.'));

  main.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'New job'), h('div', { class: 'sub' }, 'Give the chef a video. After the job is created you answer the kickoff questions.'))),
    h('div', { class: 'grid-3' },
      h('div', { class: 'card stack' }, h('h2', {}, 'Upload a file'), drop, fileInput, upProgress),
      h('div', { class: 'card stack' }, h('h2', {}, 'Download from a URL'),
        h('div', { class: 'muted small' }, 'yt-dlp downloads the best quality into input/ as mp4.'),
        h('div', { class: 'row' }, urlInput, dlBtn), previewEl, dlLog),
      h('div', { class: 'card stack' }, h('h2', {}, 'Use a file already in input/'), listEl)));
}

// ---------- job view ----------
// ---------- crop / trim editor (kickoff) ----------
// f.crop = { x, y, w, h } fractions of the displayed frame or null (whole frame); f.trim = { start, end } seconds or null.
const fmtSec = (s) => { if (!Number.isFinite(s)) return '-'; const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
function cropTrimEditor(src, f) {
  const MIN = 0.05;
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  let c = f.crop ? { ...f.crop } : { x: 0, y: 0, w: 1, h: 1 };
  let vw = 0, vh = 0, dur = 0, ratio = null; // ratio = locked pixel aspect (w/h) or null (free)
  const video = h('video', { src, preload: 'metadata', playsinline: true, muted: true });
  const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((k) => h('div', { class: `crop-h crop-h-${k}`, 'data-h': k }));
  const box = h('div', { class: 'crop-box' }, handles);
  const stage = h('div', { class: 'crop-stage' }, video, box);
  const readout = h('span', { class: 'small muted' });
  const err = h('div');

  const commit = () => {
    const full = c.x < 0.001 && c.y < 0.001 && c.w > 0.999 && c.h > 0.999;
    const r4 = (n) => Math.round(n * 10000) / 10000;
    f.crop = full ? null : { x: r4(c.x), y: r4(c.y), w: r4(c.w), h: r4(c.h) };
  };
  const draw = () => {
    Object.assign(box.style, { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` });
    for (const el of handles) el.classList.toggle('hidden', !!ratio && el.dataset.h.length === 1);
    if (vw) {
      const pw = Math.floor((c.w * vw) / 2) * 2, ph = Math.floor((c.h * vh) / 2) * 2;
      readout.textContent = f.crop ? `Crop ${pw} x ${ph} px at ${Math.round(c.x * vw)}, ${Math.round(c.y * vh)} (original ${vw} x ${vh})` : `Whole frame ${vw} x ${vh} (no crop)`;
    }
  };
  const fitRatio = (r) => { // largest centered box with pixel aspect r
    const rf = (r * vh) / vw; let w = 1, hh = 1 / rf;
    if (hh > 1) { hh = 1; w = rf; }
    c = { x: (1 - w) / 2, y: (1 - hh) / 2, w, h: hh };
  };

  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    drag = { k: e.target.dataset.h || 'move', sx: e.clientX, sy: e.clientY, c0: { ...c }, rect: stage.getBoundingClientRect() };
    box.setPointerCapture(e.pointerId); e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.sx) / drag.rect.width, dy = (e.clientY - drag.sy) / drag.rect.height;
    const { k, c0 } = drag;
    if (k === 'move') c = { ...c0, x: clamp(c0.x + dx, 0, 1 - c0.w), y: clamp(c0.y + dy, 0, 1 - c0.h) };
    else {
      let l = c0.x, t = c0.y, r = c0.x + c0.w, b = c0.y + c0.h;
      if (k.includes('w')) l = clamp(l + dx, 0, r - MIN);
      if (k.includes('e')) r = clamp(r + dx, l + MIN, 1);
      if (k.includes('n')) t = clamp(t + dy, 0, b - MIN);
      if (k.includes('s')) b = clamp(b + dy, t + MIN, 1);
      if (ratio && k.length === 2) {
        const rf = (ratio * vh) / vw;
        let w = r - l, hh = b - t;
        if (w / rf > hh) hh = w / rf; else w = hh * rf;
        const s = Math.min(1, (k.includes('w') ? r : 1 - l) / w, (k.includes('n') ? b : 1 - t) / hh);
        w *= s; hh *= s;
        if (k.includes('w')) l = r - w; else r = l + w;
        if (k.includes('n')) t = b - hh; else b = t + hh;
      }
      c = { x: l, y: t, w: r - l, h: b - t };
    }
    commit(); draw();
  });
  const endDrag = () => { drag = null; };
  box.addEventListener('pointerup', endDrag);
  box.addEventListener('pointercancel', endDrag);

  const ratioOpts = [['free', 'Free'], ['9:16', '9:16'], ['16:9', '16:9'], ['1:1', '1:1'], ['4:5', '4:5']];
  const ratioSeg = h('div', { class: 'seg' });
  const drawRatio = (v) => ratioSeg.replaceChildren(...ratioOpts.map(([k, label]) => h('button', { type: 'button', class: v === k ? 'on' : '', onclick: () => {
    if (!vw) return;
    if (k === 'free') ratio = null; else { const [a, b] = k.split(':').map(Number); ratio = a / b; fitRatio(ratio); }
    commit(); draw(); drawRatio(k);
  } }, label)));
  drawRatio('free');
  const resetBtn = h('button', { type: 'button', class: 'btn btn-sm', 'data-icon': 'refresh', onclick: () => { ratio = null; c = { x: 0, y: 0, w: 1, h: 1 }; commit(); draw(); drawRatio('free'); } }, 'Whole frame');

  // playback + trim
  const playBtn = h('button', { type: 'button', class: 'btn btn-sm', 'data-icon': 'play' }, 'Play');
  playBtn.onclick = () => (video.paused ? video.play() : video.pause());
  video.addEventListener('play', () => { playBtn.textContent = 'Pause'; playBtn.dataset.icon = 'stop'; });
  video.addEventListener('pause', () => { playBtn.textContent = 'Play'; playBtn.dataset.icon = 'play'; });
  const seek = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, class: 'grow' });
  const timeLbl = h('span', { class: 'small mono' }, '0:00.0');
  seek.oninput = () => { video.currentTime = Number(seek.value); };
  video.addEventListener('timeupdate', () => { seek.value = String(video.currentTime); timeLbl.textContent = fmtSec(video.currentTime); });
  const startIn = h('input', { type: 'number', min: 0, step: 0.1, value: f.trim?.start ?? 0, style: { width: '90px' } });
  const endIn = h('input', { type: 'number', min: 0, step: 0.1, value: f.trim?.end ?? '', placeholder: 'end', style: { width: '90px' } });
  const trimInfo = h('span', { class: 'small muted' });
  const commitTrim = () => {
    let s = Math.max(0, Number(startIn.value) || 0);
    let e = endIn.value === '' ? dur : Number(endIn.value);
    if (dur) { s = Math.min(s, dur); e = Math.min(Math.max(e, 0), dur); }
    const full = s < 0.05 && (!dur || e >= dur - 0.05);
    f.trim = full ? null : { start: Math.round(s * 1000) / 1000, end: !dur || e >= dur - 0.05 ? null : Math.round(e * 1000) / 1000 };
    trimInfo.textContent = f.trim ? `Keep ${fmtSec(s)} to ${fmtSec(e)} (${(e - s).toFixed(1)} s of ${dur.toFixed(1)} s)` : `Whole video${dur ? ` (${dur.toFixed(1)} s)` : ''}`;
  };
  startIn.oninput = commitTrim; endIn.oninput = commitTrim;
  const setStart = h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { startIn.value = video.currentTime.toFixed(1); commitTrim(); } }, 'Start = current time');
  const setEnd = h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { endIn.value = video.currentTime.toFixed(1); commitTrim(); } }, 'End = current time');

  video.addEventListener('loadedmetadata', () => {
    vw = video.videoWidth; vh = video.videoHeight; dur = video.duration || 0;
    fitStage();
    seek.max = String(dur);
    if (!endIn.value && f.trim?.end == null) endIn.placeholder = dur.toFixed(1);
    commitTrim(); draw();
  });
  // explicit pixel size: the box percentages must map onto the picture exactly (no letterbox inside the stage)
  const fitStage = () => {
    if (!vw || !editor.isConnected) return;
    const avail = editor.clientWidth || 600;
    const w = Math.min(avail, (440 * vw) / vh);
    Object.assign(stage.style, { width: `${Math.round(w)}px`, height: `${Math.round((w * vh) / vw)}px` });
  };
  video.addEventListener('error', () => err.replaceChildren(h('div', { class: 'notice plain small' }, 'The browser cannot play this file, so the preview is missing. Crop and trim still work: the box is in fractions of the frame.')), { once: true });
  draw();
  const editor = h('div', { class: 'crop-editor' }, stage, err,
    h('div', { class: 'row' }, playBtn, seek, timeLbl),
    h('div', { class: 'row wrap' }, h('span', { class: 'small muted' }, 'Crop'), ratioSeg, resetBtn, readout),
    h('div', { class: 'row wrap' }, h('span', { class: 'small muted' }, 'Trim'), h('label', { class: 'row' }, h('span', { class: 'small' }, 'Start s'), startIn), setStart,
      h('label', { class: 'row' }, h('span', { class: 'small' }, 'End s'), endIn), setEnd, trimInfo));
  new ResizeObserver(fitStage).observe(editor);
  return editor;
}

// ---------- delete job (confirm modal) ----------
function confirmDeleteJob(job) {
  const outputs = h('input', { type: 'checkbox' });
  const cancelBtn = h('button', { class: 'btn', 'data-icon': 'x' }, 'Cancel');
  const deleteBtn = h('button', { class: 'btn btn-accent', 'data-icon': 'trash' }, 'Delete');
  const overlay = h('div', { class: 'modal-overlay' },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('h2', {}, 'Delete this job?'),
      h('p', { class: 'muted' }, 'Are you sure? ', h('b', {}, job.inputName || job.id), ' and all its work files (progress/', h('span', { class: 'mono' }, job.id), ') will be deleted permanently. This cannot be undone.'),
      h('label', { class: 'modal-check' }, outputs, h('span', {}, 'Also delete outputs (output/', h('span', { class: 'mono' }, job.id), ': all rendered versions and final.mp4)')),
      h('p', { class: 'muted small' }, 'The original file in input/ is kept.'),
      h('div', { class: 'row modal-actions' }, cancelBtn, deleteBtn)));
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', onKey);
  cancelBtn.addEventListener('click', close);
  deleteBtn.addEventListener('click', async () => {
    deleteBtn.disabled = true; cancelBtn.disabled = true; deleteBtn.textContent = 'Deleting...';
    try {
      await api('DELETE', `/api/jobs/${encodeURIComponent(job.id)}`, { outputs: outputs.checked });
      close();
      toast(`Job deleted${outputs.checked ? ' with its outputs' : ''}`);
      location.hash = '#/';
      refreshJobs();
    } catch (e) {
      toast(e.message, true);
      deleteBtn.disabled = false; cancelBtn.disabled = false; deleteBtn.textContent = 'Delete';
    }
  });
  document.body.append(overlay);
  cancelBtn.focus();
}

async function renderJob(id) {
  let state = await api('GET', `/api/jobs/${encodeURIComponent(id)}`);
  const [styles, jargons] = await Promise.all([api('GET', '/api/styles'), api('GET', '/api/jargons')]);
  let destroyed = false;

  // header
  const statusSlot = h('span');
  const remotionBtn = h('button', { class: 'btn hidden', onclick: () => openRemotion(), 'data-icon': 'film' }, 'Open in Remotion');
  let remotionStarting = false;
  const head = h('div', { class: 'page-head job-head' },
    h('div', { style: { minWidth: 0 } },
      h('div', { class: 'row' }, h('h1', {}, state.job.inputName || id), statusSlot),
      h('div', { class: 'sub' }, h('span', { class: 'mono' }, id), '  ·  ', state.job.inputPath, state.job.source?.url ? h('span', {}, '  ·  ', h('a', { href: state.job.source.url, target: '_blank', rel: 'noopener', class: 'inline-icon', 'data-icon': 'external' }, 'source URL')) : null)),
    h('div', { class: 'row' }, remotionBtn,
      h('button', { class: 'btn btn-danger', onclick: () => confirmDeleteJob(state.job), 'data-icon': 'trash' }, 'Delete job')));

  // progress hero
  const pct = h('div', { class: 'pct' }); const bigBar = h('i');
  const curStage = h('div'); const eta = h('div'); const updated = h('div');
  const hero = h('div', { class: 'card' },
    h('div', { class: 'hero' }, pct, h('div', { class: 'stack' }, h('div', { class: 'bar big' }, bigBar),
      h('div', { class: 'hero-info' }, h('div', {}, h('b', {}, 'Current stage'), curStage), h('div', {}, h('b', {}, 'ETA'), eta), h('div', {}, h('b', {}, 'Updated'), updated)))));
  const banner = h('div');

  // sections
  const kickoffCard = h('div', { class: 'card' });
  const stagesEl = h('div', { class: 'stages' });
  const agentsEl = h('div');
  const logEl = h('div', { class: 'log' });
  const dialogEl = h('div', { class: 'dialog' });
  const voicesEl = h('div');
  const outputsEl = h('div', { class: 'outputs' });

  const chat = createChat({
    jobId: id, title: 'Chef',
    quick: [
      { label: 'Continue this job', icon: 'play', text: 'Continue this job from where it stopped. Check job.json and PROGRESS_LOG.md first.' },
      { label: 'Status?', icon: 'help', text: 'Give me a short status of this job: what is done, what is running, what is next.' },
    ],
  });
  chat.el.addEventListener('chat-done', () => { startRequested = false; poll(); });
  chat.el.addEventListener('chat-state', () => update());
  let startRequested = false; // "Start with chef" clicked: hide the banner at once, not when the status changes

  let selectedOutput = null;
  const playerVideo = h('video', { controls: true, preload: 'metadata', playsinline: true });
  const playerCard = h('div', { class: 'card player-card empty-player' }, h('h2', {}, 'Output'), outputsEl);
  main.append(head, h('div', { class: 'job-layout' },
    h('div', { class: 'job-col' },
      playerCard, banner, hero, kickoffCard,
      h('div', { class: 'grid-2' },
        h('div', { class: 'card' }, h('h2', {}, 'Stages'), stagesEl),
        h('div', { class: 'card' }, h('h2', {}, 'Agents'), agentsEl)),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'PROGRESS_LOG.md'), h('span', { class: 'muted small' }, 'live, newest at the bottom')), logEl),
      h('div', { class: 'grid-2' },
        h('div', { class: 'card' }, h('h2', {}, 'Agent dialog'), dialogEl),
        h('div', { class: 'card' }, h('h2', {}, 'Voice assignments'), voicesEl))),
    h('div', { class: 'chat-col' }, chatResizer(), chat.el)));

  // ----- kickoff form -----
  let kickoffEditing = false;
  function renderKickoff() {
    const job = state.job; const k = job.kickoff || {};
    const kStage = job.stages.find((s) => s.key === 'kickoff');
    const done = kStage?.status === 'done';
    kickoffCard.replaceChildren();
    if (done && !kickoffEditing) {
      const style = styles.styles.find((s) => s.id === k.subtitleStyle);
      kickoffCard.append(
        h('div', { class: 'card-head' }, h('h2', {}, 'Kickoff'), h('button', { class: 'btn btn-sm', onclick: () => { kickoffEditing = true; renderKickoff(); }, 'data-icon': 'pencil' }, 'Edit')),
        h('div', { class: 'hero-info' },
          h('div', {}, h('b', {}, 'Target language'), `${langName(k.targetLanguage)} (${k.targetLanguage})`),
          h('div', {}, h('b', {}, 'Dubbing type'), { subtitle: 'Subtitle', voiceover: 'VoiceOver', both: 'Both' }[k.dubbingType] || '-'),
          h('div', {}, h('b', {}, 'Jargons'), k.useJargons ? k.jargonGroup : 'no'),
          h('div', {}, h('b', {}, 'On-screen text'), k.translateOnScreenText ? 'translate' : 'keep'),
          k.castingMode ? h('div', {}, h('b', {}, 'Casting'), k.castingMode) : null,
          h('div', {}, h('b', {}, 'Crop / trim'), [k.crop ? `crop ${Math.round(k.crop.w * 100)}% x ${Math.round(k.crop.h * 100)}% of the frame` : null,
            k.trim ? `trim ${fmtSec(k.trim.start)} to ${k.trim.end == null ? 'end' : fmtSec(k.trim.end)}` : null].filter(Boolean).join(', ') || 'no'),
          k.dubbingType && k.dubbingType !== 'subtitle' ? h('div', {}, h('b', {}, 'Original voices'), k.keepOriginalVoices === false ? 'off' : 'quietly in background') : null,
          k.dubbingType && k.dubbingType !== 'subtitle' ? h('div', {}, h('b', {}, 'Speaking emotions'), k.speakingEmotions === false ? 'off (plain voice)' : 'on') : null,
          k.subtitleStyle ? h('div', {}, h('b', {}, 'Subtitle style'), style?.name || k.subtitleStyle) : null));
      return;
    }
    // A new job's form starts from the answers of the last saved kickoff (any job); values a new job.json already holds
    // (default style, last language) are only fallbacks. A saved kickoff being edited keeps its own answers.
    const last = state.lastKickoff || {};
    const has = (o, key) => o[key] !== null && o[key] !== undefined && o[key] !== '';
    const pick = (key) => (done ? (has(k, key) ? k[key] : last[key]) : (has(last, key) ? last[key] : k[key]));
    const lastStyle = pick('subtitleStyle');
    const f = {
      targetLanguage: pick('targetLanguage') || state.lastTargetLanguage || '',
      dubbingType: pick('dubbingType') || '', useJargons: !!pick('useJargons'), jargonGroup: pick('jargonGroup') || '',
      castingMode: pick('castingMode') || 'auto',
      subtitleStyle: (styles.styles.some((s) => s.id === lastStyle) ? lastStyle : null) || styles.defaultStyle || '',
      translateOnScreenText: !!pick('translateOnScreenText'),
      keepOriginalVoices: pick('keepOriginalVoices') !== false,
      speakingEmotions: pick('speakingEmotions') !== false,
      // crop / trim belong to this one video: never taken from the last job
      crop: k.crop || null, trim: k.trim || null,
    };
    const cropOn = h('input', { type: 'checkbox', checked: !!(f.crop || f.trim) });
    const cropBody = h('div');
    const drawCrop = () => {
      cropBody.replaceChildren();
      if (!cropOn.checked) { f.crop = null; f.trim = null; return; }
      if (!state.sourceMedia) { cropBody.append(h('div', { class: 'notice plain small' }, 'The input is not a single video file, crop and trim are not available.')); return; }
      cropBody.append(cropTrimEditor(state.sourceMedia, f));
    };
    cropOn.onchange = drawCrop;
    drawCrop();
    const cropField = h('div', { class: 'field crop-field' }, h('span', { class: 'muted small', style: { fontWeight: 550 } }, 'Crop / trim the video'),
      h('label', { class: 'modal-check' }, cropOn, h('span', {}, 'Crop the frame (width and height) or cut the start and end')),
      h('span', { class: 'small muted' }, 'Drag the box on the video. The cropped copy is made in the background after saving (stage "Crop / trim source"); the original file is never changed.'),
      cropBody);
    const langSel = h('select', {}, h('option', { value: '' }, 'Choose...'), LANGUAGES.map(([c, n]) => h('option', { value: c, selected: c === f.targetLanguage }, `${n} (${c})`)));
    const seg = (opts, val, onPick) => {
      const el = h('div', { class: 'seg' });
      const draw = (v) => el.replaceChildren(...opts.map(([k2, label]) => h('button', { type: 'button', class: v === k2 ? 'on' : '', onclick: () => { onPick(k2); draw(k2); } }, label)));
      draw(val); return el;
    };
    const jargonWrap = h('div'); const castWrap = h('label', { class: 'field' }); const origWrap = h('div', { class: 'field' }); const emoWrap = h('div', { class: 'field' }); const styleWrap = h('label', { class: 'field' });
    const warn = h('div');
    const drawDeps = () => {
      // jargons
      jargonWrap.replaceChildren();
      if (f.useJargons) {
        const groups = jargons[f.targetLanguage] || [];
        if (!f.targetLanguage) jargonWrap.append(h('div', { class: 'muted small' }, 'Choose a target language first.'));
        else if (!groups.length) jargonWrap.append(h('div', { class: 'notice plain small' }, `No jargon groups for ${langName(f.targetLanguage)}. Add one on the Assets page.`));
        else {
          if (!groups.some((g) => g.value === f.jargonGroup)) f.jargonGroup = groups[0].value;
          const sel = h('select', { onchange: (e) => { f.jargonGroup = e.target.value; } },
            groups.map((g) => h('option', { value: g.value, selected: g.value === f.jargonGroup }, `${g.group} (${g.entries.length} entries)${g.description ? `: ${g.description}` : ''}`)));
          jargonWrap.append(h('label', { class: 'field' }, h('span', {}, 'Jargon group'), sel));
        }
      }
      const voice = f.dubbingType === 'voiceover' || f.dubbingType === 'both';
      const subs = f.dubbingType === 'subtitle' || f.dubbingType === 'both';
      castWrap.classList.toggle('hidden', !voice);
      castWrap.replaceChildren(h('span', {}, 'Casting mode'), seg([['auto', 'Auto'], ['manual', 'Manual']], f.castingMode, (v) => { f.castingMode = v; }),
        h('span', { class: 'small' }, f.castingMode === 'manual' ? 'The chef lists the speakers and asks you who voices whom.' : 'The chef assigns voices from the cast.'));
      origWrap.classList.toggle('hidden', !voice);
      const origCb = h('input', { type: 'checkbox', checked: f.keepOriginalVoices });
      origCb.onchange = () => { f.keepOriginalVoices = origCb.checked; };
      origWrap.replaceChildren(h('span', { class: 'muted small', style: { fontWeight: 550 } }, 'Original voices'),
        h('label', { class: 'modal-check' }, origCb, h('span', {}, 'Keep the original speakers quietly in the background')),
        h('span', { class: 'small muted' }, 'On: the original voices are heard softly under the dub (ducked). Off: only music, effects and the dubbed voices.'));
      emoWrap.classList.toggle('hidden', !voice);
      const emoCb = h('input', { type: 'checkbox', checked: f.speakingEmotions });
      emoCb.onchange = () => { f.speakingEmotions = emoCb.checked; };
      emoWrap.replaceChildren(h('span', { class: 'muted small', style: { fontWeight: 550 } }, 'Speaking emotions'),
        h('label', { class: 'modal-check' }, emoCb, h('span', {}, 'Speak with emotions (ElevenLabs v3 audio tags)')),
        h('span', { class: 'small muted' }, 'On: each line gets emotion and delivery tags ([excited], [sad], [whispers]...). Off: plain text, the voice as it is, no emotion added.'));
      styleWrap.classList.toggle('hidden', !subs);
      const styleSel = h('select', { onchange: (e) => { f.subtitleStyle = e.target.value; drawDeps(); } },
        styles.styles.map((s) => h('option', { value: s.id, selected: s.id === f.subtitleStyle }, s.name)));
      styleWrap.replaceChildren(h('span', {}, 'Subtitle style'), styleSel, h('a', { class: 'small', href: '#/styles' }, 'Edit styles'));
      warn.replaceChildren();
      const st = styles.styles.find((s) => s.id === f.subtitleStyle);
      if (subs && state.burnedIn?.detected && st) {
        warn.append(h('div', { class: 'notice plain' }, 'This video already has burned-in subtitles. They are blurred in the render and the new subtitles are placed on top.'));
      }
    };
    const jargonSeg = seg([['no', 'No'], ['yes', 'Yes']], f.useJargons ? 'yes' : 'no', (v) => { f.useJargons = v === 'yes'; drawDeps(); });
    const onscreenSeg = seg([['no', 'No'], ['yes', 'Yes']], f.translateOnScreenText ? 'yes' : 'no', (v) => { f.translateOnScreenText = v === 'yes'; });
    langSel.onchange = () => { f.targetLanguage = langSel.value; f.jargonGroup = ''; drawDeps(); };
    const typeSeg = seg([['subtitle', 'Subtitle'], ['voiceover', 'VoiceOver'], ['both', 'Both']], f.dubbingType, (v) => { f.dubbingType = v; drawDeps(); });
    const saveBtn = h('button', { class: 'btn btn-accent', 'data-icon': 'save' }, 'Save kickoff');
    saveBtn.onclick = async () => {
      if (!f.targetLanguage) return toast('Choose a target language', true);
      if (!f.dubbingType) return toast('Choose a dubbing type', true);
      if (f.useJargons && !f.jargonGroup) return toast('Choose a jargon group or set jargons to No', true);
      saveBtn.disabled = true;
      try {
        state = await api('POST', `/api/jobs/${encodeURIComponent(id)}/kickoff`, f);
        kickoffEditing = false; toast('Kickoff saved'); update(true);
      } catch (e) { toast(e.message, true); }
      saveBtn.disabled = false;
    };
    drawDeps();
    kickoffCard.append(
      h('div', { class: 'card-head' }, h('h2', {}, done ? 'Edit kickoff' : 'Kickoff questions'),
        done ? h('button', { class: 'btn btn-sm', onclick: () => { kickoffEditing = false; renderKickoff(); }, 'data-icon': 'x' }, 'Cancel') : null),
      h('div', { class: 'form-grid' },
        h('label', { class: 'field' }, h('span', {}, 'Target language'), langSel),
        h('div', { class: 'field' }, h('span', { class: 'muted small', style: { fontWeight: 550 } }, 'Dubbing type'), typeSeg),
        h('div', { class: 'field' }, h('span', { class: 'muted small', style: { fontWeight: 550 } }, 'Use jargons'), jargonSeg, jargonWrap),
        h('div', { class: 'field' }, h('span', { class: 'muted small', style: { fontWeight: 550 } }, 'Translate on-screen text'), onscreenSeg,
          h('span', { class: 'small muted' }, 'Titles and captions in the video (not the speech subtitles) are blurred and replaced with the translation. Watermarks and scene text stay.')),
        castWrap, origWrap, emoWrap, styleWrap, cropField),
      warn,
      h('div', { class: 'row', style: { marginTop: '14px' } }, saveBtn, h('span', { class: 'muted small' }, 'Saved with dubbai.mjs kickoff, then the kickoff stage is marked done.')));
  }

  // ----- updaters -----
  const prev = {};
  const changed = (key, val) => { const s = JSON.stringify(val); if (prev[key] === s) return false; prev[key] = s; return true; };

  function update(force = false) {
    const job = state.job;
    if (changed('status', job.status) || force) statusSlot.replaceChildren(chip(job.status));
    pct.replaceChildren(String(job.progress?.percent ?? 0), h('small', {}, '%'));
    bigBar.style.width = `${job.progress?.percent ?? 0}%`;
    const cs = job.stages.find((s) => s.key === job.progress?.currentStage);
    curStage.textContent = cs ? cs.title : (job.status === 'done' ? 'Finished' : '-');
    eta.textContent = job.progress?.eta || '-';
    updated.textContent = ago(job.updatedAt);

    // started: any pipeline stage after kickoff has begun (the job status can stay "kickoff" while agents work)
    // (crop belongs to kickoff: a done crop stage does not mean the pipeline started)
    const started = job.stages.some((s) => !['kickoff', 'crop'].includes(s.key) && s.status && !['pending', 'skipped'].includes(s.status))
      || state.outputs.length > 0 || state.hasProps;
    const chefBusy = chat.running || startRequested;
    if (changed('banner', [job.status, job.kickoff, state.hasProps, job.stages.find((s) => s.key === 'kickoff')?.status, job.stages.find((s) => s.key === 'crop')?.status, started, chefBusy]) || force) {
      banner.replaceChildren();
      const kDone = job.stages.find((s) => s.key === 'kickoff')?.status === 'done';
      const canStart = (job.status === 'kickoff' && !started) || job.status === 'paused' || job.status === 'failed';
      const cropStage = job.stages.find((s) => s.key === 'crop');
      if (!kDone) banner.append(h('div', { class: 'notice' }, 'Answer the kickoff questions below, then tell the chef to start.'));
      else if (cropStage && ['pending', 'running'].includes(cropStage.status)) banner.append(h('div', { class: 'notice' }, 'Cropping / trimming the video in the background. The start button appears when it is done.'));
      else if (cropStage?.status === 'failed') banner.append(h('div', { class: 'notice' }, `Crop / trim failed: ${cropStage.note || 'see PROGRESS_LOG.md'}. Edit the kickoff to try again, or ask the chef.`));
      else if (job.status === 'waiting_user') banner.append(h('div', { class: 'notice' }, 'The chef is waiting for your answer. Check the chat.'));
      else if (canStart && !chefBusy) {
        banner.append(h('div', { class: 'notice row between' }, h('span', {}, job.status === 'failed' ? 'This job failed. Ask the chef to look at the log and continue.' : 'Kickoff is done. Start or continue the pipeline with the chef.'),
          h('button', { class: 'btn btn-sm btn-accent', onclick: () => {
            startRequested = true; banner.replaceChildren(); prev.banner = null;
            chat.send('Kickoff is done in the GUI. Start (or continue) the pipeline for this job.');
          }, 'data-icon': 'play' }, 'Start with chef')));
      }
    }
    updateRemotionBtn(started);
    if (changed('kickoff', [job.kickoff, job.stages.find((s) => s.key === 'kickoff')?.status]) || force) { if (!kickoffEditing) renderKickoff(); }

    if (changed('stages', job.stages)) {
      stagesEl.replaceChildren(...job.stages.map((s, i) => h('div', { class: `stage ${s.status}` },
        h('span', { class: 'num' }, s.status === 'done' ? '✓' : String(i + 1)),
        h('div', {}, h('div', { class: 'st-title' }, s.title), h('div', { class: 'st-note' }, [s.agent, s.note].filter(Boolean).join('  ·  '))),
        chip(s.status))));
    }
    if (changed('agents', job.agents)) {
      agentsEl.replaceChildren(job.agents?.length
        ? h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Agent', 'Model', 'Status', 'Task'].map((t) => h('th', {}, t)))),
          h('tbody', {}, job.agents.map((a) => h('tr', {}, h('td', {}, h('b', {}, a.name)), h('td', { class: 'mono small' }, a.model || '-'), h('td', {}, chip(a.status)),
            h('td', {}, a.task || '', h('div', { class: 'muted small' }, ago(a.updatedAt))))))))
        : h('div', { class: 'empty' }, 'No agent activity yet.'));
    }
    if (changed('log', state.log)) {
      const stick = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40 || !logEl.childElementCount;
      logEl.replaceChildren(...state.log.map((l) => {
        const m = /^(\d{4}-\d{2}-\d{2}_\d{2}:\d{2}:\d{2}): \[([^\]]+)\] (.*)$/.exec(l);
        return m ? h('div', {}, h('span', { class: 'ts' }, m[1]), ' ', h('span', { class: 'ag' }, `[${m[2]}]`), ' ', m[3]) : h('div', { class: 'hd' }, l);
      }));
      if (stick) logEl.scrollTop = logEl.scrollHeight;
    }
    if (changed('dialog', state.messages)) {
      dialogEl.replaceChildren(...(state.messages.length ? state.messages.map((m) => h('div', { class: 'dmsg' },
        h('div', { class: 'who' }, h('b', {}, m.from), ' to ', h('b', {}, m.to), '  ·  ', fmtTime(m.ts)), h('div', {}, m.text)))
        : [h('div', { class: 'empty' }, 'No agent messages yet.')]));
      dialogEl.scrollTop = dialogEl.scrollHeight;
    }
    if (changed('voices', [state.voiceAssignments, state.voiceXlsx])) {
      const va = state.voiceAssignments;
      voicesEl.replaceChildren(va?.assignments?.length
        ? h('div', { class: 'stack' },
          h('div', { class: 'row between' }, h('span', { class: 'muted small' }, `mode: ${va.mode || '-'}`), state.voiceXlsx ? h('a', { class: 'btn btn-sm', href: `${state.voiceXlsx}?download=1`, 'data-icon': 'sheet' }, 'Download .xlsx') : null),
          h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Speaker', 'Voice', 'Gender / age', 'Reason', 'Confirmed'].map((t) => h('th', {}, t)))),
            h('tbody', {}, va.assignments.map((a) => h('tr', {},
              h('td', {}, h('b', {}, a.speaker), h('div', { class: 'muted small' }, a.label || '')),
              h('td', {}, a.voiceName || '-', h('div', { class: 'muted small mono' }, a.voiceId || '')),
              h('td', {}, [a.gender, a.ageRange].filter(Boolean).join(', ')),
              h('td', { class: 'small' }, a.reason || ''),
              h('td', {}, a.confirmedByUser ? 'yes' : 'no')))))))
        : h('div', { class: 'empty' }, 'No voice assignments yet (voices/voice_assignments.json).'));
    }
    if (changed('outputs', [state.outputs, job.final])) renderOutputs();
  }

  // Open in Remotion: hidden until the job has started; loading + disabled until the studio can open
  // (render/props.json exists) and while the studio is starting.
  function updateRemotionBtn(started) {
    const r = state.remotion || {};
    const booting = remotionStarting || (r.running && r.jobId === id && !r.ready);
    const waiting = !state.hasProps;
    remotionBtn.classList.toggle('hidden', !started);
    remotionBtn.disabled = booting || waiting;
    remotionBtn.classList.toggle('loading', booting || waiting);
    remotionBtn.classList.toggle('spin', booting || waiting);
    remotionBtn.dataset.icon = booting || waiting ? 'loader' : 'film';
    remotionBtn.textContent = booting ? 'Starting Remotion...' : waiting ? 'Preparing Remotion...' : 'Open in Remotion';
    remotionBtn.title = waiting ? 'Available after the render stage creates render/props.json' : booting ? 'Remotion Studio is starting' : 'Open this job in Remotion Studio';
  }

  // Drag handle on the chat's left edge. Width is shared by all jobs and remembered per browser.
  function chatResizer() {
    const MIN = 320; const MAIN_MIN = 420; const DEF = 400;
    const root = document.documentElement;
    const layoutWidth = () => main.querySelector('.job-layout')?.getBoundingClientRect().width || window.innerWidth;
    const clamp = (w) => Math.round(Math.max(MIN, Math.min(w, layoutWidth() - MAIN_MIN - 18)));
    const apply = (w, save = true) => { root.style.setProperty('--chat-w', `${w}px`); if (save) store.set('dubbai.chatWidth', String(w)); };
    const saved = Number(store.get('dubbai.chatWidth'));
    if (saved > 0) apply(saved, false);
    const handle = h('button', { class: 'chat-resize', type: 'button', 'data-icon': 'grip', title: 'Drag to resize the chat (double click: reset)', 'aria-label': 'Resize chat' });
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('dragging'); document.body.classList.add('resizing-chat');
      const right = main.querySelector('.job-layout').getBoundingClientRect().right;
      const move = (ev) => apply(clamp(right - ev.clientX), false);
      const up = () => {
        handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
        handle.classList.remove('dragging'); document.body.classList.remove('resizing-chat');
        apply(clamp(parseFloat(getComputedStyle(root).getPropertyValue('--chat-w')) || DEF));
      };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
    });
    handle.addEventListener('dblclick', () => apply(DEF));
    handle.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const cur = parseFloat(getComputedStyle(root).getPropertyValue('--chat-w')) || DEF;
      apply(clamp(cur + (e.key === 'ArrowLeft' ? 40 : -40)));
    });
    return handle;
  }

  // ---------- output player: one sticky player on top, versions as tabs ----------
  function renderOutputs() {
    if (!state.outputs.length) {
      playerCard.classList.add('empty-player');
      selectedOutput = null;
      outputsEl.replaceChildren(h('div', { class: 'empty' }, `No renders yet. Versions appear here as output/${id}/vN.mp4.`));
      return;
    }
    playerCard.classList.remove('empty-player');
    const files = state.outputs.map((o) => o.file);
    if (!selectedOutput || !files.includes(selectedOutput)) {
      selectedOutput = files.includes('final.mp4') ? 'final.mp4' : state.outputs[state.outputs.length - 1].file;
    }
    const o = state.outputs.find((x) => x.file === selectedOutput);
    const src = `${o.url}?t=${encodeURIComponent(o.mtime)}`;
    // keep the same <video> element so polling never interrupts playback; only swap src when the version changes
    if (playerVideo.dataset.src !== src) { playerVideo.dataset.src = src; playerVideo.src = src; }
    const approved = state.job.final === o.file;
    const tabs = h('div', { class: 'ver-tabs' }, state.outputs.map((x) =>
      h('button', { class: `ver-tab${x.file === selectedOutput ? ' on' : ''}${x.isFinal ? ' final' : ''}`, onclick: () => { selectedOutput = x.file; renderOutputs(); } },
        x.file.replace(/\.mp4$/, ''), state.job.final === x.file ? h('span', { class: 'ver-dot', title: 'approved' }) : null)));
    const meta = h('div', { class: 'row player-meta' },
      h('b', {}, o.file), o.isFinal ? h('span', { class: 'badge' }, 'final') : null, approved ? h('span', { class: 'badge light' }, 'approved') : null,
      o.blurCheck ? h('span', { class: `badge blur-${o.blurCheck.status}`, title: `blur check ${o.blurCheck.status}: ${o.blurCheck.holes} hole(s), ${o.blurCheck.dismissed} dismissed` }, `blur ${o.blurCheck.status}`) : null,
      h('span', { class: 'muted small' }, `${fmtBytes(o.size)}  ·  ${fmtTime(o.mtime)}`), o.notes ? h('span', { class: 'small' }, o.notes) : null);
    const actions = h('div', { class: 'row' },
      h('a', { class: 'btn btn-sm', href: `${o.url}?download=1`, 'data-icon': 'download' }, 'Download'),
      o.isFinal ? null : h('button', { class: `btn btn-sm${approved ? '' : ' btn-accent'}`, onclick: () => finalize(o.file), 'data-icon': 'check-circle' }, approved ? 'Approve again' : 'Approve as final'));
    outputsEl.replaceChildren(
      h('div', { class: 'row between player-head' }, tabs, actions),
      playerVideo,
      meta);
  }

  async function finalize(file) {
    if (!confirm(`Approve ${file} as the final version? It is copied to final.mp4 and the job is marked done.`)) return;
    try { state = await api('POST', `/api/jobs/${encodeURIComponent(id)}/finalize`, { file }); toast(`${file} approved as final`); update(true); refreshJobs(); }
    catch (e) { toast(e.message, true); }
  }

  async function openRemotion() {
    if (!state.hasProps) return toast('This job has no render/props.json yet. The render stage creates it; ask the chef to prepare the render first.', true);
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.document.write('<body style="background:#f2f2f2;color:#2d3142;font:16px sans-serif;padding:40px">Starting Remotion Studio...</body>');
    remotionStarting = true; update();
    try {
      const r = await api('POST', '/api/remotion', { jobId: id });
      if (tab) tab.location.href = r.url; else window.open(r.url, '_blank');
    } catch (e) {
      if (tab) tab.close();
      toast(e.message, true);
    }
    remotionStarting = false; update();
  }

  async function poll() {
    if (destroyed) return;
    try { state = await api('GET', `/api/jobs/${encodeURIComponent(id)}`); update(); } catch { /* keep last state */ }
  }
  update(true);
  const timer = setInterval(poll, 2000);
  return () => { destroyed = true; clearInterval(timer); chat.destroy(); };
}

// expose for debugging in the console
window.dubbai = { refreshJobs, esc };
