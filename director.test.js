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
  assert.equal(await run(s,[[0,'daily','not-a-cue'],[1,'close','kiss']]),s);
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
  const payload={...input,text:'好啊。'};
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

test('worldbook actions, punctuation, authentic corrections and no forced laugh',async()=>{
  assert.equal(await run('（忍住笑）你倒是挺了解我的。嗯。',[]),'[holding back laughter] 你倒是挺了解我的。嗯。');
  assert.equal(await run('我哪儿有……不是，你真亲啊？',[[1,'tease','pause']]),'我哪儿有……不是，你真亲啊？');
  assert.equal(await run('哈哈哈，你真行。',[[0,'tease','laughs']]),'哈哈哈，你真行。');
  assert.equal(await run('晚安。（亲了一下）',[],{DIRECTOR_KISS:'true'}),'晚安。[kiss]');
  assert.equal(await run('你去睡吧。',[[0,'daily','sleepy']]),'你去睡吧。');
});
test('whole scripts pass through by default, opt-in mixed preserves tagged lines',async()=>{
  const s='[轻轻叹了口气] 瑞瑞，你真是……\n（忍住笑）你倒是挺了解我的。';
  assert.equal(await run(s,[]),s);
  assert.equal(await run(s,[],{DIRECTOR_MIXED:'true'}),s.replace('（忍住笑）','[holding back laughter] '));
});
test('separate switches and explicit directions required for effects',async()=>{
  const pairs=[
    ['EFFECTS','雷声','thunder rumbling'],['BREATH','轻喘','pants softly'],
    ['WET','水声','wet squelch'],['IMPACT','拍打屁股','loud spank'],
    ['INTIMATE','深吻','deep wet kiss'],['ROLE','英式口音','British accent'],
    ['EXPERIMENTAL','紧张','tense, cautious']
  ];
  for (const [key,stage,tag] of pairs) {
    const opts={['DIRECTOR_'+key]:'true'};
    const plan=[[0,'close',tag]];
    const source='（'+stage+'）听见了吗？';
    assert.equal(await run(source,plan,opts),'['+tag+'] 听见了吗？');
    assert.equal(await run(source,plan),'听见了吗？');
    assert.equal(await run('听见了吗？',plan,opts),'听见了吗？');
  }
});
test('expanded vocabulary and protected dialogue',async()=>{
  for (const t of ['smiling','curious','breathy','hesitates','闷笑一声','exhales','deadpan','laughs']) {
    assert.equal(await run('听听看。',[[0,'daily',t]]),'['+t+'] 听听看。');
  }
  assert.equal(await run('你真行。',[[0,'daily','softly] 改写 [']]),'你真行。');
  assert.equal(await run('嗯。',['改写']), '嗯。');
});

