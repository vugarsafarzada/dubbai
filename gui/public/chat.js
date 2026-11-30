// Chat with the chef (Claude Code CLI spawned by the server). Used only inside the job view (every chat belongs to a job).
import { h, api, streamPost, toast, md, fmtTime } from './lib.js';

export function createChat({ jobId = null, title = 'Chef', quick = [] } = {}) {
  const body = h('div', { class: 'chat-body' });
  const input = h('textarea', { placeholder: jobId ? 'Message the chef about this job...' : 'Message the chef...', rows: 2 });
  const sendBtn = h('button', { class: 'btn btn-accent', onclick: () => send(), 'data-icon': 'send' }, 'Send');
  const stopBtn = h('button', { class: 'btn hidden', onclick: () => stop(), 'data-icon': 'stop' }, 'Stop');
  const sessionInfo = h('span', { class: 'muted small' });
  const resetBtn = h('button', { class: 'btn btn-sm', title: 'Start a fresh Claude session (history stays)', onclick: () => reset(), 'data-icon': 'refresh' }, 'New session');
  const quickRow = h('div', { class: 'quick' }, quick.map((q) => h('button', { class: 'btn btn-sm', onclick: () => send(q.text), 'data-icon': q.icon }, q.label)));
  const el = h('div', { class: 'chat' },
    h('div', { class: 'chat-head' }, h('div', {}, h('div', { class: 'title' }, title), sessionInfo), resetBtn),
    body, quickRow,
    h('div', { class: 'chat-input' }, input, h('div', { class: 'row' }, stopBtn, sendBtn)));

  let running = false; let pollTimer = null; let destroyed = false; let abort = null;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(180, input.scrollHeight) + 'px'; });

  const atBottom = () => body.scrollHeight - body.scrollTop - body.clientHeight < 60;
  const scroll = (force) => { if (force || atBottom()) body.scrollTop = body.scrollHeight; };

  function bubble(role, text, ts) {
    const b = h('div', { class: `msg ${role}` });
    if (role === 'assistant') b.innerHTML = md(text); else b.textContent = text;
    if (ts) b.append(h('div', { class: 'ts' }, fmtTime(ts)));
    return b;
  }
  function liveBubble() {
    const tools = h('div', { class: 'tools' });
    const text = h('div');
    const typing = h('span', { class: 'typing' }, h('i'), h('i'), h('i'));
    const b = h('div', { class: 'msg assistant' }, tools, text, typing);
    let raw = '';
    return {
      el: b,
      setText(t) { raw = t; text.innerHTML = md(raw); scroll(); },
      addText(t) { raw += t; text.innerHTML = md(raw); scroll(); },
      setTools(list) { tools.replaceChildren(...list.map(toolLine)); scroll(); },
      addTool(t) { tools.append(toolLine(t)); scroll(); },
      finish() { typing.remove(); },
    };
  }
  const toolLine = (t) => h('div', { class: `tool${t.sub ? ' sub' : ''}`, title: `${t.name} ${t.summary}` }, h('b', {}, t.name), ' ', t.summary);

  function setRunning(v) {
    running = v;
    sendBtn.disabled = v; stopBtn.classList.toggle('hidden', !v); resetBtn.disabled = v;
    quickRow.querySelectorAll('button').forEach((b) => { b.disabled = v; });
    el.dispatchEvent(new CustomEvent('chat-state', { detail: { running: v } }));
  }

  async function load() {
    const d = await api('GET', `/api/chat${jobId ? `?job=${encodeURIComponent(jobId)}` : ''}`);
    if (destroyed) return;
    body.replaceChildren();
    if (!d.messages.length && !d.running) {
      body.append(h('div', { class: 'empty' }, jobId
        ? 'Talk to the chef here. It runs Claude Code in the project folder with this job as context.'
        : 'Global chat with the chef (no job selected).'));
    }
    for (const m of d.messages) body.append(bubble(m.role, m.text, m.ts));
    sessionInfo.textContent = d.session?.sessionId ? `session ${d.session.sessionId.slice(0, 8)}` : 'no session yet';
    if (d.running) {
      const lb = liveBubble(); lb.setText(d.partial); lb.setTools(d.tools); body.append(lb.el);
      setRunning(true);
      clearTimeout(pollTimer);
      pollTimer = setTimeout(() => { if (!destroyed && !abort) load(); }, 1500);
    } else setRunning(false);
    scroll(true);
  }

  async function send(textArg) {
    const text = (textArg ?? input.value).trim();
    if (!text || running) return;
    if (textArg === undefined) { input.value = ''; input.style.height = 'auto'; }
    body.querySelector('.empty')?.remove();
    body.append(bubble('user', text, new Date().toISOString()));
    const lb = liveBubble(); body.append(lb.el); scroll(true);
    setRunning(true);
    abort = new AbortController();
    try {
      await streamPost('/api/chat', { jobId, message: text }, (ev, data) => {
        if (ev === 'text') lb.addText(data.delta);
        else if (ev === 'tool') lb.addTool(data);
        else if (ev === 'error') toast(data.message, true);
        else if (ev === 'done' && data.sessionId) sessionInfo.textContent = `session ${data.sessionId.slice(0, 8)}`;
      }, abort.signal);
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, true);
    } finally {
      abort = null;
      lb.finish();
      if (!destroyed) await load().catch(() => {});
      el.dispatchEvent(new CustomEvent('chat-done'));
    }
  }
  async function stop() {
    try { await api('POST', '/api/chat/stop', { jobId }); } catch (e) { toast(e.message, true); }
  }
  async function reset() {
    if (!confirm('Start a new Claude session? The chat history stays visible, but the chef forgets this conversation.')) return;
    try { await api('POST', '/api/chat/reset', { jobId }); toast('New session will start with the next message'); load(); } catch (e) { toast(e.message, true); }
  }

  load().catch((e) => toast(e.message, true));
  return {
    el, send,
    get running() { return running; },
    destroy() { destroyed = true; clearTimeout(pollTimer); /* keep the server side process running */ },
  };
}
