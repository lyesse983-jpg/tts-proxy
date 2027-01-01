'use strict';

const express = require('express');
const fetch = require('node-fetch');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

// Preserve punctuation and manual delivery. Only join a question to its continuation.
function singleSpeaker(source, rendered, enabled) {
  const lines = rendered.split('\n');
  const original = source.split('\n');
  const boundaries = [];
  let previous = -1;
  const joins = new Set();
  const protectedLine = /[\[\]\x60]|https?:\/\/|逐字|验证码|~~~|^\s*(?:[“「『"—-]|[^：:\s]{1,12}[：:])/u;
  for (let i=0; i<lines.length; i++) {
    if (!lines[i].trim()) continue;
    if (previous >= 0 && /[?？]["”」』）)]?\s*$/u.test(lines[previous])) {
      boundaries.push(i+1);
      if (enabled && original.length===lines.length &&
          !protectedLine.test(original[previous]) && !protectedLine.test(original[i])) {
        for (let n=previous; n<i; n++) lines[n]=lines[n].trimEnd();
        lines[i]=lines[i].trimStart();
        joins.add(i);
      }
    }
    previous=i;
  }
  const out=[];
  for (let i=0; i<lines.length; i++) {
    if (joins.has(i)) {
      while (out.length && !out.at(-1).trim()) out.pop();
      out[out.length-1]+=' '+lines[i];
    } else out.push(lines[i]);
  }
  return {text:out.join('\n'), boundaries, joined:joins.size};
}

function createApp(env = process.env, request = fetch) {
  const app = express();
  const direct = require('./director')(env, request);
  const timeout = Number(env.TTS_TIMEOUT_MS || 120000);
  const ttl = Number(env.TTS_CONTEXT_SECONDS || 0);
  const stability = Number(env.TTS_STABILITY || 0.4);
  const voices = JSON.parse(env.TTS_VOICE_STABILITY || '{}');
  const valid = n => Number.isFinite(n) && n >= 0 && n <= 1;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 600000 ||
      !Number.isInteger(ttl) || ttl < 0 || ttl > 3600 ||
      !valid(stability) || !voices || typeof voices !== 'object' ||
      Array.isArray(voices) || !Object.values(voices).every(valid)) {
    throw new Error('Invalid TTS configuration');
  }

  const history = new Map();
  let sequence = 0;
  function remember(key, text, order) {
    if (history.get(key)?.order > order) return;
    history.delete(key);
    if (history.size >= 128) history.delete(history.keys().next().value);
    history.set(key, { text, order, expires: Date.now() + ttl * 1000 });
  }
  if (ttl) setInterval(() => {
    for (const [key, value] of history) {
      if (value.expires <= Date.now()) history.delete(key);
    }
  }, 30000).unref();

  app.get('/', (_, res) => res.json({ status: 'ok', service: 'tts-proxy', version: '3.1.0' }));
  // Capacitor WebView sends OPTIONS without credentials before a JSON POST.
  const origins = new Set(['https://localhost', 'http://localhost', 'capacitor://localhost']);
  app.use((req, res, next) => {
    const origin = req.get('origin');
    res.vary('Origin');
    if (origin && !origins.has(origin)) return res.sendStatus(403);
    if (origin) res.set('Access-Control-Allow-Origin', origin);
    if (req.method !== 'OPTIONS') return next();
    if (!origin || !['GET', 'HEAD', 'POST'].includes(req.get('access-control-request-method'))) {
      return res.sendStatus(403);
    }
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type, xi-api-key, X-TTS-Session, X-Proxy-Token');
    return res.status(204).end();
  });
  app.use((req, res, next) => {
    if (!req.get('xi-api-key') ||
        (env.PROXY_TOKEN && req.get('x-proxy-token') !== env.PROXY_TOKEN)) {
      return res.sendStatus(401);
    }
    next();
  });
  app.use(express.json({ limit: '10mb' }));
  app.use(async (req, res) => {
    const path = req.path.replace(/^\/v1(?=\/)/, '');
    const query = req.originalUrl.slice(req.path.length);
    const url = 'https://api.elevenlabs.io/v1' + path + query;
    const apiKey = req.get('xi-api-key');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    res.once('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    const order = ++sequence;
    let key;
    try {
      const headers = { 'xi-api-key': apiKey };
      const opts = { method: req.method, headers, signal: controller.signal, redirect: 'error' };
      const body = { ...req.body };
      const match = path.match(/^\/text-to-speech\/([^/]+)(?:\/|$)/);
      if (match && req.method === 'POST') {
        const voice = match[1];
        body.model_id ??= env.TTS_MODEL || 'eleven_v4';
        const settings = { ...body.voice_settings };
        if (Object.hasOwn(voices, voice)) settings.stability ??= voices[voice];
        if (/^eleven_v4(?:_|$)/.test(body.model_id)) {
          settings.stability ??= stability;
          settings.similarity_boost ??= 0.8;
          delete settings.style;
          delete settings.speed;
          delete body.speed;
        }
        if (Object.keys(settings).length) body.voice_settings = settings;
        const metrics = {};
        const directed = await direct({text:body.text, voice, model:body.model_id,
          apiKey, metrics, signal:controller.signal});
        const debug = env.DIRECTOR_DIAGNOSTICS === 'true';
        const single = env.TTS_SINGLE_SPEAKER === 'true';
        const input = body.text;
        body.text = directed.text;
        if ((debug || single) && typeof input==='string' && input.length<=4000) {
          const eligible = /^(applied|unchanged|local_|timeout|fallback_|upstream|off)/.test(directed.status);
          const info = singleSpeaker(input, body.text, single && eligible);
          body.text = info.text;
          if (debug) console.info('tts-diagnostic', JSON.stringify({
            status:directed.status, stability:valid(settings.stability)?settings.stability:null,
            single, questionNextLines:info.boundaries, joined:info.joined,
            ...metrics, cues:directed.cues || []
          }));
        }
        res.set('X-TTS-Director', directed.status);
        if (env.DIRECTOR_LOG_STATUS === 'true') console.info('director:', directed.status);
        const session = req.get('x-tts-session');
        if (ttl && session && session.length <= 128 && typeof body.text === 'string' && body.text) {
          key = createHash('sha256').update(JSON.stringify(
            [apiKey, session, voice, body.model_id]
          )).digest('hex');
          const prev = history.get(key);
          if (prev && prev.expires > Date.now() && !('previous_text' in body) &&
              !('previous_request_ids' in body)) body.previous_text = prev.text;
        }
      }
      if (!['GET', 'HEAD'].includes(req.method)) {
        headers['content-type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      const upstream = await request(url, opts);
      res.status(upstream.status);
      for (const name of ['content-type', 'request-id', 'character-cost', 'retry-after']) {
        const value = upstream.headers.get(name);
        if (value) res.set(name, value);
      }
      res.set('Cache-Control', 'no-store');
      await pipeline(upstream.body, res, { signal: controller.signal });
      if (key && upstream.ok && res.writableFinished) {
        remember(key, body.text.slice(-2000), order);
      }
    } catch {
      if (!res.headersSent && !res.destroyed) {
        res.sendStatus(controller.signal.aborted ? 504 : 502);
      } else if (!res.destroyed) res.destroy();
    } finally {
      clearTimeout(timer);
    }
  });
  app.use((err, req, res, next) => res.sendStatus(err.status === 413 ? 413 : 400));
  return app;
}

module.exports = createApp;
if (require.main === module) createApp().listen(process.env.PORT || 3000);
