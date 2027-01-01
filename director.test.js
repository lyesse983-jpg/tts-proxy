const test = require('node:test');
const assert = require('node:assert/strict');
const director = require('./director');
const { Readable } = require('node:stream');
const { Response } = require('node-fetch');

const env = { DIRECTOR_ENABLED:'true', DIRECTOR_API_KEY:'ai', DIRECTOR_CLIENT_KEY:'tts',
  DIRECTOR_VOICES:'{"A":"restrained","B":"bright"}' };
const input = { voice:'A', apiKey:'tts', model:'eleven_v4', signal:new AbortController().signal };
const answer = plan => ({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(plan)}}]})});
const run = async (text,plan,config={}) => (await director({...env,...config},
  async()=>answer(plan))({...input,text})).text;

test('preserves corrections, sentence boundaries and multilingual dialogue',async()=>{
  const s = '我哪儿有那么没出息……你过来。不是，你真亲啊？';
  assert.equal(await run(s,[[2,'tease','deadpan']]),s.replace('不是','[deadpan] 不是'));
  assert.equal(await run('录音都唔得。Really?',[[0,'jealous','slowly']]),'[slowly] 录音都唔得。Really?');
});
test('no decoration for serious lines or isolated names',async()=>{
  for (const s of ['真的。','我收了','我只选了一次，就是你。','瑞瑞？']) {
    assert.equal(await run(s,[[0,'daily','softly'],[1,'tease','chuckles']]),s);
  }
  assert.equal(await run('我想跟你说件重要的事。',[[0,'sincere','chuckles']]),'我想跟你说件重要的事。');
});
test('short budget, deduplication, cue allowlist and no rewriting',async()=>{
  const s='过来。再说一次。';
  assert.equal(await run(s,[[0,'tease','deadpan'],[1,'close','softly']]),'[deadpan] '+s);
  assert.equal(await run(s,[[0,'daily','laughs'],[1,'close','kiss']]),s);
  assert.equal(await run(s,['改写成另一句话']),s);
  const long=s.repeat(12);
  assert.equal(await run(long,[[0,'daily','softly'],[2,'close','softly']]),'[softly] '+long);
});
test('only known actions removed, kiss gated by switch and nearby action',async()=>{
  const s='（低头看了她一眼，没忍住笑了）你中文理解能力呢？（把人往怀里搂了搂）过来。';
  assert.equal(await run(s,[[0,'tease','chuckles']]),'[chuckles] 你中文理解能力呢？过来。');
  const plan=[[0,'close','kiss']];
  assert.equal(await run('（亲了一下）晚安。',plan),'晚安。');
  assert.equal(await run('（亲了一下）晚安。',plan,{DIRECTOR_KISS:'true'}),'[kiss] 晚安。');
  assert.equal(await run('（我有话要说）晚安。',plan,{DIRECTOR_KISS:'true'}),'（我有话要说）晚安。');
});
test('no paid calls for unconfigured voices, tagged text or unauthorized clients',async()=>{
  let count=0;
  const direct=director(env,async()=>{count++;return answer([])});
  for(const overrides of [{voice:'C'},{apiKey:'unknown'},{text:'[softly] 好'},{model:'other'}])
    await direct({...input,text:'一句话',...overrides});
  assert.equal(count,0);
});
test('timeout and provider errors fall back to full source',async()=>{
  const payload={...input,text:'（轻笑）好啊。'};
  for(const mock of [async()=>({ok:false}),async()=>answer({bad:true}),
    (_,opts)=>new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(Error())))]) {
    const out=await director({...env,DIRECTOR_TIMEOUT_MS:'20'},mock)(payload);
    assert.equal(out.text,payload.text);
  }
});
test('end to end: separate keys and no history in director request, one synthesis',async t=>{
  const calls=[];
  const server=require('./index')(env,async(url,opts)=>{
    calls.push({url,headers:opts.headers,body:JSON.parse(opts.body)});
    if(url.includes('siliconflow'))return answer([[0,'tease','chuckles']]);
    return new Response(Readable.from(['mp3']));
  }).listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  t.after(()=>server.close());
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/text-to-speech/A',{
    method:'POST',headers:{'xi-api-key':'tts','content-type':'application/json'},
    body:JSON.stringify({text:'还真点头啊？',previous_text:'PRIVATE_HISTORY'})});
  assert.equal(await res.text(),'mp3');
  assert.equal(res.headers.get('x-tts-director'),'applied');
  assert.equal(calls.length,2);
  assert.equal(calls[0].headers.Authorization,'Bearer ai');
  assert.equal(calls[0].headers['xi-api-key'],undefined);
  assert.ok(!JSON.stringify(calls[0]).includes('PRIVATE_HISTORY'));
  assert.equal(calls[1].headers.Authorization,undefined);
  assert.equal(calls[1].body.text,'[chuckles] 还真点头啊？');
});
