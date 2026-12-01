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
        h('div', { class: 'row' }, urlInput, dlBtn), dlLog),
      h('div', { class: 'card stack' }, h('h2', {}, 'Use a file already in input/'), listEl)));
}

// ---------- job view ----------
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
          k.dubbingType && k.dubbingType !== 'subtitle' ? h('div', {}, h('b', {}, 'Original voices'), k.keepOriginalVoices === false ? 'off' : 'quietly in background') : null,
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
    };
    const langSel = h('select', {}, h('option', { value: '' }, 'Choose...'), LANGUAGES.map(([c, n]) => h('option', { value: c, selected: c === f.targetLanguage }, `${n} (${c})`)));
    const seg = (opts, val, onPick) => {
      const el = h('div', { class: 'seg' });
      const draw = (v) => el.replaceChildren(...opts.map(([k2, label]) => h('button', { type: 'button', class: v === k2 ? 'on' : '', onclick: () => { onPick(k2); draw(k2); } }, label)));
      draw(val); return el;
    };
    const jargonWrap = h('div'); const castWrap = h('label', { class: 'field' }); const origWrap = h('div', { class: 'field' }); const styleWrap = h('label', { class: 'field' });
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
        castWrap, origWrap, styleWrap),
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
    const started = job.stages.some((s) => s.key !== 'kickoff' && s.status && !['pending', 'skipped'].includes(s.status))
      || state.outputs.length > 0 || state.hasProps;
    const chefBusy = chat.running || startRequested;
    if (changed('banner', [job.status, job.kickoff, state.hasProps, job.stages.find((s) => s.key === 'kickoff')?.status, started, chefBusy]) || force) {
      banner.replaceChildren();
      const kDone = job.stages.find((s) => s.key === 'kickoff')?.status === 'done';
      const canStart = (job.status === 'kickoff' && !started) || job.status === 'paused' || job.status === 'failed';
      if (!kDone) banner.append(h('div', { class: 'notice' }, 'Answer the kickoff questions below, then tell the chef to start.'));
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
