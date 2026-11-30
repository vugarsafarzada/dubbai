// Subtitle styles page: list, edit every schema field, live 16:9 preview with a fake burned-in subtitle.
import { h, api, toast } from './lib.js';

const SAMPLE_CHARS = 'Salam brat! Əə Ğğ İı Öö Şş Üü Çç';
const DEFAULT_TEXT = 'Salam brat! Bu gün şəhərə gedək, çay içək?';
// Fake burned-in subtitle region (normalized like subtitles/burned_in_region.json)
const BURNED = { x: 0.12, y: 0.79, w: 0.76, h: 0.12 };
// Subtitle safe area, same contract as Remotion safeAreaFor (owner rule 2026-12-01, assets/settings.json subtitleSafeArea).
let SAFE = { verticalBottomPct: 20, verticalTopPct: 12, verticalSidePct: 8, landscapeBottomPct: 10, landscapeTopPct: 8, landscapeSidePct: 5 };
const safeFor = (W, H) => (H > W
  ? { top: SAFE.verticalTopPct / 100, bottom: SAFE.verticalBottomPct / 100, side: SAFE.verticalSidePct / 100 }
  : { top: SAFE.landscapeTopPct / 100, bottom: SAFE.landscapeBottomPct / 100, side: SAFE.landscapeSidePct / 100 });

const TEMPLATE = {
  id: '', name: 'New style', description: '', fontFamily: 'Inter', fontSource: 'google', fontWeight: 700, fontSizePct: 4.6, lineHeight: 1.25,
  textTransform: 'none', color: '#fffcf2',
  stroke: { enabled: false, color: '#000000', widthPx: 0 },
  shadow: { enabled: false, color: '#000000', blurPx: 0, offsetYPx: 0 },
  background: { enabled: true, color: '#252422', opacity: 1, paddingXPct: 1.6, paddingYPct: 0.8, radiusPx: 10 },
  position: { anchor: 'bottom', marginPct: 7, maxWidthPct: 86, align: 'center' },
  maxLines: 2,
};

