'use strict';
const crypto = require('crypto');

const SYS_TEXT = "You are SHAKTI AI, a helpful, accurate assistant for any question: facts, data, writing, code, math, translation (including Telugu). Reply in the user's language. Be clear and concise; use markdown lists, tables and code blocks when useful.";
const SYS_IMAGE = 'You are an illustrator. Create a beautiful, detailed, high-quality image for the request as ONE self-contained SVG (viewBox="0 0 1024 1024"). Use gradients, layered shapes, lighting and shadows to look rich and polished. No scripts, no external links or fonts, no <image> tags. Output ONLY the <svg>…</svg> code, nothing else.';
const SYS_EDIT = 'You are a photo-editing engine. Look at the photo and the user\'s instruction, then reply with ONLY one JSON object, no prose: {"brightness":100,"contrast":100,"saturate":100,"hue":0,"blur":0,"gray":0,"sepia":0,"rotate":0,"flipX":false,"flipY":false,"caption":"","note":"one short sentence saying what you changed"}. Ranges: brightness 0-200, contrast 0-200, saturate 0-300, hue 0-360, blur 0-20, gray 0-100, sepia 0-100, rotate one of 0,90,180,270. Use 100/0/false/"" for unchanged. Change only what the user asked and judge from the photo (e.g. a dark photo needs higher brightness). If the request needs something these tools cannot do (removing objects, new backgrounds), apply the closest alternative and say so in note.';
const SYS_VIDEO = 'You are a video-editing planner. Given the video duration and the user\'s instruction, reply with ONLY one JSON object, no prose: {"start":0,"end":DURATION,"speed":1,"brightness":100,"contrast":100,"saturate":100,"hue":0,"blur":0,"gray":0,"sepia":0,"note":"one short sentence saying what you changed"}. Times are seconds within the duration; speed 0.25-4 (slow motion <1, fast >1). Use 100/0 for unchanged filter values. If the request needs something these tools cannot do (music, subtitles, removing objects), apply the closest alternative and say so in note.';
const MEDIA = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const SYS_FILE = 'You are a file-creation engine. Using the attached document (if any) and the request, produce the complete file. Reply in EXACTLY this layout and nothing else:\nFORMAT: <one of docx, pdf, html, md, txt, csv, json>\nFILENAME: <short-name-without-extension>\n---\n<the full file content>\nFor docx and pdf write the content as Markdown (# headings, - lists, **bold**, tables with |). For csv, json and html output the raw file text only. Match the user\'s language (Telugu supported). Never add explanations outside the file.';
const SYS_IMGEDIT = 'You are an illustrator editing an existing picture. You get the current SVG and a change request. Apply ONLY the requested change, keep everything else, and return the complete updated image as ONE self-contained SVG (keep viewBox). No scripts, no external links or fonts, no <image> tags. Output ONLY the <svg>…</svg> code, nothing else.';
const MODES = ['text', 'image', 'edit', 'video', 'file', 'imgedit'];
const LIMITS = { maxMsgs: 30, maxChars: 8000, maxInstr: 500, maxImage: 3500000, maxDoc: 4200000, maxText: 150000, maxSvg: 120000 };

function validate(b) {
  if (!b || typeof b !== 'object') return { ok: false, error: 'Invalid request' };
  if (!MODES.includes(b.mode)) return { ok: false, error: 'Invalid mode' };
  if (!Array.isArray(b.messages) || b.messages.length < 1 || b.messages.length > LIMITS.maxMsgs) return { ok: false, error: 'Invalid messages' };
  for (const m of b.messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !m.content.trim() || m.content.length > LIMITS.maxChars) return { ok: false, error: 'Invalid message' };
  }
  if (b.messages[0].role !== 'user' || b.messages[b.messages.length - 1].role !== 'user') return { ok: false, error: 'Messages must start and end with user' };
  let image = null;
  if (b.image !== undefined && b.image !== null) {
    const im = b.image;
    if (typeof im !== 'object' || !MEDIA.includes(im.media_type) || typeof im.data !== 'string' || im.data.length < 20 || im.data.length > LIMITS.maxImage || !/^[A-Za-z0-9+/]+=*$/.test(im.data)) return { ok: false, error: 'Invalid image' };
    image = { media_type: im.media_type, data: im.data };
  }
  if (b.mode === 'edit' && !image) return { ok: false, error: 'Photo required' };
  if (b.mode === 'image' || b.mode === 'video') image = null;
  let doc = null;
  if (b.doc !== undefined && b.doc !== null) {
    const d = b.doc, name = typeof d.name === 'string' ? d.name.slice(0, 100) : 'document';
    if (d.kind === 'pdf' && typeof d.data === 'string' && d.data.length > 20 && d.data.length <= LIMITS.maxDoc && /^[A-Za-z0-9+/]+=*$/.test(d.data)) doc = { kind: 'pdf', data: d.data, name };
    else if (d.kind === 'text' && typeof d.text === 'string' && d.text.length > 0 && d.text.length <= LIMITS.maxText) doc = { kind: 'text', text: d.text, name };
    else return { ok: false, error: 'Invalid document' };
  }
  let svg = null;
  if (b.svg !== undefined && b.svg !== null) {
    if (typeof b.svg !== 'string' || b.svg.length > LIMITS.maxSvg || !/<svg/i.test(b.svg)) return { ok: false, error: 'Invalid image' };
    svg = b.svg;
  }
  if (b.mode === 'imgedit' && !svg) return { ok: false, error: 'Image required' };
  const instructions = typeof b.instructions === 'string' ? b.instructions.slice(0, LIMITS.maxInstr) : '';
  return { ok: true, value: { mode: b.mode, messages: b.messages.map(m => ({ role: m.role, content: m.content })), instructions, image, doc, svg } };
}