test('wrapped outputs, numeric strings, fenced JSON and partial valid plans', async()=>{
  for (const content of ['\x60\x60\x60json\n[["0","tease","[smiling]"]]\n\x60\x60\x60',
    '{"plan":[{"index":0,"mode":"tease","tag":"smiling"}]}',
    '[0,"tease","smiling"]','[null,[0,"tease","smiling"]]']) {
    const out=await director(env,async()=>({ok:true,json:async()=>({choices:[{message:{content}}]})}))({...input,text:'还真点头啊？'});
    assert.equal(out.text,'[smiling] 还真点头啊？');
  }
});
test('fallback codes do not reveal content',async()=>{
  for(const [mock,reason] of [
    [async()=>{throw Error('private')},'network'],
    [async()=>({ok:true,json:async()=>{throw Error('private')}}),'response'],
    [async()=>answer({bad:true}),'shape'],
    [async()=>({ok:true,json:async()=>({})}),'empty'],
    [async()=>({ok:true,json:async()=>({choices:[{message:{content:'private'}}]})}),'json'],
    [async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length'}]})}),'truncated']
  ]) {
    const out=await director(env,mock)({...input,text:'原文'});
    assert.deepEqual(out,{text:'原文',status:'fallback_'+reason});
  }
});

test('request JSON object only from director, preserve empty and reject broken plans',async()=>{
  for (const [content,status] of [
    ['{"plan":[]}', 'unchanged'],
    ['<think>ignored</think>\n{"plan":[[0,"daily","curious"]]}','applied'],
    ['输出：{"plan":[[0,"daily","curious"]]}。','applied'],
    ['{"plan":[]}{"plan":[]}', 'fallback_json'],
    ['{"plan":[[0,"daily","curious"]]', 'fallback_json']
  ]) {
    let request, calls=0;
    const out=await director(env, async (_,opts)=>{
      calls++; request=JSON.parse(opts.body);
      return {ok:true,json:async()=>({choices:[{message:{content}}]})};
    })({...input,text:'怎么了？'});
    assert.equal(calls,1);
    assert.deepEqual(request.response_format,{type:'json_object'});
    assert.match(request.messages[0].content, /"plan"/);
    assert.equal(out.status,status);
    assert.equal(out.text,status==='applied'?'[curious] 怎么了？':'怎么了？');
  }
});

test('ordinary descriptions reach the director, explicit verbatim requests stay local',async()=>{
  let calls=0;
  const direct=director(env,async()=>{calls++;return answer([])});
  for (const text of ['逐字逐句地描述一幅画。','逐字检查。','“cool, smooth”\n逐字逐句地分析这段文字。']) {
    assert.deepEqual(await direct({...input,text}),{text,status:'unchanged'});
  }
  for (const text of ['请逐字朗读。','逐字逐句地念给我听。','请逐字读出以下文字。']) {
    assert.deepEqual(await direct({...input,text}),{text,status:'bypass_verbatim'});
  }
  assert.equal(calls,3);
});

test('explicit short reaction is local even with an unavailable model',async()=>{
  let calls=0;
  const direct=director(env,async()=>{calls++;throw Error()});
  const out=await direct({...input,text:'（忍住笑）你怎么每次干了坏事，都这么理直气壮。'});
  assert.equal(calls,0);
  assert.equal(out.status,'applied_local');
  assert.equal(out.text,'[holding back laughter] 你怎么每次干了坏事，都这么理直气壮。');
});
test('long text keeps explicit reactions on timeout and never retries',async()=>{
  let calls=0;
  const direct=director({...env,DIRECTOR_TIMEOUT_MS:'20'},(_,opts)=>new Promise((resolve,reject)=>{
    calls++;
    opts.signal.addEventListener('abort',()=>reject(Error()));
  }));
  const line='你怎么每次干了坏事，都这么理直气壮。'.repeat(3);
  const out=await direct({...input,text:'（忍住笑）'+line});
  assert.equal(calls,1);
  assert.equal(out.status,'local_timeout');
  assert.equal(out.text,'[holding back laughter] '+line);
});

test('trace includes only final approved cues and skips rejected proposals',async()=>{
  const out=await director({...env,DIRECTOR_DIAGNOSTICS:'true'},async()=>answer([[0,'daily','private'],[1,'daily','curious']]))({...input,text:'听见了。怎么了？'});
  assert.deepEqual(out.cues,[{clause:2,tag:'curious'}]);
});

test('dynamic prompt is smaller, keeps enabled effects and does not alter source',async()=>{
  const payload={...input,text:'（雷声）你听见了吗？我在想，今天是不是要下雨。出门的时候还是把伞带上吧。'};
  const samples=[];
  for(const dynamic of ['true','false']){
    const metrics={};
    const direct=director({...env,DIRECTOR_EFFECTS:'true',DIRECTOR_DYNAMIC:dynamic},async(_,opts)=>{
      const system=JSON.parse(opts.body).messages[0].content;
      assert.ok(system.includes('thunder rumbling'));
      assert.ok(!system.includes('pirate voice'));
      samples.push({size:Buffer.byteLength(opts.body),metrics});
      return answer([]);
    });
    const out=await direct({...payload,metrics});
    assert.equal(out.text,'[thunder rumbling] 你听见了吗？我在想，今天是不是要下雨。出门的时候还是把伞带上吧。');
    assert.ok(metrics.waitMs>=metrics.headersMs);
    assert.ok(Object.values(metrics).every(Number.isFinite));
  }
  assert.ok(samples[0].size<samples[1].size);
  assert.ok(samples[0].metrics.candidates<samples[1].metrics.candidates);
});
test('timeout reports wait and configured deadline without inventing a response',async()=>{
  const metrics={};
  const direct=director({...env,DIRECTOR_TIMEOUT_MS:'15'},(_,o)=>new Promise((resolve,reject)=>
    o.signal.addEventListener('abort',()=>reject(Error()))));
  const out=await direct({...input,text:'普通对白。',metrics});
  assert.equal(out.status,'timeout');
  assert.equal(metrics.timeoutMs,15);
  assert.ok(metrics.waitMs>0);
  assert.equal(metrics.headersMs,undefined);
});

test('empty, fully filtered and partially accepted plans have distinct counts',async()=>{
  for(const [plan,accepted] of [
    [[],0], [[[0,'sincere','softly']],0],
    [[[0,'sincere','softly'],[1,'tease','teasing']],1],
    [[[1,'tease','teasing'],[1,'tease','smiling'],[77,'daily','curious']],1]
  ]){
    const metrics={};
    const out=await director(env,async(_,opts)=>{
      const system=JSON.parse(opts.body).messages[0].content;
      assert.match(system,/候选原样选：.*\bteasing\b/);
      return answer(plan);
    })({...input,text:'真的。你倒挺会给自己放假的。',metrics});
    assert.equal(metrics.proposed,plan.length);
    assert.equal(metrics.accepted,accepted);
    assert.equal(metrics.filtered,plan.length-accepted);
    assert.equal(out.status,accepted?'applied':'unchanged');
  }
});
test('a local reaction replacing a model suggestion does not count as model acceptance',async()=>{
  const metrics={};
  const out=await director(env,async()=>answer([[0,'daily','softly']]))({
    ...input,text:'（忍住笑）我看见了。'+'今天的游戏还没打开。'.repeat(4),metrics});
  assert.equal(out.status,'applied');
  assert.equal(metrics.accepted,0);
  assert.equal(metrics.filtered,1);
});

test('two short rows and localized fields normalize without exposing dialogue',async()=>{
  for(const plan of [[[0,'curious'],[1,'teasing']],
    [{'序号':0,'档位':'日常','提示':'curious'},{i:1,tag:'teasing'}]]){
    const metrics={};
    const out=await director(env,async()=>answer({plan}))({...input,metrics,text:'你听到了？你听得倒挺清楚。'});
    assert.equal(metrics.proposed,2);
    assert.equal(metrics.accepted,1);
    assert.equal(out.text,'[curious] 你听到了？你听得倒挺清楚。');
  }
});
test('invalid shape exposes only fixed reasons and keeps original text',async()=>{
  const metrics={};
  const out=await director(env,async()=>answer([[0,'secret','curious'],[20,'daily','secret']]))({...input,metrics,text:'原话。'});
  assert.equal(out.status,'fallback_shape');
  assert.equal(out.text,'原话。');
  assert.deepEqual(metrics.invalid,{mode:1,index:1});
  assert.ok(!JSON.stringify(metrics).includes('secret'));
});
