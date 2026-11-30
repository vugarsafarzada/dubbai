// Subtitle styles page: list, edit every schema field, live 16:9 preview with a fake burned-in subtitle.
import { h, api, toast } from './lib.js';

const SAMPLE_CHARS = 'Salam brat! Əə Ğğ İı Öö Şş Üü Çç';
const DEFAULT_TEXT = 'Salam brat! Bu gün şəhərə gedək, çay içək?';
// Fake burned-in subtitle region (normalized like subtitles/burned_in_region.json)
const BURNED = { x: 0.12, y: 0.79, w: 0.76, h: 0.12 };

const TEMPLATE = {
  id: '', name: 'New style', description: '', fontFamily: 'Inter', fontSource: 'google', fontWeight: 700, fontSizePct: 4.6, lineHeight: 1.25,
  textTransform: 'none', color: '#fffcf2',
  stroke: { enabled: false, color: '#000000', widthPx: 0 },
  shadow: { enabled: false, color: '#000000', blurPx: 0, offsetYPx: 0 },
  background: { enabled: true, color: '#252422', opacity: 1, paddingXPct: 1.6, paddingYPct: 0.8, radiusPx: 10 },
  position: { anchor: 'bottom', marginPct: 7, maxWidthPct: 86, align: 'center' },
  maxLines: 2, canCoverBurnedIn: true,
};

const clone = (o) => JSON.parse(JSON.stringify(o));
function normalize(s) {
  const out = { ...clone(TEMPLATE), ...clone(s) };
  for (const k of ['stroke', 'shadow', 'background', 'position']) out[k] = { ...TEMPLATE[k], ...(s[k] || {}) };
  return out;
}
const canCover = (s) => !!(s.background?.enabled && Number(s.background.opacity) >= 0.95);
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
function setPath(o, p, v) { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => (a[k] ??= {}), o)[last] = v; }

function hexToRgba(hex, a) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex || 'transparent';
  let x = m[1]; if (x.length === 3) x = x.split('').map((c) => c + c).join('');
  const n = parseInt(x, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// ---------- font loading ----------
const loadedFonts = new Set();
function loadGoogleFont(family, weight, onLoad) {
  const key = `g:${family}:${weight}`;
  if (loadedFonts.has(key)) return;
  loadedFonts.add(key);
  const fam = encodeURIComponent(family).replace(/%20/g, '+');
  const link = h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${fam}:wght@${weight}&display=swap` });
  link.onload = () => document.fonts.load(`${weight} 20px "${family}"`, SAMPLE_CHARS).then(onLoad, onLoad);
  link.onerror = () => { // weight not available for this family: load the default weight instead
    link.remove();
    const fb = h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${fam}&display=swap` });
    fb.onload = () => document.fonts.load(`20px "${family}"`, SAMPLE_CHARS).then(onLoad, onLoad);
    document.head.append(fb);
  };
  document.head.append(link);
}
function loadLocalFont(family, file, onLoad) {
  const key = `l:${family}:${file}`;
  if (loadedFonts.has(key)) return;
  loadedFonts.add(key);
  const ff = new FontFace(family, `url(/media/assets/fonts/${encodeURIComponent(file)})`);
  ff.load().then((f) => { document.fonts.add(f); onLoad(); }, () => toast(`Could not load font file ${file}`, true));
}
function ensureFont(s, onLoad) {
  if (s.fontSource === 'local' && s.fontFile) loadLocalFont(s.fontFamily || s.fontFile, s.fontFile, onLoad);
  else if (s.fontFamily) loadGoogleFont(s.fontFamily, s.fontWeight || 400, onLoad);
}
let pickerFontsLoaded = false;
function loadPickerFonts(google) {
  if (pickerFontsLoaded) return;
  pickerFontsLoaded = true;
  const fams = google.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}`).join('&');
  document.head.append(h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?${fams}&text=${encodeURIComponent(SAMPLE_CHARS)}&display=swap` }));
}