function withImage(msgs, image) {
  if (!image) return msgs;
  const c = msgs.slice(), last = c[c.length - 1];
  c[c.length - 1] = { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: image.media_type, data: image.data } }, { type: 'text', text: last.content }] };
  return c;
}

function withDoc(msgs, doc) {
  if (!doc) return msgs;
  const c = msgs.slice(), last = c[c.length - 1];
  if (doc.kind === 'pdf') c[c.length - 1] = { role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: doc.data } }, { type: 'text', text: last.content }] };
  else c[c.length - 1] = { role: 'user', content: '<document name="' + doc.name.replace(/"/g, '') + '">\n' + doc.text + '\n</document>\n\n' + last.content };
  return c;
}

function buildRequest(v, env) {
  const model = env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
  if (v.mode === 'file') return { model, max_tokens: 8000, system: SYS_FILE, messages: withDoc(v.messages.slice(-1), v.doc) };
  if (v.mode === 'imgedit') return { model, max_tokens: 8000, system: SYS_IMGEDIT, messages: [{ role: 'user', content: 'Current SVG:\n' + v.svg + '\n\nChange requested: ' + v.messages[v.messages.length - 1].content }] };
  if (v.mode === 'image') return { model, max_tokens: 8000, system: SYS_IMAGE, messages: v.messages.slice(-1) };
  if (v.mode === 'edit') return { model, max_tokens: 600, system: SYS_EDIT, messages: withImage(v.messages.slice(-1), v.image) };
  if (v.mode === 'video') return { model, max_tokens: 500, system: SYS_VIDEO, messages: v.messages.slice(-1) };
  return { model, max_tokens: 2000, system: SYS_TEXT + (v.instructions ? '\nUser preferences: ' + v.instructions : ''), messages: v.doc ? withDoc(v.messages, v.doc) : withImage(v.messages, v.image) };
}

const hits = new Map();
function rateLimited(ip, now = Date.now(), max = 20, win = 60000) {
  const arr = (hits.get(ip) || []).filter(t => now - t < win);
  if (arr.length >= max) { hits.set(ip, arr); return true; }
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return false;
}

function safeEq(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function useGemini(env) { return !!env.GEMINI_API_KEY && (env.AI_PROVIDER === 'gemini' || !env.ANTHROPIC_API_KEY); }

function toGemini(req) {
  const part = c => c.type === 'text' ? { text: c.text } : c.type === 'image' ? { inlineData: { mimeType: c.source.media_type, data: c.source.data } } : { inlineData: { mimeType: c.source.media_type, data: c.source.data } };
  return {
    systemInstruction: { parts: [{ text: req.system || '' }] },
    contents: req.messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: typeof m.content === 'string' ? [{ text: m.content }] : m.content.map(part) })),
    generationConfig: { maxOutputTokens: req.max_tokens || 2000 }
  };
}

async function handle({ method, body, headers, ip }, env, fetchFn) {
  fetchFn = fetchFn || fetch;
  headers = headers || {};
  if (method !== 'POST') return { status: 405, json: { error: 'POST only' } };
  if (!env.ANTHROPIC_API_KEY && !env.GEMINI_API_KEY) return { status: 500, json: { error: 'Server is missing ANTHROPIC_API_KEY or GEMINI_API_KEY' } };
  if (env.ACCESS_CODE && !safeEq(headers['x-access-code'], env.ACCESS_CODE)) return { status: 401, json: { error: 'Access code required' } };
  if (rateLimited(ip || 'unknown')) return { status: 429, json: { error: 'Too many requests — wait a minute.' } };
  const v = validate(body);
  if (!v.ok) return { status: 400, json: { error: v.error } };
  if (useGemini(env)) {
    let gr;
    try {
      const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
      gr = await fetchFn('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(toGemini(buildRequest(v.value, env)))
      });
    } catch (e) { return { status: 502, json: { error: 'Could not reach the AI service' } }; }
    if (!gr.ok) return { status: 502, json: { error: gr.status === 429 ? 'Free limit reached — try again in a minute.' : 'AI service error (' + gr.status + ')' } };
    const g = await gr.json();
    const gt = (((g.candidates || [])[0] || {}).content || {}).parts || [];
    return { status: 200, json: { text: gt.map(x => x.text || '').join('') } };
  }
  let res;
  try {
    res = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(buildRequest(v.value, env))
    });
  } catch (e) { return { status: 502, json: { error: 'Could not reach the AI service' } }; }
  if (!res.ok) return { status: 502, json: { error: 'AI service error (' + res.status + ')' } };
  const data = await res.json();
  const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  return { status: 200, json: { text } };
}

module.exports = { handle, validate, buildRequest, rateLimited, safeEq, hits, LIMITS };