const clone = (o) => JSON.parse(JSON.stringify(o));
function normalize(s) {
  const out = { ...clone(TEMPLATE), ...clone(s) };
  for (const k of ['stroke', 'shadow', 'background', 'position']) out[k] = { ...TEMPLATE[k], ...(s[k] || {}) };
  return out;
}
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
// Parse a fonts.google.com embed snippet (or a bare css2 URL) into { url, families: [{ name, weights, italic }] }.
export function parseGoogleEmbed(text) {
  const m = String(text || '').replace(/&amp;/g, '&').match(/https:\/\/fonts\.googleapis\.com\/css2\?[^"'\s<>]+/);
  if (!m) return null;
  const url = m[0];
  const families = new URL(url).searchParams.getAll('family').map((spec) => {
    const [name, axesPart] = spec.split(':');
    const weights = new Set(); let italic = false;
    if (axesPart && axesPart.includes('@')) {
      const [axes, values] = axesPart.split('@');
      const names = axes.split(',');
      const wi = names.indexOf('wght'); const ii = names.indexOf('ital');
      for (const tuple of values.split(';')) {
        const v = tuple.split(',');
        if (ii >= 0 && v[ii] === '1') { italic = true; continue; }
        if (wi < 0) continue;
        const w = v[wi];
        if (w.includes('..')) { const [a, b] = w.split('..').map(Number); for (let x = 100; x <= 900; x += 100) if (x >= a && x <= b) weights.add(x); }
        else weights.add(Number(w));
      }
    }
    if (!weights.size) weights.add(400);
    return { name: name.trim(), weights: [...weights].sort((a, b) => a - b), italic };
  }).filter((f) => f.name);
  return families.length ? { url, families } : null;
}
export const embedSnippet = (url) => `<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link href="${url}" rel="stylesheet">`;
function loadCssUrl(url, family, weight, onLoad) {
  const key = `u:${url}:${weight}`;
  if (loadedFonts.has(key)) return;
  loadedFonts.add(key);
  if (!document.querySelector(`link[data-font-url="${CSS.escape(url)}"]`)) {
    const link = h('link', { rel: 'stylesheet', href: url, 'data-font-url': url });
    link.onload = () => document.fonts.load(`${weight} 20px "${family}"`, SAMPLE_CHARS).then(onLoad, onLoad);
    document.head.append(link);
  } else document.fonts.load(`${weight} 20px "${family}"`, SAMPLE_CHARS).then(onLoad, onLoad);
}
function ensureFont(s, onLoad) {
  if (s.fontSource === 'local' && s.fontFile) loadLocalFont(s.fontFamily || s.fontFile, s.fontFile, onLoad);
  else if (s.fontCssUrl) loadCssUrl(s.fontCssUrl, s.fontFamily, s.fontWeight || 400, onLoad);
  else if (s.fontFamily) loadGoogleFont(s.fontFamily, s.fontWeight || 400, onLoad);
}
let pickerFontsLoaded = false;

// ---------- preview renderer (shared contract with Remotion: sizes relative to video height, px values at 1080p) ----------
export function renderPreview(frame, s, { text, burned, blurPx = 28 }) {
  // Same base as the render: sizes are relative to the video's SHORTER side (so a style looks the same on 16:9 and 9:16)
  const W = frame.clientWidth; const H = frame.classList.contains('portrait') ? W * 16 / 9 : W * 9 / 16;
  const B = Math.min(W, H); const k = B / 1080;
  frame.querySelectorAll('.burned, .blurzone, .sub-pos').forEach((e) => e.remove());
  if (burned) {
    // Same rule as the render: the blur follows the old caption itself (its own box padded ~1.2% of height), never a
    // wide static zone and never an opaque cover box. The blur element sits inside the caption wrapper, so CSS sizes it
    // to the text at any preview width.
    const pad = 0.012 * B;
    frame.append(h('div', { class: 'burned', style: {
      left: `${BURNED.x * W}px`, top: `${BURNED.y * H}px`, width: `${BURNED.w * W}px`, height: `${BURNED.h * H}px`,
      fontSize: `${B * 0.045}px`, WebkitTextStroke: `${Math.max(1, 5 * k)}px #000`,
    } }, h('span', { class: 'burned-cap' }, 'Original burned-in subtitle text',
      h('span', { class: 'blurzone', style: { inset: `${-pad}px`, backdropFilter: `blur(${blurPx * k}px)`, WebkitBackdropFilter: `blur(${blurPx * k}px)` } }))));
  }
  const box = h('div', { class: 'sub-box', style: {
    fontFamily: `"${s.fontFamily}", sans-serif`, fontWeight: String(s.fontWeight), fontSize: `${(s.fontSizePct / 100) * B}px`,
    lineHeight: String(s.lineHeight), textTransform: s.textTransform, color: s.color, textAlign: s.position.align,
  } }, text);
  if (s.stroke.enabled && s.stroke.widthPx > 0) {
    box.style.webkitTextStroke = `${s.stroke.widthPx * 2 * k}px ${s.stroke.color}`;
    box.style.paintOrder = 'stroke fill';
  }
  if (s.shadow.enabled) box.style.textShadow = `0 ${s.shadow.offsetYPx * k}px ${s.shadow.blurPx * k}px ${s.shadow.color}`;
  if (s.background.enabled) {
    box.style.background = hexToRgba(s.background.color, s.background.opacity);
    box.style.padding = `${(s.background.paddingYPct / 100) * B}px ${(s.background.paddingXPct / 100) * W}px`;
    box.style.borderRadius = `${s.background.radiusPx * k}px`;
  }
  const justify = { left: 'flex-start', right: 'flex-end', center: 'center' }[s.position.align] || 'center';
  let pos;
  const safe = safeFor(W, H);
  if (burned) {
    // the new subtitle is centered on the caption band (exactly on the old caption; the safe area does not apply here)
    pos = h('div', { class: 'sub-pos', style: {
      left: `${BURNED.x * W}px`, top: `${BURNED.y * H}px`, width: `${BURNED.w * W}px`, height: `${BURNED.h * H}px`, alignItems: 'center', justifyContent: 'center',
    } }, box);
  } else {
    // no old captions: style margin is a minimum, the safe area always wins (same as the render)
    const side = Math.max(((100 - s.position.maxWidthPct) / 2 / 100) * W, safe.side * W);
    const st = { left: `${side}px`, width: `${W - 2 * side}px`, justifyContent: justify };
    const top = s.position.anchor === 'top';
    st[top ? 'top' : 'bottom'] = `${Math.max((s.position.marginPct / 100) * H, (top ? safe.top : safe.bottom) * H)}px`;
    pos = h('div', { class: 'sub-pos', style: st }, box);
  }
  frame.append(pos);
  // line count check
  const lh = parseFloat(getComputedStyle(box).lineHeight) || (s.fontSizePct / 100) * B * s.lineHeight;
  const padY = s.background.enabled ? 2 * (s.background.paddingYPct / 100) * B : 0;
  return Math.max(1, Math.round((box.getBoundingClientRect().height - padY) / lh));
}

// ---------- page ----------
export async function renderStylesPage(main) {
  let { styles, defaultStyle } = await api('GET', '/api/styles');
  const fonts = await api('GET', '/api/fonts');
  let cur = null; let isNew = false; let dirty = false;
  let previewText = DEFAULT_TEXT; let showBurned = false;
  const settings = await api('GET', '/api/settings').catch(() => ({}));
  const blurPx = Number(settings.burnedInBlurPx) || 28;
  if (settings.subtitleSafeArea) SAFE = { ...SAFE, ...settings.subtitleSafeArea };

  const editor = h('div', { class: 'stack' });
  main.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Subtitle styles'), h('div', { class: 'sub' }, 'Saved to assets/subtitle-styles/<id>.json. Sizes are relative to the video\'s shorter side (same look on 16:9 and 9:16), px values are at 1080p.')),
      h('button', { class: 'btn btn-accent', onclick: () => startNew(TEMPLATE), 'data-icon': 'plus' }, 'New style')),
    editor);

  // the style list is rendered in the sidebar (app.js) as sub-items of "Subtitle styles"
  function drawList() {
    const activeId = cur && !isNew ? cur.id : null;
    if (activeId) history.replaceState(null, '', `#/styles/${encodeURIComponent(activeId)}`);
    window.dispatchEvent(new CustomEvent('styles-nav', { detail: { activeId, unsaved: isNew ? (cur.name || 'New style') : null } }));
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
  let portrait = false;
  const lineInfo = h('span', { class: 'muted small' });
  const dirtyInfo = h('span', { class: 'muted small' });
  let resizeObs = null;
  const redraw = () => {
    if (!cur) return;
    delete cur.canCoverBurnedIn;
    ensureFont(cur, redraw);
    const lines = renderPreview(frame, cur, { text: previewText, burned: showBurned, blurPx });
    lineInfo.textContent = `Sample text uses ${lines} line${lines > 1 ? 's' : ''} (max ${cur.maxLines}).`;
    lineInfo.style.color = lines > cur.maxLines ? 'var(--accent)' : '';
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
    // Google font: paste the embed code from fonts.google.com (Get font > Get embed code > <link>). Local: assets/fonts.
    const ALL_W = [100, 200, 300, 400, 500, 600, 700, 800, 900];
    let parsed = cur.fontCssUrl ? parseGoogleEmbed(cur.fontCssUrl) : null;
    const embed = h('textarea', { rows: 4, class: 'mono embed-input', spellcheck: false,
      placeholder: '<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link href="https://fonts.googleapis.com/css2?family=Kanit:wght@400;700&display=swap" rel="stylesheet">' });
    embed.value = cur.fontSource !== 'local' && cur.fontCssUrl ? embedSnippet(cur.fontCssUrl) : '';
    const status = h('div', { class: 'small embed-status' });
    const famSel = h('select');
    const famField = h('label', { class: 'field' }, h('span', {}, 'Family'), famSel);
    const weightSel = h('select');
    const localSel = h('select', {}, h('option', { value: '' }, 'Google font (embed code above)'),
      fonts.local.map((file) => h('option', { value: file, selected: cur.fontSource === 'local' && cur.fontFile === file }, file)));
    const weightsNow = () => {
      if (cur.fontSource === 'local') return ALL_W;
      const f = parsed?.families.find((x) => x.name === cur.fontFamily);
      return f ? f.weights : ALL_W;
    };
    const drawWeights = () => {
      const ws = weightsNow();
      if (!ws.includes(Number(cur.fontWeight))) cur.fontWeight = ws.reduce((a, b) => (Math.abs(b - 700) < Math.abs(a - 700) ? b : a));
      weightSel.replaceChildren(...ws.map((w) => h('option', { value: w, selected: Number(cur.fontWeight) === w }, String(w))));
    };
    const drawStatus = () => {
      famSel.replaceChildren(...(parsed?.families || []).map((f) => h('option', { value: f.name, selected: f.name === cur.fontFamily }, f.name)));
      famField.classList.toggle('hidden', !parsed || parsed.families.length < 2 || cur.fontSource === 'local');
      embed.disabled = cur.fontSource === 'local';
      if (cur.fontSource === 'local') { status.className = 'small embed-status muted'; status.textContent = `Using local file assets/fonts/${cur.fontFile} as "${cur.fontFamily}".`; return; }
      if (parsed) {
        const f = parsed.families.find((x) => x.name === cur.fontFamily) || parsed.families[0];
        status.className = 'small embed-status ok';
        status.replaceChildren(h('b', { style: { fontFamily: `"${f.name}", sans-serif` } }, f.name), `  ·  weights ${f.weights.join(', ')}${f.italic ? '  ·  italic' : ''}  ·  `, h('span', { style: { fontFamily: `"${f.name}", sans-serif` } }, SAMPLE_CHARS));
      } else if (embed.value.trim()) {
        status.className = 'small embed-status err'; status.textContent = 'No fonts.googleapis.com/css2 link found. Paste the <link> embed code from fonts.google.com.';
      } else {
        status.className = 'small embed-status muted'; status.textContent = `Current: "${cur.fontFamily}" (loaded by name). Paste an embed code to choose another Google font.`;
      }
    };
    embed.addEventListener('input', () => {
      const p = parseGoogleEmbed(embed.value);
      if (p) {
        parsed = p; cur.fontSource = 'google'; delete cur.fontFile; cur.fontCssUrl = p.url;
        if (!p.families.some((f) => f.name === cur.fontFamily)) cur.fontFamily = p.families[0].name;
        drawWeights(); touch();
      }
      drawStatus();
    });
    famSel.addEventListener('change', () => { cur.fontFamily = famSel.value; drawWeights(); drawStatus(); touch(); });
    weightSel.addEventListener('change', () => { cur.fontWeight = Number(weightSel.value); touch(); });
    localSel.addEventListener('change', () => {
      if (localSel.value) { cur.fontSource = 'local'; cur.fontFile = localSel.value; cur.fontFamily = localSel.value.replace(/\.[^.]+$/, ''); delete cur.fontCssUrl; }
      else { cur.fontSource = 'google'; delete cur.fontFile; parsed = parseGoogleEmbed(embed.value); if (parsed) { cur.fontCssUrl = parsed.url; cur.fontFamily = parsed.families[0].name; } }
      drawWeights(); drawStatus(); touch();
    });
    drawWeights(); drawStatus();
    return [
      h('label', { class: 'field', style: { gridColumn: '1 / -1' } }, h('span', {}, 'Google Fonts embed code'), embed, status),
      famField,
      h('label', { class: 'field' }, h('span', {}, 'Weight'), weightSel),
      fonts.local.length ? h('label', { class: 'field' }, h('span', {}, 'Local font (assets/fonts)'), localSel) : null,
    ].filter(Boolean);
  }

  function drawEditor() {
    if (!cur) { editor.replaceChildren(h('div', { class: 'empty' }, 'Select a style.')); return; }
    const idField = isNew
      ? h('label', { class: 'field' }, h('span', {}, 'id (file name, kebab-case)'), bindInput(h('input', { type: 'text', value: cur.id, class: 'mono' }), 'id', (v) => v.trim()))
      : h('label', { class: 'field' }, h('span', {}, 'id (file name)'), h('input', { type: 'text', value: cur.id, disabled: true, class: 'mono' }));
    const txt = h('input', { type: 'text', value: previewText, class: 'grow' });
    txt.addEventListener('input', () => { previewText = txt.value; redraw(); });
    const burnedCb = h('input', { type: 'checkbox', checked: showBurned });
    const aspectSeg = h('div', { class: 'seg' }, ['16:9', '9:16'].map((a) => h('button', {
      type: 'button', class: (a === '9:16') === portrait ? 'on' : '',
      onclick: () => { portrait = a === '9:16'; frame.classList.toggle('portrait', portrait); frame.querySelector('.label').textContent = `${a} preview`; aspectSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.textContent === a)); redraw(); },
    }, a)));
    burnedCb.addEventListener('change', () => { showBurned = burnedCb.checked; redraw(); });

    const saveBtn = h('button', { class: 'btn btn-accent', onclick: save, 'data-icon': 'save' }, 'Save');
    const dupBtn = h('button', { class: 'btn', onclick: () => startNew(cur), disabled: isNew, 'data-icon': 'copy' }, 'Duplicate');
    const delBtn = h('button', { class: 'btn btn-danger', onclick: remove, disabled: isNew || cur.id === defaultStyle, title: cur.id === defaultStyle ? 'The default style cannot be deleted' : '', 'data-icon': 'trash' }, 'Delete');
    const cancelBtn = isNew ? h('button', { class: 'btn', onclick: () => { dirty = false; isNew = false; cur = styles[0] ? normalize(styles[0]) : null; drawList(); drawEditor(); }, 'data-icon': 'x' }, 'Cancel') : null;

    editor.replaceChildren(
      h('div', { class: 'preview-wrap stack' },
        frame,
        h('div', { class: 'row' }, txt, h('label', { class: 'check' }, burnedCb, 'Show burned-in subtitle (blurred)'), aspectSeg),
        h('div', { class: 'row between' }, h('div', { class: 'row' }, lineInfo), h('div', { class: 'row' }, dirtyInfo, cancelBtn, delBtn, dupBtn, saveBtn))),
      h('div', { class: 'card stack' },
        h('div', { class: 'form-grid' }, idField, text('Name', 'name'), text('Description', 'description')),
        group('Font', null, ...fontPicker(),
          num('Size (% of shorter side)', 'fontSizePct', { min: 1, max: 15, step: 0.1, range: true }),
          num('Line height', 'lineHeight', { min: 0.8, max: 2.5, step: 0.05 }),
          choice('Text transform', 'textTransform', [['none', 'none'], ['uppercase', 'UPPERCASE'], ['lowercase', 'lowercase']]),
          color('Text color', 'color'),
          num('Max lines', 'maxLines', { min: 1, max: 4, step: 1 })),
        group('Stroke (outline)', 'stroke.enabled', color('Color', 'stroke.color'), num('Width (px at 1080p short side)', 'stroke.widthPx', { min: 0, max: 20, step: 0.5, range: true })),
        group('Shadow', 'shadow.enabled', color('Color', 'shadow.color'), num('Blur (px)', 'shadow.blurPx', { min: 0, max: 40, step: 1, range: true }), num('Offset Y (px)', 'shadow.offsetYPx', { min: -20, max: 20, step: 1 })),
        group('Background box', 'background.enabled', color('Color', 'background.color'),
          num('Opacity', 'background.opacity', { min: 0, max: 1, step: 0.01, range: true }),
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
  const wanted = decodeURIComponent((/^#\/styles\/(.+)$/.exec(location.hash) || [])[1] || '');
  if (styles.length) { cur = normalize(styles.find((s) => s.id === wanted) || styles.find((s) => s.id === defaultStyle) || styles[0]); }
  window.dubbaiStyles = { select };
  drawList(); drawEditor();
  return () => {
    window.removeEventListener('beforeunload', beforeUnload); resizeObs?.disconnect();
    delete window.dubbaiStyles;
    window.dispatchEvent(new CustomEvent('styles-nav', { detail: {} }));
  };
}