// ---------- preview renderer (shared contract with Remotion: sizes relative to video height, px values at 1080p) ----------
export function renderPreview(frame, s, { text, burned }) {
  const W = frame.clientWidth; const H = W * 9 / 16; const k = H / 1080;
  frame.querySelectorAll('.burned, .cover, .sub-pos, .warnlabel').forEach((e) => e.remove());
  const cover = canCover(s);
  if (burned) {
    frame.append(h('div', { class: 'burned', style: {
      left: `${BURNED.x * W}px`, top: `${BURNED.y * H}px`, width: `${BURNED.w * W}px`, height: `${BURNED.h * H}px`,
      fontSize: `${H * 0.045}px`, WebkitTextStroke: `${Math.max(1, 5 * k)}px #000`,
    } }, 'Original burned-in subtitle text'));
  }
  const box = h('div', { class: 'sub-box', style: {
    fontFamily: `"${s.fontFamily}", sans-serif`, fontWeight: String(s.fontWeight), fontSize: `${(s.fontSizePct / 100) * H}px`,
    lineHeight: String(s.lineHeight), textTransform: s.textTransform, color: s.color, textAlign: s.position.align,
  } }, text);
  if (s.stroke.enabled && s.stroke.widthPx > 0) {
    box.style.webkitTextStroke = `${s.stroke.widthPx * 2 * k}px ${s.stroke.color}`;
    box.style.paintOrder = 'stroke fill';
  }
  if (s.shadow.enabled) box.style.textShadow = `0 ${s.shadow.offsetYPx * k}px ${s.shadow.blurPx * k}px ${s.shadow.color}`;
  if (s.background.enabled) {
    box.style.background = hexToRgba(s.background.color, s.background.opacity);
    box.style.padding = `${(s.background.paddingYPct / 100) * H}px ${(s.background.paddingXPct / 100) * W}px`;
    box.style.borderRadius = `${s.background.radiusPx * k}px`;
  }
  const justify = { left: 'flex-start', right: 'flex-end', center: 'center' }[s.position.align] || 'center';
  let pos;
  if (burned && cover) {
    // Cover the detected region (padded 2% each side) for the whole video, center the new text inside the region.
    frame.append(h('div', { class: 'cover', style: {
      left: `${(BURNED.x - 0.02) * W}px`, top: `${(BURNED.y - 0.02) * H}px`, width: `${(BURNED.w + 0.04) * W}px`, height: `${(BURNED.h + 0.04) * H}px`,
      background: hexToRgba(s.background.color, s.background.opacity), borderRadius: `${s.background.radiusPx * k}px`,
    } }));
    pos = h('div', { class: 'sub-pos', style: {
      left: `${BURNED.x * W}px`, top: `${BURNED.y * H}px`, width: `${BURNED.w * W}px`, height: `${BURNED.h * H}px`, alignItems: 'center', justifyContent: 'center',
    } }, box);
  } else {
    const st = { left: `${((100 - s.position.maxWidthPct) / 2 / 100) * W}px`, width: `${(s.position.maxWidthPct / 100) * W}px`, justifyContent: justify };
    st[s.position.anchor === 'top' ? 'top' : 'bottom'] = `${(s.position.marginPct / 100) * H}px`;
    pos = h('div', { class: 'sub-pos', style: st }, box);
  }
  frame.append(pos);
  if (burned && !cover) {
    frame.append(h('div', { class: 'warnlabel badge', style: { position: 'absolute', top: '8px', right: '10px' } }, 'Cannot cover burned-in'));
  }
  // line count check
  const lh = parseFloat(getComputedStyle(box).lineHeight) || (s.fontSizePct / 100) * H * s.lineHeight;
  const padY = s.background.enabled ? 2 * (s.background.paddingYPct / 100) * H : 0;
  return Math.max(1, Math.round((box.getBoundingClientRect().height - padY) / lh));
}

