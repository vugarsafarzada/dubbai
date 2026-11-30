// Assets page: voice cast (assets/voice-cast/cast.json) and jargon dictionaries (assets/jargons/<lang>/<group>.json).
import { h, api, toast, fmtTime, langName, LANGUAGES } from './lib.js';

export async function renderAssetsPage(main) {
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div');
  main.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Assets'), h('div', { class: 'sub' }, 'Reusable things shared by all jobs.'))),
    tabsEl, body);
  let tab = (/tab=(\w+)/.exec(location.hash) || [])[1] || 'cast';
  const draw = () => {
    tabsEl.replaceChildren(
      h('button', { class: tab === 'cast' ? 'on' : '', onclick: () => { tab = 'cast'; draw(); }, 'data-icon': 'mic' }, 'Voice cast'),
      h('button', { class: tab === 'jargons' ? 'on' : '', onclick: () => { tab = 'jargons'; draw(); }, 'data-icon': 'book' }, 'Jargons'));
    body.replaceChildren();
    (tab === 'cast' ? renderCast(body) : renderJargons(body)).catch((e) => body.replaceChildren(h('div', { class: 'notice' }, e.message)));
  };
  draw();
}

// ---------- voice cast ----------
// The cast schema is owned by the voice agents. This editor is generic: it finds the list of voices
// (top-level array or the first array of objects, preferring "voices") and edits it as a table.
function findList(cast) {
  if (Array.isArray(cast)) return { key: null, list: cast };
  if (cast && typeof cast === 'object') {
    if (Array.isArray(cast.voices)) return { key: 'voices', list: cast.voices };
    for (const [k, v] of Object.entries(cast)) if (Array.isArray(v) && v.every((x) => x && typeof x === 'object')) return { key: k, list: v };
  }
  return null;
}

async function renderCast(body) {
  const d = await api('GET', '/api/cast');
  if (!d.exists) {
    body.append(h('div', { class: 'card stack' },
      h('h2', {}, 'Voice cast'),
      h('div', { class: 'notice plain' }, `${d.path} does not exist yet. The voice director creates it with the ElevenLabs voices you like. You can also start an empty one here.`),
      h('div', {}, h('button', { class: 'btn btn-accent', onclick: async () => {
        try { await api('PUT', '/api/cast', { voices: [] }); toast('Created empty cast'); body.replaceChildren(); renderCast(body); } catch (e) { toast(e.message, true); }
      }, 'data-icon': 'file-plus' }, 'Create empty cast.json'))));
    return;
  }
  let cast = d.cast;
  if (cast === null) {
    body.append(h('div', { class: 'notice' }, `${d.path} exists but is not valid JSON. Fix it in the Raw JSON editor below or by hand.`));
    cast = {};
  }
  let mode = 'table';
  const wrap = h('div');
  const drawCast = () => {
    wrap.replaceChildren();
    const found = findList(cast);
    const modeSeg = h('div', { class: 'seg' },
      h('button', { class: mode === 'table' ? 'on' : '', onclick: () => { mode = 'table'; drawCast(); }, 'data-icon': 'table' }, 'Table'),
      h('button', { class: mode === 'raw' ? 'on' : '', onclick: () => { mode = 'raw'; drawCast(); }, 'data-icon': 'code' }, 'Raw JSON'));
    const head = h('div', { class: 'card-head' }, h('div', {}, h('h2', {}, 'Voice cast'), h('div', { class: 'muted small mono' }, d.path)), modeSeg);
    if (mode === 'raw' || !found) {
      const ta = h('textarea', { rows: 24, class: 'mono', style: { width: '100%' } }, JSON.stringify(cast, null, 2));
      wrap.append(h('div', { class: 'card stack' }, head,
        !found && mode === 'table' ? h('div', { class: 'notice plain small' }, 'No list of voices found in this file, showing raw JSON.') : null,
        ta, h('div', {}, h('button', { class: 'btn btn-accent', onclick: async () => {
          let parsed; try { parsed = JSON.parse(ta.value); } catch (e) { return toast(`Invalid JSON: ${e.message}`, true); }
          try { await api('PUT', '/api/cast', parsed); cast = parsed; toast('Cast saved'); drawCast(); } catch (e) { toast(e.message, true); }
        } }, 'Save'))));
      return;
    }
    const list = found.list;
    const isScalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
    const cols = [];
    for (const row of list) for (const [k, v] of Object.entries(row)) if (!cols.includes(k) && (isScalar(v) || v === undefined)) cols.push(k);
    if (!cols.length) cols.push('name', 'voiceId', 'gender', 'ageRange', 'description');
    const complex = [...new Set(list.flatMap((r) => Object.entries(r).filter(([, v]) => !isScalar(v)).map(([k]) => k)))];
    const cell = (row, k) => {
      const v = row[k];
      if (typeof v === 'boolean') {
        const cb = h('input', { type: 'checkbox', checked: v }); cb.onchange = () => { row[k] = cb.checked; }; return cb;
      }
      const inp = h('input', { type: 'text', value: v ?? '' });
      inp.oninput = () => { row[k] = typeof v === 'number' && inp.value.trim() !== '' && !isNaN(Number(inp.value)) ? Number(inp.value) : inp.value; };
      return inp;
    };
    const table = h('table', {},
      h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c)), complex.length ? h('th', {}, 'other') : null, h('th', {}))),
      h('tbody', {}, list.map((row, i) => h('tr', {},
        cols.map((c) => h('td', {}, cell(row, c))),
        complex.length ? h('td', { class: 'muted small mono' }, complex.filter((k) => row[k] !== undefined).map((k) => `${k}: ${JSON.stringify(row[k]).slice(0, 60)}`).join(' | ')) : null,
        h('td', {}, h('button', { class: 'btn btn-sm btn-danger', onclick: () => { if (confirm('Remove this voice from the cast?')) { list.splice(i, 1); drawCast(); } }, 'data-icon': 'trash' }, 'Remove'))))));
    const addCol = h('input', { type: 'text', placeholder: 'new column', style: { width: '140px' } });
    wrap.append(h('div', { class: 'card stack' }, head,
      h('div', { class: 'muted small' }, `${list.length} voice${list.length === 1 ? '' : 's'} in "${found.key ?? '(root list)'}". Only these voices may be used for dubbing.`),
      h('div', { class: 'table-wrap' }, table),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => { list.push(Object.fromEntries(cols.map((c) => [c, '']))); drawCast(); }, 'data-icon': 'plus' }, 'Add voice'),
        addCol, h('button', { class: 'btn btn-sm', onclick: () => { const c = addCol.value.trim(); if (!c) return; list.forEach((r) => { if (!(c in r)) r[c] = ''; }); if (!list.length) cols.push(c); drawCast(); }, 'data-icon': 'columns' }, 'Add column'),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn btn-accent', onclick: async () => {
          try { await api('PUT', '/api/cast', cast); toast('Cast saved'); } catch (e) { toast(e.message, true); }
        }, 'data-icon': 'save' }, 'Save cast'))));
  };
  body.append(wrap);
  drawCast();
}

