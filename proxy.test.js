const { Readable } = require('node:stream');
const test = require('node:test');
const assert = require('node:assert/strict');
const { Response } = require('node-fetch');
const createApp = require('./index');

async function fixture(t, env = {}, mock) {
  const calls = [];
  const server = createApp(env, async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');
    calls.push({ url, body, headers: opts.headers });
    return mock ? mock(body, opts) : new Response(Readable.from(['audio']));
  }).listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  async function send(body, voice = 'A', session = '', api = 'test', token = '') {
    const response = await fetch('http://127.0.0.1:' + server.address().port +
      '/v1/text-to-speech/' + voice + '?output_format=mp3&x=1', {
      method: 'POST', headers: { 'content-type': 'application/json', 'xi-api-key': api,
        'x-tts-session': session, 'x-proxy-token': token }, body: JSON.stringify(body)
    });
    return [response.status, await response.text()];
  }
  return { calls, send };
}

test('preserve text, URL and client settings, omit unsupported v4 fields', async t => {
  const { send, calls } = await fixture(t, { TTS_VOICE_STABILITY: '{"A":0.35}' });
  const text = '[chuckles] 你好。Hello! 안녕';
  assert.deepEqual(await send({ text, voice_settings: { speed: 1, style: 0.8 } }), [200,'audio']);
  assert.equal(calls[0].url, 'https://api.elevenlabs.io/v1/text-to-speech/A?output_format=mp3&x=1');
  assert.deepEqual(calls[0].body, { text, model_id: 'eleven_v4',
    voice_settings: { stability: 0.35, similarity_boost: 0.8 } });
  const body = { text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0, speed: 1.1 } };
  await send(body);
  assert.deepEqual(calls[1].body, body);
});

test('context off by default even with session', async t => {
  const { send, calls } = await fixture(t);
  for (let i = 0; i < 2; i++) await send({text:'sample'}, 'A', 'one');
  assert.equal(calls[1].body.previous_text, undefined);
});

test('context requires same key, session, model and voice, ignores failures', async t => {
  const { send, calls } = await fixture(t, { TTS_CONTEXT_SECONDS:'60' },
    b => new Response(Readable.from(['mock']), { status:b.text === 'fail' ? 429 : 200 }));
  await send({text:'first'}, 'A','one');
  await send({text:'other'}, 'B','one');
  await send({text:'other'}, 'A','two');
  await send({text:'other'}, 'A','one','other');
  await send({text:'other', model_id:'eleven_v3'}, 'A','one');
  await send({text:'other'});
  await send({text:'other'});
  assert.ok(calls.every(c => !c.body.previous_text));
  assert.equal((await send({text:'fail'}, 'A','one'))[0], 429);
  await send({text:'next'}, 'A','one');
  assert.equal(calls.at(-1).body.previous_text, 'first');
  await send({text:'final',previous_text:'manual'}, 'A','one');
  assert.equal(calls.at(-1).body.previous_text,'manual');
});

test('auth and timeout', async t => {
  const { send, calls } = await fixture(t, { PROXY_TOKEN:'secret', TTS_TIMEOUT_MS:'30' },
    (_,opts) => new Promise((resolve,reject) => opts.signal.addEventListener('abort', () => reject(Error()))));
  assert.equal((await send({text:'x'}))[0],401);
  assert.equal((await send({text:'x'},'A','session','test','secret'))[0],504);
  assert.equal(calls.length,1);
  assert.equal(calls[0].headers['x-proxy-token'],undefined);
});

test('WebView preflight stays local, actual POST still needs a key', async t => {
  let calls = 0;
  const server = createApp({}, async () => {
    calls++;
    return new Response(Readable.from(['audio']));
  }).listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/text-to-speech/demo?output_format=mp3_44100_128';
  const origin = 'https://localhost';
  const headers = { origin, 'access-control-request-method':'POST',
    'access-control-request-headers':'content-type,xi-api-key' };
  const pre = await fetch(url, {method:'OPTIONS', headers});
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /xi-api-key/i);
  assert.equal(pre.headers.get('access-control-allow-origin'), origin);
  const denied = await fetch(url, {method:'OPTIONS', headers:{...headers,origin:'https://other.example'}});
  assert.equal(denied.status,403);
  assert.equal(denied.headers.get('access-control-allow-origin'),null);
  const noKey = await fetch(url, {method:'POST', headers:{origin}});
  assert.equal(noKey.status,401);
  assert.equal(noKey.headers.get('access-control-allow-origin'),origin);
  assert.equal(calls,0);
  const ok = await fetch(url, {method:'POST',headers:{origin,'xi-api-key':'mock','content-type':'application/json'},body:'{"text":"test"}'});
  assert.equal(await ok.text(),'audio');
  assert.equal(ok.headers.get('access-control-allow-origin'),origin);
  assert.equal(calls,1);
});

test('single speaker joins only unmarked question breaks and preserves words',async t=>{
  const {send,calls}=await fixture(t,{TTS_SINGLE_SPEAKER:'true'});
  await send({text:'几点了？\n\n一点十八。\n对不对？\r\n你说你要去的。\n还听吗？\n[softly] 好。\n谁？\n甲：我。'});
  assert.equal(calls[0].body.text,'几点了？ 一点十八。\n对不对？ 你说你要去的。\n还听吗？\n[softly] 好。\n谁？\n甲：我。');
  assert.equal(calls.length,1);
});
test('diagnostics only: no private material and no line changes, client stability wins',async t=>{
  const logs=[];
  t.mock.method(console,'info',(...args)=>logs.push(args));
  const {send,calls}=await fixture(t,{DIRECTOR_DIAGNOSTICS:'true', TTS_STABILITY:'0.55'});
  const text='private line？\n[custom private cue] secret';
  await send({text,voice_settings:{stability:0.27}},'privatevoice','','privatekey');
  assert.equal(calls[0].body.text,text);
  assert.deepEqual(JSON.parse(logs[0][1]),{status:'off',stability:0.27,single:false,questionNextLines:[2],joined:0,cues:[]});
});
test('log only automatically applied cues, including one-based position',async t=>{
  const logs=[];
  t.mock.method(console,'info',(...args)=>logs.push(args));
  const {send,calls}=await fixture(t,{DIRECTOR_DIAGNOSTICS:'true',DIRECTOR_ENABLED:'true',
    DIRECTOR_API_KEY:'mock',DIRECTOR_CLIENT_KEY:'test',DIRECTOR_VOICES:'{"A":"restrained"}',
    DIRECTOR_MIXED:'true',TTS_SINGLE_SPEAKER:'true'});
  await send({text:'[custom] 不动。\n（忍住笑）真的啊？\n是啊。'});
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(logs[0][1]).cues,[{clause:1,tag:'holding back laughter'}]);
  assert.equal(calls[0].body.text,'[custom] 不动。\n[holding back laughter] 真的啊？ 是啊。');
});