// ---------- page ----------
export async function renderStylesPage(main) {
  let { styles, defaultStyle } = await api('GET', '/api/styles');
  const fonts = await api('GET', '/api/fonts');
  loadPickerFonts(fonts.google);
  let cur = null; let isNew = false; let dirty = false;
  let previewText = DEFAULT_TEXT; let showBurned = false;

  const listEl = h('div', { class: 'style-list' });
  const editor = h('div', { class: 'stack' });
  main.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Subtitle styles'), h('div', { class: 'sub' }, 'Saved to assets/subtitle-styles/<id>.json. Sizes are relative to the video, px values are at 1080p.')),
      h('button', { class: 'btn btn-accent', onclick: () => startNew(TEMPLATE), 'data-icon': 'plus' }, 'New style')),
    h('div', { class: 'styles-layout' }, listEl, editor));

  function drawList() {
    listEl.replaceChildren(...styles.map((s) => h('div', { class: `style-item${cur && !isNew && cur.id === s.id ? ' active' : ''}`, onclick: () => select(s.id) },
      h('div', { class: 'nm' }, s.name || s.id), h('div', { class: 'muted small mono' }, s.id),
      h('div', { class: 'tags' },
        s.id === defaultStyle ? h('span', { class: 'tag' }, 'default') : null,
        s.canCoverBurnedIn ? h('span', { class: 'tag ok' }, 'covers burned-in') : h('span', { class: 'tag' }, 'no cover'),
        h('span', { class: 'tag' }, s.fontFamily)))));
    if (isNew) listEl.prepend(h('div', { class: 'style-item active' }, h('div', { class: 'nm' }, cur.name || 'New style'), h('div', { class: 'muted small' }, 'unsaved')));
  }
  const okToLeave = () => !dirty || confirm('Discard unsaved changes to this style?');
  function select(id) {
    if (!okToLeave()) return;
    const s = styles.find((x) => x.id === id); if (!s) return;
    cur = normalize(s); isNew = false; dirty = false; drawList(); drawEditor();
  }
  function startNew(base, suffix = '') {
    if (!okToLeave()) return;
    cur = normalize(base); isNew = true; dirty = true;
    cur.id = base.id ? `${base.id}-copy` : 'new-style';
    cur.name = base.id ? `${base.name} copy` : 'New style';
    while (styles.some((x) => x.id === cur.id)) cur.id += '-2';
    void suffix; drawList(); drawEditor();
  }

  // ----- editor -----
  const frame = h('div', { class: 'frame' }, h('div', { class: 'scene-h' }), h('div', { class: 'scene-a' }), h('div', { class: 'scene-b' }), h('div', { class: 'label' }, '16:9 preview'));
  const lineInfo = h('span', { class: 'muted small' });
  const coverInfo = h('span');
  const dirtyInfo = h('span', { class: 'muted small' });
  let resizeObs = null;
  const redraw = () => {
    if (!cur) return;
    cur.canCoverBurnedIn = canCover(cur);
    ensureFont(cur, redraw);
    const lines = renderPreview(frame, cur, { text: previewText, burned: showBurned });
    lineInfo.textContent = `Sample text uses ${lines} line${lines > 1 ? 's' : ''} (max ${cur.maxLines}).`;
    lineInfo.style.color = lines > cur.maxLines ? 'var(--accent)' : '';
    coverInfo.replaceChildren(cur.canCoverBurnedIn
      ? h('span', { class: 'tag ok' }, 'canCoverBurnedIn: true')
      : h('span', { class: 'tag' }, 'canCoverBurnedIn: false (needs background on and opacity >= 0.95)'));
    dirtyInfo.textContent = dirty ? 'unsaved changes' : 'saved';
    dirtyInfo.style.color = dirty ? 'var(--accent)' : '';
  };
  const touch = () => { dirty = true; redraw(); };

  // field builders
  const bindInput = (el, p, conv = (v) => v) => { el.addEventListener('input', () => { setPath(cur, p, conv(el.value)); touch(); }); return el; };
  const text = (label, p, attrs = {}) => h('label', { class: 'field' }, h('span', {}, label), bindInput(h('input', { type: 'text', value: getPath(cur, p) ?? '', ...attrs }), p));
  const num = (label, p, { min, max, step, range = false }) => {
    const n = h('input', { type: 'number', min, max, step, value: getPath(cur, p) });
    const r = range ? h('input', { type: 'range', min, max, step, value: getPath(cur, p), class: 'grow' }) : null;
    const set = (v) => { const x = Number(v); if (!Number.isFinite(x)) return; setPath(cur, p, x); if (r && r.value !== String(x)) r.value = x; if (n.value !== String(x) && document.activeElement !== n) n.value = x; touch(); };
    n.addEventListener('input', () => set(n.value)); r?.addEventListener('input', () => { n.value = r.value; set(r.value); });
    if (r) n.style.width = '84px';
    return h('label', { class: 'field' }, h('span', {}, label), r ? h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, r, n) : n);
  };
  const color = (label, p) => {
    const c = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(getPath(cur, p)) ? getPath(cur, p) : '#000000' });
    const t = h('input', { type: 'text', value: getPath(cur, p) ?? '' });
    c.addEventListener('input', () => { t.value = c.value; setPath(cur, p, c.value); touch(); });
    t.addEventListener('input', () => { if (/^#[0-9a-f]{6}$/i.test(t.value)) c.value = t.value; setPath(cur, p, t.value); touch(); });
    return h('label', { class: 'field' }, h('span', {}, label), h('div', { class: 'colorpair' }, c, t));
  };
  const choice = (label, p, opts, conv = (v) => v) => h('label', { class: 'field' }, h('span', {}, label),
    bindInput(h('select', {}, opts.map(([v, l]) => h('option', { value: v, selected: String(getPath(cur, p)) === String(v) }, l))), p, conv));
  const group = (title, enabledPath, ...fields) => {
    const fs = h('fieldset', {});
    const body = h('div', { class: 'fields' }, fields);
    let legend = h('legend', {}, title);
    if (enabledPath) {
      const cb = h('input', { type: 'checkbox', checked: !!getPath(cur, enabledPath) });
      const sync = () => { body.style.opacity = cb.checked ? '1' : '0.45'; };
      cb.addEventListener('change', () => { setPath(cur, enabledPath, cb.checked); sync(); touch(); });
      legend = h('legend', {}, h('label', {}, cb, title)); sync();
    }
    fs.append(legend, body); return fs;
  };

  function fontPicker() {
    const btn = h('button', { type: 'button', class: 'btn font-btn', 'data-icon': 'type' });
    const menu = h('div', { class: 'font-menu hidden' });
    const familyInput = h('input', { type: 'text', value: cur.fontFamily });
    const drawBtn = () => btn.replaceChildren(h('span', { style: { fontFamily: `"${cur.fontFamily}", sans-serif` } }, cur.fontFamily),
      h('span', { class: 'muted small' }, cur.fontSource === 'local' ? `local: ${cur.fontFile}` : 'Google Fonts'));
    const opt = (label, sub, fam, on, pick) => h('div', { class: `font-opt${on ? ' on' : ''}`, onclick: () => { pick(); menu.classList.add('hidden'); drawBtn(); familyInput.value = cur.fontFamily; touch(); } },
      h('div', { class: 'fn' }, label, sub ? `  ·  ${sub}` : ''), h('div', { class: 'fs', style: { fontFamily: `"${fam}", sans-serif` } }, SAMPLE_CHARS));
    const drawMenu = () => {
      menu.replaceChildren(h('div', { class: 'grp' }, 'Google Fonts (Azerbaijani capable)'),
        fonts.google.map((f) => opt(f, '', f, cur.fontSource !== 'local' && cur.fontFamily === f, () => { cur.fontSource = 'google'; delete cur.fontFile; cur.fontFamily = f; })),
        h('div', { class: 'grp' }, 'Local files (assets/fonts/)'),
        fonts.local.length ? fonts.local.map((file) => {
          const fam = file.replace(/\.[^.]+$/, '');
          loadLocalFont(fam, file, () => {});
          return opt(fam, file, fam, cur.fontSource === 'local' && cur.fontFile === file, () => { cur.fontSource = 'local'; cur.fontFile = file; cur.fontFamily = fam; });
        }) : h('div', { class: 'muted small', style: { padding: '4px 8px 8px' } }, 'No font files yet. Drop .ttf/.otf/.woff2 into assets/fonts/.'));
    };
    btn.onclick = (e) => { e.stopPropagation(); drawMenu(); menu.classList.toggle('hidden'); };
    const close = (e) => { if (!menu.isConnected) { document.removeEventListener('click', close); return; } if (!menu.contains(e.target)) menu.classList.add('hidden'); };
    document.addEventListener('click', close);
    familyInput.addEventListener('input', () => { cur.fontFamily = familyInput.value; drawBtn(); touch(); });
    drawBtn();
    return [
      h('label', { class: 'field', style: { gridColumn: 'span 2' } }, h('span', {}, 'Font'), h('div', { class: 'font-picker' }, btn, menu)),
      h('label', { class: 'field' }, h('span', {}, 'Font family name'), familyInput),
    ];
  }

  function drawEditor() {
    if (!cur) { editor.replaceChildren(h('div', { class: 'empty' }, 'Select a style.')); return; }
    const idField = isNew
      ? h('label', { class: 'field' }, h('span', {}, 'id (file name, kebab-case)'), bindInput(h('input', { type: 'text', value: cur.id, class: 'mono' }), 'id', (v) => v.trim()))
      : h('label', { class: 'field' }, h('span', {}, 'id (file name)'), h('input', { type: 'text', value: cur.id, disabled: true, class: 'mono' }));
    const txt = h('input', { type: 'text', value: previewText, class: 'grow' });
    txt.addEventListener('input', () => { previewText = txt.value; redraw(); });
    const burnedCb = h('input', { type: 'checkbox', checked: showBurned });
    burnedCb.addEventListener('change', () => { showBurned = burnedCb.checked; redraw(); });

    const saveBtn = h('button', { class: 'btn btn-accent', onclick: save, 'data-icon': 'save' }, 'Save');
    const dupBtn = h('button', { class: 'btn', onclick: () => startNew(cur), disabled: isNew, 'data-icon': 'copy' }, 'Duplicate');
    const delBtn = h('button', { class: 'btn btn-danger', onclick: remove, disabled: isNew || cur.id === defaultStyle, title: cur.id === defaultStyle ? 'The default style cannot be deleted' : '', 'data-icon': 'trash' }, 'Delete');
    const cancelBtn = isNew ? h('button', { class: 'btn', onclick: () => { dirty = false; isNew = false; cur = styles[0] ? normalize(styles[0]) : null; drawList(); drawEditor(); }, 'data-icon': 'x' }, 'Cancel') : null;

    editor.replaceChildren(
      h('div', { class: 'preview-wrap stack' },
        frame,
        h('div', { class: 'row' }, txt, h('label', { class: 'check' }, burnedCb, 'Show burned-in subtitle')),
        h('div', { class: 'row between' }, h('div', { class: 'row' }, coverInfo, lineInfo), h('div', { class: 'row' }, dirtyInfo, cancelBtn, delBtn, dupBtn, saveBtn))),
      h('div', { class: 'card stack' },
        h('div', { class: 'form-grid' }, idField, text('Name', 'name'), text('Description', 'description')),
        group('Font', null, ...fontPicker(),
          choice('Weight', 'fontWeight', [100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => [w, String(w)]), Number),
          num('Size (% of video height)', 'fontSizePct', { min: 1, max: 15, step: 0.1, range: true }),
          num('Line height', 'lineHeight', { min: 0.8, max: 2.5, step: 0.05 }),
          choice('Text transform', 'textTransform', [['none', 'none'], ['uppercase', 'UPPERCASE'], ['lowercase', 'lowercase']]),
          color('Text color', 'color'),
          num('Max lines', 'maxLines', { min: 1, max: 4, step: 1 })),
        group('Stroke (outline)', 'stroke.enabled', color('Color', 'stroke.color'), num('Width (px at 1080p)', 'stroke.widthPx', { min: 0, max: 20, step: 0.5, range: true })),
        group('Shadow', 'shadow.enabled', color('Color', 'shadow.color'), num('Blur (px)', 'shadow.blurPx', { min: 0, max: 40, step: 1, range: true }), num('Offset Y (px)', 'shadow.offsetYPx', { min: -20, max: 20, step: 1 })),
        group('Background box', 'background.enabled', color('Color', 'background.color'),
          num('Opacity (>= 0.95 covers burned-in)', 'background.opacity', { min: 0, max: 1, step: 0.01, range: true }),
          num('Padding X (% of width)', 'background.paddingXPct', { min: 0, max: 10, step: 0.1 }),
          num('Padding Y (% of height)', 'background.paddingYPct', { min: 0, max: 10, step: 0.1 }),
          num('Corner radius (px)', 'background.radiusPx', { min: 0, max: 60, step: 1 })),
        group('Position', null,
          choice('Anchor', 'position.anchor', [['bottom', 'bottom'], ['top', 'top']]),
          num('Margin (% of height)', 'position.marginPct', { min: 0, max: 40, step: 0.5, range: true }),
          num('Max width (% of width)', 'position.maxWidthPct', { min: 20, max: 100, step: 1, range: true }),
          choice('Align', 'position.align', [['center', 'center'], ['left', 'left'], ['right', 'right']]))));
    redraw();
    resizeObs?.disconnect();
    resizeObs = new ResizeObserver(() => redraw()); resizeObs.observe(frame);
  }

  async function save() {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(cur.id)) return toast('id must be kebab-case (a-z, 0-9, -)', true);
    if (isNew && styles.some((s) => s.id === cur.id)) return toast(`A style with id ${cur.id} already exists`, true);
    if (!cur.name?.trim()) return toast('Name is required', true);
    try {
      const saved = await api('PUT', `/api/styles/${encodeURIComponent(cur.id)}`, cur);
      ({ styles, defaultStyle } = await api('GET', '/api/styles'));
      cur = normalize(saved); isNew = false; dirty = false;
      toast(`Saved assets/subtitle-styles/${saved.id}.json`); drawList(); drawEditor();
    } catch (e) { toast(e.message, true); }
  }
  async function remove() {
    if (!confirm(`Delete style "${cur.name}" (assets/subtitle-styles/${cur.id}.json)?`)) return;
    try {
      await api('DELETE', `/api/styles/${encodeURIComponent(cur.id)}`);
      ({ styles, defaultStyle } = await api('GET', '/api/styles'));
      dirty = false; cur = styles[0] ? normalize(styles[0]) : null; toast('Style deleted'); drawList(); drawEditor();
    } catch (e) { toast(e.message, true); }
  }

  const beforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  if (styles.length) { cur = normalize(styles.find((s) => s.id === defaultStyle) || styles[0]); }
  drawList(); drawEditor();
  return () => { window.removeEventListener('beforeunload', beforeUnload); resizeObs?.disconnect(); };
}
