/* P0-2 反事实合法性 JS 侧测试：
 * - 必须传完整 needs，缺 needs 不走无约束旁路
 * - 返回目标逐条通过 hardReasons（预算+硬约束）、非负价格、bounds 上下限、推荐资格与真实 decide 第一
 * - 不虚构缺失参数、不给文字档位造小数档位、不改动/冻结原输入也不报错
 * - 网页 normalize/buildCase 把显式 min/max 传进 needs.bounds，权重 0 / 档位项不误传
 * 跑：node web/counterfactual_test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Specpick = require('./engine.js');

let pass = 0, fail = 0;
const tierCase = Specpick.decide({title:'档位',budget:10,weights:{tier:2,x:1},
  directions:{tier:'higher',x:'higher'},bounds:{tier:{min:0,max:1,integer:true}}},
  [['A',1,0],['B',0,1],['C',0,0]].map(([id,tier,x])=>({id,name:id,price:1,tier,x})), 'tier');
const tiers = tierCase.result.moves.filter(m=>m.metric==='tier');
check('显卡档位只能从 0 升到 1', tiers.length===1 && tiers[0].target===1);
const valueItems=deepFreeze([{id:'A',name:'甲',price:10,v:12},{id:'B',name:'乙',price:10,v:8}]);
const choices=(bounds,hard=[])=>Specpick.decide(deepFreeze({title:'明确选项',budget:10,weights:{v:1},
  directions:{v:'higher'},bounds:{v:bounds},hard}),valueItems,'values');
check('无序且重复的目标取改动最小的合法赢家',choices({values:[24,16,8,16]}).result.moves[0].target===16);
check('最近选项违规时跳过',choices({values:[24,16]},[{field:'v',op:'!=',value:16,label:'排除16'}]).result.moves[0].target===24);
check('整数选项同时生效',choices({integer:true,values:[12.5,16]}).result.moves[0].target===16);
check('显式选项都不合适时无解',choices({values:[8,12,16],max:12}).result.moves.length===0);
check('非法选项拦截',[[],[true],['16'],null,[Infinity]].every(values=>choices({values}).errors.length));
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  [OK]   ' + name); }
  else { fail++; console.log('  [FAIL] ' + name + (detail ? ' -> ' + detail : '')); }
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.keys(o).forEach(function (k) { deepFreeze(o[k]); });
  }
  return o;
}

function verifyMoves(label, needs, items) {
  const out = Specpick.decide(needs, items, label);
  check(label + '：输入校验无错误', out.errors.length === 0, JSON.stringify(out.errors));
  const r = out.result;
  r.moves.forEach(function (m) {
    const tag = label + ' 移动 ' + m.metric + '=' + m.target;
    const trial = items.map(function (it) {
      const c = {};
      Object.keys(it).forEach(function (k) { c[k] = it[k]; });
      return c;
    });
    const mod = trial.filter(function (it) { return String(it.id) === r.runner_up.item_id; })[0];
    const origCh = items.filter(function (it) { return String(it.id) === r.runner_up.item_id; })[0];
    mod[m.metric] = m.target;
    check(tag + ' 不虚构原本缺失指标',
      Specpick.toNum(origCh[m.metric]) !== null || (needs.ranks && needs.ranks[m.metric] && mod[m.metric] != null));
    check(tag + ' 通过预算与全部硬约束 hardReasons', Specpick.hardReasons(mod, needs).length === 0,
      Specpick.hardReasons(mod, needs).join('；'));
    check(tag + ' 价格非负', Specpick.toNum(mod.price) >= 0);
    const b = (needs.bounds && needs.bounds[m.metric]) || {};
    if (b.min !== undefined) check(tag + ' >= bounds.min', m.target >= b.min);
    if (b.max !== undefined) check(tag + ' <= bounds.max', m.target <= b.max);
    check(tag + ' 不是文字档位指标', !(needs.ranks && needs.ranks[m.metric] && needs.ranks[m.metric].length));
    const d = Specpick.decide(needs, trial, label + '-rescore');
    check(tag + ' 完整 decide 重算后挑战者真实第一且可推荐',
      d.errors.length === 0 && d.result.winner && d.result.winner.item_id === r.runner_up.item_id &&
      d.result.winner.is_recommendable === true,
      JSON.stringify(d.result.winner && d.result.winner.item_id));
  });
  return r;
}

console.log('\n一、完整 needs 必传与非法输入');
const basicNeeds = { title: 't', budget: 100, weights: { m: 1 }, directions: { m: 'higher' } };
const basicItems = [{ id: 'A', name: '甲', price: 50, m: 10 }, { id: 'B', name: '乙', price: 50, m: 5 }];
const basicScored = Specpick.scoreItems(basicItems, { m: 1 }, { m: 'higher' });
check('缺少 needs 时不产生任何绕过约束的建议',
  Specpick.counterfactual(basicItems, basicScored[0], basicScored[1]).length === 0);
check('needs 为 null / 空对象时返回空建议',
  Specpick.counterfactual(basicItems, basicScored[0], basicScored[1], null).length === 0 &&
  Specpick.counterfactual(basicItems, basicScored[0], basicScored[1], {}).length === 0);
check('winner / runnerUp 为空时安全返回空数组',
  Specpick.counterfactual(basicItems, null, basicScored[1], basicNeeds).length === 0 &&
  Specpick.counterfactual(basicItems, basicScored[0], null, basicNeeds).length === 0);

console.log('\n二、各类非法反事实目标不得输出');
const badCases = [
  ['5分制不得建议5.0001', {
    title: 't', budget: 1000, weights: { m: 2, price: 1 }, directions: { m: 'higher', price: 'lower' },
    bounds: { m: { min: 1, max: 5 } }
  }, [{ id: 'A', name: '甲', price: 100, m: 5 }, { id: 'B', name: '乙', price: 100, m: 4 }], []],
  ['超预算目标不得返回', {
    title: 't', budget: 100, weights: { price: 1 }, directions: { price: 'higher' }
  }, [{ id: 'A', name: '甲', price: 100 }, { id: 'B', name: '乙', price: 80 }], []],
  ['负价格目标不得返回', {
    title: 't', budget: 100, weights: { price: 1 }, directions: { price: 'lower' }
  }, [{ id: 'A', name: '零元', price: 0 }, { id: 'B', name: '十元', price: 10 }], []],
  ['硬约束 m<=10 不得建议 >10', {
    title: 't', budget: 100, weights: { m: 1 }, directions: { m: 'higher' },
    hard: [{ field: 'm', op: '<=', value: 10, label: 'm不超过10' }]
  }, [{ id: 'A', name: '甲', price: 50, m: 10 }, { id: 'B', name: '乙', price: 50, m: 5 }], []],
  ['硬约束 m<12 与 !=12 时避开禁止精确值', {
    title: 't', budget: 100, weights: { m: 1 }, directions: { m: 'higher' },
    shapes: { m: { shape: 'target', lo: 10, hi: 12, tol: 5 } },
    hard: [{ field: 'm', op: '<', value: 12.0002, label: 'm小于12.0002' }]
  }, [{ id: 'Z', name: '原第一', price: 50, m: 11 }, { id: 'A', name: '挑战者', price: 50, m: 20 }], [12.0002]]
];
badCases.forEach(function (c) {
  const r = verifyMoves(c[0], c[1], c[2]);
  check(c[0] + '：无反事实建议或均避开非法目标',
    c[3].length ? r.moves.every(function (m) { return c[3].indexOf(m.target) === -1; }) : r.moves.length === 0,
    JSON.stringify(r.moves));
});

const okBoundary = verifyMoves('恰好等于硬约束边界合法', {
  title: 't', budget: 100, weights: { m: 1 }, directions: { m: 'higher' },
  hard: [{ field: 'm', op: '<=', value: 10, label: 'm不超过10' }]
}, [{ id: 'Z', name: '原第一', price: 50, m: 10 }, { id: 'A', name: '挑战者', price: 50, m: 5 }]);
check('恰好 m=10 合法解仍返回', okBoundary.moves.some(function (m) { return m.metric === 'm' && m.target === 10; }));

const unbounded = verifyMoves('未定义上下限指标不凭空设范围', {
  title: 't', budget: 1000, weights: { m: 2, price: 1 }, directions: { m: 'higher', price: 'lower' }
}, [{ id: 'A', name: '甲', price: 100, m: 5 }, { id: 'B', name: '乙', price: 100, m: 4 }]);
check('无 bounds 的指标可合法建议 >5 的目标', unbounded.moves.some(function (m) { return m.metric === 'm' && m.target > 5; }));

console.log('\n三、输入不可变（深冻结）与 bounds 校验');
const frozenNeeds = deepFreeze(JSON.parse(JSON.stringify({
  title: 't', budget: 100, weights: { m: 1, n: 1 }, directions: { m: 'higher', n: 'higher' },
  bounds: { n: { min: 0, max: 20 } },
  hard: [{ field: 'n', op: '>=', value: 1, label: 'n至少1' }]
})));
const frozenItems = deepFreeze(JSON.parse(JSON.stringify([
  { id: 'A', name: '甲', price: 50, m: 10, n: 3, sources: { m: 'official' } },
  { id: 'B', name: '乙', price: 40, m: 5, n: 2, sources: { m: 'price' } }
])));
let frozeOk = true, frozeMoves = [];
try {
  frozeMoves = Specpick.decide(frozenNeeds, frozenItems, 'frozen').result.moves;
  const fs2 = Specpick.scoreItems(frozenItems, frozenNeeds.weights, frozenNeeds.directions);
  Specpick.counterfactual(frozenItems, fs2[0], fs2[1], frozenNeeds);
} catch (e) {
  frozeOk = false;
}
check('深冻结的 needs / items 在 decide 与 counterfactual 中均不被写入', frozeOk);
check('冻结输入产出的反事实仍全部合法（逐条应用复核）', (function () {
  const res = Specpick.decide(frozenNeeds, frozenItems, 'frozen').result;
  return frozeMoves.every(function (m) {
    const t = frozenItems.map(function (it) {
      const o = {}; Object.keys(it).forEach(function (k) { o[k] = it[k]; }); return o;
    });
    const mod = t.filter(function (it) { return it.id === res.runner_up.item_id; })[0];
    mod[m.metric] = m.target;
    return Specpick.hardReasons(mod, frozenNeeds).length === 0;
  });
})());

check('bounds.min > max 被 validateCase 拦截', Specpick.validateCase({
  title: 't', budget: 100, weights: { m: 1 }, directions: { m: 'higher' }, bounds: { m: { min: 5, max: 1 } }
}, [{ id: 'A', name: '甲', price: 50, m: 3 }]).indexOf('bounds.m 的 min 不能大于 max') !== -1);
check('bounds.min 布尔/NaN 被拦截', Specpick.validateCase({
  title: 't', budget: 100, weights: { m: 1 }, directions: { m: 'higher' }, bounds: { m: { min: true } }
}, [{ id: 'A', name: '甲', price: 50, m: 3 }]).length === 1);

console.log('\n四、网页 normalize / buildCase 传递显式量表范围');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
function grabFunc(name) {
  const i = html.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('找不到函数 ' + name);
  const start = html.indexOf('{', i);
  let depth = 0;
  for (let j = start; j < html.length; j++) {
    if (html[j] === '{') depth++;
    else if (html[j] === '}') { depth--; if (depth === 0) return html.slice(i, j + 1); }
  }
  throw new Error('函数括号不配对：' + name);
}
const uiApi = new Function('Specpick', 'PasteParser', 'ProductSources', 'priceUnit', `
  var state = null;
  function parseRanks(v){
    var arr = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[,，>＞→\\/|]+/);
    return arr.map(function(x){ return String(x).trim(); }).filter(function(x){ return x; });
  }
  function rankList(f){ var r = f.ranks; if(!r || !r.length) r = ['低','中','高']; return r; }
  ${grabFunc('readPrice')}
  ${grabFunc('normalize')}
  ${grabFunc('quoteIssue')}
  ${grabFunc('quotePending')}
  ${grabFunc('buildCase')}
  ${grabFunc('blank')}
  ${grabFunc('tStr')}
  ${grabFunc('tVal')}
  ${grabFunc('tKey')}
  ${grabFunc('toToml')}
  return { normalize: normalize, buildCase: buildCase, blank: blank, toToml: toToml,
    setState: function (s) { state = s; } };
`)(Specpick, require('./paste.js'), require('./sources.js'), function () { return { k: 1 }; });

const mixedQuote = uiApi.blank();
mixedQuote.items = [{id:'A', name:'AirPods 4 标准版/降噪版', price:899, _origin:{label:'本机截图 1',ocr:true}}];
uiApi.setState(uiApi.normalize(mixedQuote));
check('截图版本冲突时保留待核价标记', uiApi.buildCase().items[0].quote_pending === true &&
  uiApi.toToml().items.includes('quote_pending = true'));

const choicesState = {title:'试算',budget:100,priceWeight:0,priceUnit:'cny',hard:[],
  fields:[{key:'vram_gb',type:'number',direction:'higher',weight:3,label:'显存 GB',values:[8,16]}],
  items:[{id:'A',name:'甲',price:10,vram_gb:12},{id:'B',name:'乙',price:10,vram_gb:8}]};
uiApi.normalize(choicesState);
uiApi.setState(choicesState);
const choiceCase=uiApi.buildCase();
check('可选值从网页进入规则',JSON.stringify(choiceCase.needs.bounds.vram_gb.values)==='[8,16]');
check('可选值随 TOML 导出',JSON.stringify(uiApi.toToml()).includes('values = [8, 16]'));
delete choiceCase.needs.bounds;
check('未声明可选显存不生成连续目标',Specpick.decide(choiceCase.needs,choiceCase.items,'board').result.moves.length===0);

const uiState = {
  title: '量表测试', scene: '', budget: 1000, priceWeight: 0, priceUnit: 'cny',
  fields: [
    { key: 'score5', label: '评分（1-5）', type: 'number', direction: 'higher', weight: 3, min: 1, max: 5 },
    { key: 'raw', label: '跑分', type: 'number', direction: 'higher', weight: 2 },
    { key: 'tier', label: '档位', type: 'rank', direction: 'higher', weight: 1, ranks: ['低', '中', '高'], min: 0, max: 2 },
    { key: 'zeroW', label: '零权重带min', type: 'number', direction: 'higher', weight: 0, min: 1, max: 5 }
  ],
  hard: [],
  items: [
    { id: 'A', name: '甲', price: 100, score5: 5, raw: 100, tier: '高', zeroW: 1 },
    { id: 'B', name: '乙', price: 100, score5: 4, raw: 80, tier: '中', zeroW: 5 }
  ]
};
uiApi.normalize(uiState);
uiApi.setState(uiState);
const built = uiApi.buildCase();
check('1-5 量表字段写入 needs.bounds', built.needs.bounds && built.needs.bounds.score5 &&
  built.needs.bounds.score5.min === 1 && built.needs.bounds.score5.max === 5, JSON.stringify(built.needs.bounds));
check('未定义 min/max 的普通字段不被编造 bounds',
  !Object.prototype.hasOwnProperty.call(built.needs.bounds || {}, 'raw'));
check('档位字段与权重 0 字段不进入 needs.bounds',
  !Object.prototype.hasOwnProperty.call(built.needs.bounds || {}, 'tier') &&
  !Object.prototype.hasOwnProperty.call(built.needs.bounds || {}, 'zeroW'));
const uiVerdict = Specpick.decide(built.needs, built.items, 'ui');
check('网页 buildCase 生成的 needs 能通过引擎校验且不产生超 5 分建议',
  uiVerdict.errors.length === 0 && uiVerdict.result.moves.every(function (m) { return m.metric !== 'score5' || m.target <= 5; }),
  JSON.stringify(uiVerdict.errors));
check('页面无解文案已包含指定说明且移除旧的多改条件归因',
  html.indexOf('当前搜索范围内未找到合法的反超方案') !== -1 && html.indexOf('需要同时调整多个条件') === -1);

console.log('\n五、补漏回归：默认量表、toToml 导出 bounds 与随机返回门复核');

const blankNorm = uiApi.normalize(uiApi.blank());
uiApi.setState(blankNorm);
const blankBuilt = uiApi.buildCase();
const blankToml = uiApi.toToml();
check('空白新对比默认综合评分带 min=1/max=5 且进入 needs.bounds',
  blankNorm.fields[0].min === 1 && blankNorm.fields[0].max === 5 &&
  blankBuilt.needs.bounds && blankBuilt.needs.bounds.m1 &&
  blankBuilt.needs.bounds.m1.min === 1 && blankBuilt.needs.bounds.m1.max === 5);
check('toToml 导出 [bounds] 段与结构化上下限',
  blankToml.needs.indexOf('[bounds]') !== -1 &&
  blankToml.needs.indexOf('m1 = { min = 1, max = 5 }') !== -1 &&
  blankToml.needs.indexOf('[bounds]') < (blankToml.needs.indexOf('[[hard]]') === -1 ? 1e9 : blankToml.needs.indexOf('[[hard]]')),
  blankToml.needs);

const onlyRawState = uiApi.normalize({
  title: '无范围普通字段', budget: 1000, priceWeight: 0, priceUnit: 'cny',
  fields: [{ key: 'm1', label: '综合评分（1-5）', type: 'number', direction: 'higher', weight: 3 }],
  hard: [], items: [{ id: 'A', name: '甲', price: 10, m1: 5 }, { id: 'B', name: '乙', price: 10, m1: 4 }]
});
uiApi.setState(onlyRawState);
const onlyRawBuilt = uiApi.buildCase();
const onlyRawToml = uiApi.toToml();
check('无显式 min/max 时即使标签写 1-5 也不猜范围、不导出 [bounds]',
  !onlyRawBuilt.needs.bounds && onlyRawToml.needs.indexOf('[bounds]') === -1);

const partialState = uiApi.normalize({
  title: '单边范围', budget: 1000, priceWeight: 0, priceUnit: 'cny',
  fields: [
    { key: 'lo_only', label: '下限', type: 'number', direction: 'higher', weight: 1, min: 0 },
    { key: 'hi_only', label: '上限', type: 'number', direction: 'lower', weight: 1, max: 10 }
  ],
  hard: [],
  items: [{ id: 'A', name: '甲', price: 10, lo_only: 5, hi_only: 3 },
          { id: 'B', name: '乙', price: 10, lo_only: 3, hi_only: 6 }]
});
uiApi.setState(partialState);
const partialToml = uiApi.toToml();
check('toToml 支持仅 min 或仅 max 的 bounds 行',
  partialToml.needs.indexOf('lo_only = { min = 0 }') !== -1 &&
  partialToml.needs.indexOf('hi_only = { max = 10 }') !== -1, partialToml.needs);

// 随机配置模糊测试：静默统计违规，不刷逐条 OK 日志
let seed = 20261227;
function rand() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function pick(arr) { return arr[Math.floor(rand() * arr.length)]; }
let fuzzChecked = 0, fuzzViolations = [];
const fuzzOps = ['<=', '>=', '<', '>', '!=', '==', 'in', 'not_in'];
for (let c = 0; c < 150; c++) {
  const ms = ['m1', 'm2', 'm3'];
  const needs = { title: 'js-fuzz-' + c, budget: pick([50, 80, 100, 120]), weights: {}, directions: {}, hard: [] };
  ms.forEach(function (m) {
    needs.weights[m] = pick([1, 2, 3, 4]);
    needs.directions[m] = rand() < 0.5 ? 'higher' : 'lower';
  });
  if (rand() < 0.4) { needs.weights.price = 1; needs.directions.price = 'lower'; }
  if (rand() < 0.7) {
    needs.bounds = {};
    const m = pick(ms);
    const b = {};
    if (rand() < 0.8) b.min = pick([0, 1, 2]);
    if (rand() < 0.8) b.max = pick([5, 8, 10]);
    if (Object.keys(b).length) needs.bounds[m] = b;
    if (!Object.keys(needs.bounds).length) delete needs.bounds;
  }
  if (rand() < 0.35) {
    const f = pick(ms), op = pick(fuzzOps);
    const v = (op === 'in' || op === 'not_in') ? [2, 5, 8] : pick([2, 5, 8]);
    needs.hard.push({ field: f, op: op, value: v, label: f + op + v });
  }
  const items = [0, 1, 2, 3].map(function (i) {
    const it = { id: String.fromCharCode(65 + i), name: '候选' + i, price: pick([40, 60, 80, 100, 110]) };
    ms.forEach(function (m) { it[m] = rand() < 0.15 ? null : Math.round(rand() * 1000) / 100; });
    return it;
  });
  const out = Specpick.decide(needs, items, 'js-fuzz-' + c);
  if (out.errors.length) { fuzzViolations.push(c + ':unexpected validation errors'); continue; }
  const r = out.result;
  r.moves.forEach(function (m) {
    fuzzChecked++;
    const trial = items.map(function (it) {
      const o = {}; Object.keys(it).forEach(function (k) { o[k] = it[k]; }); return o;
    });
    const mod = trial.filter(function (it) { return String(it.id) === r.runner_up.item_id; })[0];
    mod[m.metric] = m.target;
    if (Specpick.hardReasons(mod, needs).length) fuzzViolations.push(c + ':' + m.metric + ' hard');
    if (Specpick.toNum(mod.price) < 0) fuzzViolations.push(c + ':' + m.metric + ' neg price');
    const b = (needs.bounds && needs.bounds[m.metric]) || {};
    if (b.min !== undefined && m.target < b.min) fuzzViolations.push(c + ':' + m.metric + ' below min');
    if (b.max !== undefined && m.target > b.max) fuzzViolations.push(c + ':' + m.metric + ' above max');
    const d = Specpick.decide(needs, trial, 'js-fuzz-rescore');
    if (d.errors.length || !d.result.winner || d.result.winner.item_id !== r.runner_up.item_id || !d.result.winner.is_recommendable) {
      fuzzViolations.push(c + ':' + m.metric + ' not real winner');
    }
  });
}
check('JS 150 组随机配置全部返回目标均通过 verifyWith 等价复查（至少验证 100 条 move）',
  fuzzChecked >= 100 && fuzzViolations.length === 0, fuzzViolations.slice(0, 5).join('；'));

console.log('\n共 ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
process.exit(fail ? 1 : 0);
