/* 测试辅助：从 web/index.html 抽取真实的 normalize / buildCase / toToml / blank /
 * CASES / PLAN_PRESETS / applyPlan / sanitizePlan，在 Node 沙箱里跑真实网页导出逻辑。
 * 供 tests/test_web_toml_roundtrip.py 调用；本身不是浏览器脚本，不参与打包。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const rootDir = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(rootDir, 'web', 'index.html'), 'utf8');
const Specpick = require(path.join(rootDir, 'web', 'engine.js'));
const PasteParser = require(path.join(rootDir, 'web', 'paste.js'));
const ProductSources = require(path.join(rootDir, 'web', 'sources.js'));

function grabBalanced(startIdx) {
  const open = html[startIdx];
  const close = open === '{' ? '}' : (open === '[' ? ']' : null);
  if (!close) throw new Error('起始字符不是括号：' + open);
  let depth = 0;
  for (let j = startIdx; j < html.length; j++) {
    if (html[j] === open) depth++;
    else if (html[j] === close) {
      depth--;
      if (depth === 0) return html.slice(startIdx, j + 1);
    }
  }
  throw new Error('括号不配对，位置 ' + startIdx);
}

function grabFunc(name) {
  const marker = 'function ' + name + '(';
  const i = html.indexOf(marker);
  if (i < 0) throw new Error('找不到函数 ' + name);
  const b = html.indexOf('{', i);
  return html.slice(i, b) + grabBalanced(b);
}

function grabVar(name) {
  const marker = 'var ' + name + ' = ';
  const i = html.indexOf(marker);
  if (i < 0) throw new Error('找不到变量 ' + name);
  const start = i + marker.length;
  return html.slice(start, start + grabBalanced(start).length);
}

function makeApi() {
  const sandbox = new Function('Specpick', 'PasteParser', 'ProductSources', '$', 'window', `
    var state = null;
    var PRICE_UNITS = ${grabVar('PRICE_UNITS')};
    var CASES = ${grabVar('CASES')};
    var PLAN_PRESETS = ${grabVar('PLAN_PRESETS')};
    var PLAN_RULE_TEXT = ${grabVar('PLAN_RULE_TEXT')};
    var PLAN_RULES = Object.keys(PLAN_RULE_TEXT);
    var OP_TEXT = ${grabVar('OP_TEXT')};
    function snapshot(){}
    function renderForm(){}
    function saveNow(){}
    function save(){}
    function run(){}
    function toast(){}
    ${grabFunc('priceUnit')}
    ${grabFunc('readPrice')}
    ${grabFunc('parseRanks')}
    ${grabFunc('rankList')}
    ${grabFunc('normalize')}
    ${grabFunc('blank')}
    ${grabFunc('quoteIssue')}
    ${grabFunc('quotePending')}
    ${grabFunc('buildCase')}
    ${grabFunc('tStr')}
    ${grabFunc('tVal')}
    ${grabFunc('tKey')}
    ${grabFunc('toToml')}
    ${grabFunc('applyPlan')}
    ${grabFunc('planKeyOf')}
    ${grabFunc('hardNum')}
    ${grabFunc('sanitizeHards')}
    ${grabFunc('sanitizePlan')}
    return {
      normalize: normalize, buildCase: buildCase, toToml: toToml, blank: blank,
      CASES: CASES, PLAN_PRESETS: PLAN_PRESETS, applyPlan: applyPlan,
      sanitizePlan: sanitizePlan,
      getState: function(){ return state; },
      setState: function(s){ state = s; }
    };
  `)(Specpick, PasteParser, ProductSources, function () { return null; }, { innerWidth: 1200 });
  return sandbox;
}

function runExport(name, rawState, mutateAfterNormalize) {
  const api = makeApi();
  const s = api.normalize(JSON.parse(JSON.stringify(rawState)));
  api.setState(s);
  if (mutateAfterNormalize) mutateAfterNormalize(api);
  const built = api.buildCase();
  const toml = api.toToml();
  return {
    name: name,
    needs: built.needs,
    items: built.items,
    tomlNeeds: toml.needs,
    tomlItems: toml.items,
    stateFields: s.fields
  };
}

function clone(x) { return JSON.parse(JSON.stringify(x)); }

function buildScenarios() {
  const list = [];

  const b1 = clone(makeApi().blank());
  b1.priceWeight = 0;
  b1.items = [
    { id: 'A', name: '甲', price: 100, m1: 5 },
    { id: 'B', name: '乙', price: 100, m1: 4 },
    { id: 'C', name: '丙', price: 100, m1: 3 }
  ];
  list.push({ name: 'blank_default_1_5', state: b1, expectedBounds: { m1: { min: 1, max: 5 } } });

  const kitchen = clone(makeApi().CASES.kitchen.data);
  list.push({
    name: 'kitchen_case', state: kitchen,
    expectedBounds: { footprint: { min: 1, max: 5 }, easy_clean: { min: 1, max: 5 } }
  });

  list.push({ name: 'laptop_case', state: clone(makeApi().CASES.laptop.data), expectedBounds: {} });
  list.push({ name: 'gpu_case', state: clone(makeApi().CASES.gpu.data), expectedBounds: {
    tier: { min: 0, max: 1, integer: true }, vram_gb: { values: [8, 16] }, fan_count: { values: [2, 3] }
  } });

  list.push({
    name: 'custom_mixed_bounds',
    state: {
      caseId: 'custom_mixed', title: '混合上下限与无界指标', scene: '', budget: 500, priceWeight: 1, priceUnit: 'cny',
      fields: [
        { key: 's10', label: '评分（1-10）', type: 'number', direction: 'higher', weight: 4, min: 1, max: 10 },
        { key: 'lo_only', label: '只设下限', type: 'number', direction: 'higher', weight: 2, min: 0 },
        { key: 'hi_only', label: '只设上限', type: 'number', direction: 'lower', weight: 2, max: 50 },
        { key: 'u_raw', label: '用户写1-5但未配范围', type: 'number', direction: 'higher', weight: 3 },
        { key: 'r1', label: '档位', type: 'rank', direction: 'higher', weight: 2, ranks: ['低', '中', '高'] },
        { key: 'txt', label: '材质', type: 'text', direction: 'higher', weight: 0 }
      ],
      hard: [{ field: 'u_raw', op: '!=', value: 33, label: 'u_raw 不能等于 33' }],
      items: [
        { id: 'A', name: '甲', price: 100, s10: 8, lo_only: 10, hi_only: 20, u_raw: 20, r1: '高', txt: '钢' },
        { id: 'B', name: '乙', price: 120, s10: 5, lo_only: 8, hi_only: 30, u_raw: 30, r1: '中', txt: '塑' },
        { id: 'C', name: '丙', price: 90, s10: 6, lo_only: 12, hi_only: 25, u_raw: 40, r1: '中', txt: '钢' },
        { id: 'D', name: '丁', price: 700, s10: 10, lo_only: 30, hi_only: 10, u_raw: 50, r1: '高', txt: '铝' }
      ]
    },
    expectedBounds: { s10: { min: 1, max: 10 }, lo_only: { min: 0 }, hi_only: { max: 50 } }
  });

  list.push({
    name: 'quoted_keys',
    state: {
      caseId: 'quoted_keys', title: '含中文和点的字段键', scene: '导出键名转义验证', budget: 2000, priceWeight: 1, priceUnit: 'cny',
      fields: [
        { key: '评分A', label: '评分A', type: 'number', direction: 'higher', weight: 3, min: 0, max: 5 },
        { key: 's.core', label: '核心分', type: 'number', direction: 'higher', weight: 2 },
        { key: 'r-ank', label: '档位', type: 'rank', direction: 'higher', weight: 1, ranks: ['低', '中', '高'] }
      ],
      hard: [{ field: '评分A', op: '<=', value: 5, label: '评分不超过 5' }],
      items: [
        { id: 'A', name: '甲', price: 300, '评分A': 4.5, 's.core': 70, 'r-ank': '高' },
        { id: 'B', name: '乙', price: 350, '评分A': 3.5, 's.core': 85, 'r-ank': '中' },
        { id: 'C', name: '丙', price: 400, '评分A': 4.0, 's.core': 65, 'r-ank': '高' }
      ]
    },
    expectedBounds: { '评分A': { min: 0, max: 5 } }
  });

  const vp = clone(makeApi().blank());
  vp.caseId = 'vp_case';
  vp.priceUnit = 'vp';
  vp.budget = 1000;   // 1000 点券 = 100 元
  vp.priceWeight = 1;
  vp.hard = [{ field: 'price', op: '<=', value: 900, label: '不超过 900 点券' }];
  vp.items = [
    { id: 'A', name: '甲', price: 800, m1: 4.5 },
    { id: 'B', name: '乙', price: 600, m1: 5 },
    { id: 'C', name: '丙', price: 500, m1: 3 }
  ];
  list.push({ name: 'vp_price_unit', state: vp, expectedBounds: { m1: { min: 1, max: 5 } } });

  // 走真实 applyPlan（替换与合并）后，预设字段上的显式 min/max 仍进入 needs.bounds
  const tplState = {
    caseId: 'tpl_case', title: '模板字段范围透传', scene: '', budget: 1000, priceWeight: 1, priceUnit: 'cny',
    fields: [{ key: 'old_f', label: '旧项', type: 'number', direction: 'higher', weight: 1 }],
    hard: [], items: [{ id: 'A', name: '甲', price: 100, old_f: 5 }, { id: 'B', name: '乙', price: 120, old_f: 3 }]
  };
  const tplPreset = {
    fields: [{ key: 'tpl_scale', label: '模板量表（1-5）', type: 'number', direction: 'higher', shape: 'span', weight: 4, min: 1, max: 5 }],
    hards: [], notes: '', traps: [], keyMap: {}
  };
  list.push({
    name: 'template_apply_bounds',
    state: tplState,
    expectedBounds: { tpl_scale: { min: 1, max: 5 } },
    after: function (api) {
      api.applyPlan(JSON.parse(JSON.stringify(tplPreset)), false);
      const st = api.getState();
      st.items[0].tpl_scale = 4.2;
      st.items[1].tpl_scale = 4.8;
      st.items.push({ id: 'C', name: '丙', price: 90, tpl_scale: 3.1 });
    }
  });

  const phState = {
    caseId: 'phone_tpl', title: '手机模板无固定分制', scene: '', budget: 6000, priceWeight: 0, priceUnit: 'cny',
    fields: [], hard: [], items: []
  };
  const phoneP = clone(makeApi().PLAN_PRESETS.phone);
  list.push({
    name: 'phone_template_apply',
    state: phState,
    expectedBounds: {},
    after: function (api) {
      api.applyPlan({ fields: phoneP.fields, hards: phoneP.hards, notes: phoneP.notes, traps: phoneP.traps, keyMap: {} }, false);
      const st = api.getState();
      st.items = [
        { id: 'A', name: '甲机', price: 3999, ph_price: 3999, ph_weight: 190, ph_screen: 6.7, ph_battery: 5000, ph_charge: 80, ph_storage: 256, ph_refresh: 120 },
        { id: 'B', name: '乙机', price: 4299, ph_price: 4299, ph_weight: 210, ph_screen: 6.5, ph_battery: 4500, ph_charge: 67, ph_storage: 256, ph_refresh: 90 },
        { id: 'C', name: '丙机', price: 3699, ph_price: 3699, ph_weight: 180, ph_screen: 6.1, ph_battery: 4300, ph_charge: 66, ph_storage: 128, ph_refresh: 60 }
      ];
    }
  });

  const out = list.map(function (cfg) {
    return runExport(cfg.name, cfg.state, cfg.after || null);
  });
  // 附带每张期望的 bounds 配置（仅测试断言用，不进引擎输入）
  out.forEach(function (row, i) { row.expectedBounds = list[i].expectedBounds; });
  return out;
}

function buildAudit() {
  const api = makeApi();
  const blankNorm = api.normalize(clone(api.blank()));
  const caseFields = {};
  Object.keys(api.CASES).forEach(function (k) {
    caseFields[k] = api.normalize(clone(api.CASES[k].data)).fields;
  });

  // 用户在名称里写了 1-5 / 1-10，但没有显式 min/max：buildCase 绝不能靠正则猜出 bounds
  const noGuessState = api.normalize({
    caseId: 'no_guess', title: '不按标签猜范围', budget: 1000, priceWeight: 0,
    fields: [
      { key: 'u1', label: '综合评分（1-5）', type: 'number', direction: 'higher', weight: 3 },
      { key: 'u2', label: '硬度（1-10 分）', type: 'number', direction: 'higher', weight: 2 }
    ],
    hard: [],
    items: [{ id: 'A', name: '甲', price: 100, u1: 5, u2: 8 }, { id: 'B', name: '乙', price: 100, u1: 4, u2: 6 }]
  });
  api.setState(noGuessState);
  const noGuessBuilt = api.buildCase();

  // 自动录入/AI 生成的字段经 sanitizePlan 后同样不按 label 猜范围
  const autoPlan = api.sanitizePlan({
    fields: [
      { key: 'score', label: '综合评分（1-5）', rule: 'number|higher|span', weight: 5 },
      { key: 'life', label: '续航（1-10 分）', rule: 'number|higher|span', weight: 4 }
    ]
  }, []);

  return {
    blankFields: blankNorm.fields,
    caseFields: caseFields,
    planPresets: api.PLAN_PRESETS,
    noGuessBounds: noGuessBuilt.needs.bounds || null,
    autoPlanFields: autoPlan.fields
  };
}

const mode = process.argv[2];
if (mode === 'all') {
  process.stdout.write(JSON.stringify({ scenarios: buildScenarios(), audit: buildAudit() }));
} else {
  console.error('未知模式：' + mode);
  process.exit(2);
}
