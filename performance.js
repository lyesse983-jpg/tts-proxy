'use strict';
const catalog = require('./cues.json');
const gates = {
  kiss:/亲|吻/, intimate:/亲|吻|舔|吮/, impact:/拍打|打屁股|巴掌|掌掴/,
  wet:/水声|湿响/, breath:/喘|气息|呼吸急促|闷哼|呻吟/,
  effects:/雷声|脚步|开门|门响|鼓掌|猫头鹰|树枝|拉链|狗叫/,
  role:/口音|扮演|海盗|侦探/, experimental:/紧张|害怕|激动|跑上楼|不耐烦|强装/
};
const groupOf = new Map(Object.entries(catalog).flatMap(([g,list])=>list.map(t=>[t,g])));
function choices(env,text) {
  return Object.fromEntries(Object.entries(catalog).filter(([g])=>{
    if (!Object.hasOwn(gates,g)) return true;
    const on = g==='kiss' ? env.DIRECTOR_KISS : env['DIRECTOR_'+g.toUpperCase()];
    return on==='true' && gates[g].test(text);
  }));
}
const actionMap = new Map([
  ['忍住笑','holding back laughter'],['忍着笑','holding back laughter'],
  ['憋笑','holding back laughter'],['含着笑说','smiling'],['轻笑','chuckles'],
  ['没忍住笑了','chuckles'],['闷笑一声','闷笑一声'],['叹气','sighs'],
  ['轻轻叹了口气','轻轻叹了口气'],['清了清嗓子','clears throat'],
  ['深吸一口气','inhales deeply'],['呼气','exhales'],['耳语','whispers'],
  ['脚步声','footsteps'],['雷声','thunder rumbling'],['鼓掌','clapping'],
  ['狗叫','dog barking'],['拉链声','zipper opening'],['开门声','door creaking'],
  ['喘着气','喘着气'],['轻喘','pants softly'],['水声','wet squelch'],
  ['拍打屁股','loud spank'],['亲了一下','kiss'],['亲吻','kiss']
]);
const token = /[（(]([^()（）\n]{1,48})[）)]/gu;
function actionCue(s) {
  for (const [,name] of s.matchAll(token)) if (actionMap.has(name)) return actionMap.get(name);
}
function allowed(groups, cue, before, line, previous) {
  const g=groupOf.get(cue);
  if (!g || !Object.hasOwn(groups,g)) return false;
  if (Object.hasOwn(gates,g) && !gates[g].test(before)) return false;
  if (/pause|停顿|hesitates/.test(cue) && /…|\.{3}/.test(previous.slice(-5)+line.slice(0,5))) return false;
  if (/laugh|笑|chuckles|snorts/.test(cue) && /哈哈|嘿嘿|呵呵/.test(line)) return false;
  if (cue==='sleepy' && !/困|打哈欠|睁不开眼|我想睡/.test(before+line)) return false;
  return true;
}
const stage=/^(?:深吻|连续亲吻|舔吻|舔舐|轻咬后吮吸|拍打声|连续拍打|湿响|急促喘息|呼吸急促|闷哼|呻吟|脚步渐近|猫头鹰叫|树枝折断|英式口音|法式口音|澳大利亚口音|爱尔兰口音|海盗口音|扮演侦探|紧张|害怕|跑上楼|渐渐不耐烦|强装镇定|激动)$/u;
module.exports={choices,actionMap,actionCue,allowed,stage};
