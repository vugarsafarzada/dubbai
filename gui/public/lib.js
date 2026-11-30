// Small shared helpers: DOM builder, API calls, SSE-over-POST reader, formatting.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export async function api(method, url, body) {
  const opts = { method, headers: { 'X-DubbAI': '1' } };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(url, opts);
  let data = null;
  try { data = await r.json(); } catch { /* empty */ }
  if (!r.ok) throw new Error(data?.error || `${r.status} ${r.statusText}`);
  return data;
}

// POST that answers with text/event-stream; calls onEvent(name, data) for each event.
export async function streamPost(url, body, onEvent, signal) {
  const r = await fetch(url, { method: 'POST', headers: { 'X-DubbAI': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!r.ok) {
    let msg = `${r.status}`; try { msg = (await r.json()).error || msg; } catch { /* empty */ }
    throw new Error(msg);
  }
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      let ev = 'message'; let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) ev = line.slice(7);
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      try { onEvent(ev, JSON.parse(data)); } catch { onEvent(ev, data); }
    }
  }
}

export function toast(msg, isErr = false) {
  const t = h('div', { class: `toast${isErr ? ' err' : ''}` }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), isErr ? 7000 : 3500);
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fmtBytes(n) {
  if (!n && n !== 0) return '';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const STATUS_LABEL = {
  kickoff: 'kickoff', running: 'running', waiting_user: 'waiting for you', review: 'review', done: 'done', failed: 'failed', paused: 'paused',
};
export function chip(status, label) {
  return h('span', { class: `chip ${status}` }, label || STATUS_LABEL[status] || String(status).replace(/_/g, ' '));
}

export const LANGUAGES = [
  ['az', 'Azerbaijani'], ['en', 'English'], ['tr', 'Turkish'], ['ru', 'Russian'], ['de', 'German'], ['fr', 'French'],
  ['es', 'Spanish'], ['ar', 'Arabic'], ['fa', 'Persian'], ['it', 'Italian'], ['ja', 'Japanese'], ['ko', 'Korean'],
  ['zh', 'Chinese'], ['pt', 'Portuguese'], ['uk', 'Ukrainian'],
];
export const langName = (c) => LANGUAGES.find(([k]) => k === c)?.[1] || c;

// Minimal, safe markdown: code fences, inline code, bold, italics, headings, lists, links.
export function md(src) {
  const parts = String(src || '').split(/```/);
  let out = '';
  parts.forEach((p, i) => {
    if (i % 2 === 1) { out += `<pre><code>${esc(p.replace(/^[a-z0-9_-]*\n/i, ''))}</code></pre>`; return; }
    const blocks = p.split(/\n{2,}/);
    for (const b of blocks) {
      if (!b.trim()) continue;
      const lines = b.split('\n');
      if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l) || !l.trim())) {
        out += '<ul>' + lines.filter((l) => l.trim()).map((l) => `<li>${inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>`).join('') + '</ul>';
      } else if (/^#{1,4}\s/.test(b)) {
        out += `<p><b>${inline(b.replace(/^#{1,4}\s/, ''))}</b></p>`;
      } else {
        out += `<p>${lines.map(inline).join('<br>')}</p>`;
      }
    }
  });
  return out;
}
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}