// ---------- jargons ----------
async function renderJargons(body) {
  let all = await api('GET', '/api/jargons');
  let lang = Object.keys(all).find((l) => all[l].length) || Object.keys(all)[0] || 'az';
  let groupName = null;
  let draft = null; let dirty = false;

  const langsEl = h('div', { class: 'lang-pills' });
  const groupsEl = h('div', { class: 'style-list' });
  const editorEl = h('div');
  body.append(h('div', { class: 'stack' },
    h('div', { class: 'card stack' },
      h('div', { class: 'muted small' }, 'Groups never mix: one file per language and group, for example az/baku-street. A group is only used when chosen at kickoff.'),
      langsEl),
    h('div', { class: 'jargon-layout' }, h('div', { class: 'stack' }, groupsEl), editorEl)));

  const okToLeave = () => !dirty || confirm('Discard unsaved jargon changes?');
  function drawLangs() {
    const codes = [...new Set([...Object.keys(all), ...LANGUAGES.map(([c]) => c)])];
    langsEl.replaceChildren(...codes.map((c) => h('button', { class: `pill${c === lang ? ' on' : ''}`, onclick: () => { if (!okToLeave()) return; lang = c; groupName = null; draft = null; dirty = false; drawAll(); } },
      `${langName(c)} (${c})${all[c]?.length ? `  ${all[c].length}` : ''}`)));
  }
  function drawGroups() {
    const groups = all[lang] || [];
    const nameIn = h('input', { type: 'text', placeholder: 'group-name (kebab-case)' });
    const descIn = h('input', { type: 'text', placeholder: 'description (optional)' });
    groupsEl.replaceChildren(
      ...(groups.length ? groups.map((g) => h('div', { class: `style-item${g.group === groupName ? ' active' : ''}`, onclick: () => { if (!okToLeave()) return; groupName = g.group; draft = JSON.parse(JSON.stringify(g)); dirty = false; drawAll(); } },
        h('div', { class: 'nm' }, g.group), h('div', { class: 'muted small' }, `${g.entries.length} ${g.entries.length === 1 ? 'entry' : 'entries'}`), g.description ? h('div', { class: 'muted small' }, g.description) : null))
        : [h('div', { class: 'empty' }, `No groups for ${langName(lang)} yet.`)]),
      h('div', { class: 'card stack', style: { padding: '12px' } }, h('h3', {}, 'New group'), nameIn, descIn,
        h('button', { class: 'btn', onclick: async () => {
          const name = nameIn.value.trim().toLowerCase();
          if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return toast('Group name must be kebab-case, for example baku-street', true);
          if (groups.some((g) => g.group === name)) return toast('This group already exists', true);
          if (!okToLeave()) return;
          try {
            await api('PUT', `/api/jargons/${lang}/${name}`, { description: descIn.value.trim(), entries: [] });
            all = await api('GET', '/api/jargons'); groupName = name; draft = JSON.parse(JSON.stringify(all[lang].find((g) => g.group === name))); dirty = false;
            toast(`Created assets/jargons/${lang}/${name}.json`); drawAll();
          } catch (e) { toast(e.message, true); }
        }, 'data-icon': 'folder-plus' }, 'Create group')));
  }
  function drawEditor() {
    if (!draft) { editorEl.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'empty' }, 'Select a group to view and edit its entries.'))); return; }
    const mark = () => { dirty = true; saveBtn.textContent = 'Save changes'; saveBtn.classList.add('btn-accent'); };
    const desc = h('input', { type: 'text', value: draft.description || '', class: 'grow' });
    desc.oninput = () => { draft.description = desc.value; mark(); };
    const saveBtn = h('button', { class: `btn${dirty ? ' btn-accent' : ''}`, 'data-icon': 'save' }, dirty ? 'Save changes' : 'Saved');
    saveBtn.onclick = async () => {
      try {
        await api('PUT', `/api/jargons/${lang}/${draft.group}`, { description: draft.description, entries: draft.entries });
        all = await api('GET', '/api/jargons'); draft = JSON.parse(JSON.stringify(all[lang].find((g) => g.group === draft.group))); dirty = false;
        toast(`Saved assets/jargons/${lang}/${draft.group}.json`); drawAll();
      } catch (e) { toast(e.message, true); }
    };
    const inp = (e, k, ph) => { const i = h('input', { type: 'text', value: e[k] || '', placeholder: ph }); i.oninput = () => { e[k] = i.value; mark(); }; return i; };
    const src = h('input', { type: 'text', placeholder: 'normal word, e.g. qardaş' });
    const jar = h('input', { type: 'text', placeholder: 'jargon, e.g. brat' });
    const note = h('input', { type: 'text', placeholder: 'note (optional)' });
    const add = () => {
      if (!src.value.trim() || !jar.value.trim()) return toast('Fill both the word and the jargon', true);
      draft.entries.push({ source: src.value.trim(), jargon: jar.value.trim(), note: note.value.trim(), addedAt: new Date().toISOString(), sourceJob: null });
      mark(); drawEditor(); saveBtn.focus();
    };
    [src, jar, note].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); }));
    editorEl.replaceChildren(h('div', { class: 'card stack' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', {}, `${lang}/${draft.group}`), h('div', { class: 'muted small mono' }, `assets/jargons/${lang}/${draft.group}.json`)), saveBtn),
      h('label', { class: 'field' }, h('span', {}, 'Description'), desc),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Word', 'Jargon', 'Note', 'Added', 'From job', ''].map((t) => h('th', {}, t)))),
        h('tbody', {},
          draft.entries.map((e, i) => h('tr', {},
            h('td', {}, inp(e, 'source')), h('td', {}, inp(e, 'jargon')), h('td', {}, inp(e, 'note')),
            h('td', { class: 'muted small' }, fmtTime(e.addedAt)), h('td', { class: 'muted small mono' }, e.sourceJob || '-'),
            h('td', {}, h('button', { class: 'btn btn-sm btn-danger', onclick: () => { draft.entries.splice(i, 1); mark(); drawEditor(); }, 'data-icon': 'trash' }, 'Remove')))),
          h('tr', {}, h('td', {}, src), h('td', {}, jar), h('td', {}, note), h('td', {}), h('td', {}), h('td', {}, h('button', { class: 'btn btn-sm', onclick: add, 'data-icon': 'plus' }, 'Add')))))),
      draft.entries.length ? null : h('div', { class: 'empty' }, 'No entries yet. Add the first one in the last row.')));
  }
  function drawAll() {
    if (!draft && all[lang]?.length) { groupName = all[lang][0].group; draft = JSON.parse(JSON.stringify(all[lang][0])); }
    drawLangs(); drawGroups(); drawEditor();
  }
  drawAll();
}
