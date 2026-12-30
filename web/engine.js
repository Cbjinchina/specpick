/* specpick 浏览器引擎：与 specpick/engine.py 一一对应的纯函数实现。
 *
 * 这是「同一套算法」的第二个实现，存在的唯一理由是让手机浏览器无需 Python
 * 也能离线裁决。web/verify.py 会用 Python 权威实现逐案例交叉校验本文件，
 * 任何算法改动必须两边同步，否则 CI 会失败。
 *
 * 零依赖：浏览器用 <script src>，Node 用 require()。不使用随机数、时间、网络。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Specpick = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------------- 数值规范（与 engine.py 完全一致） ----------------
   * 只有 IEEE-754 有限数参与计算，且 |x| <= 1e12；NaN/Infinity/布尔值视为无效。
   * half-even 舍入用 BigInt 对浮点数的精确二进制有理值做整数除法，
   * 不经过 x*10^n，也不依赖 Math.round / 内置 toFixed 的舍入规则。
   * 负零统一归一为 +0；|x| >= 1e15 时原样返回。
   */
  var MAX_ABS = 1e12;
  var ROUND_EXACT_LIMIT = 1e15;
  var LN2 = 0.6931471805599453;
  var LN10 = 2.302585092994046;
  // P0-1：可推荐的最低数据完整度门槛（产品推荐政策，非统计置信度）。
  // 门槛用未舍入的 avail/totalW 比较，避免展示用的 R4 舍入抬过门槛。
  // 0.6 = 3/5，判定处用交叉相乘 avail*5 >= totalW*3 精确比较，不引入浮点容差。
  var MIN_RECOMMENDATION_COMPLETENESS = 0.6;
  var _roundBuf = new ArrayBuffer(8);
  var _roundDv = new DataView(_roundBuf);

  function roundHalfEven(x, digits) {
    if (typeof x !== 'number' || !isFinite(x)) return x;
    if (x === 0) return 0;
    if (Math.abs(x) >= ROUND_EXACT_LIMIT || digits < 0) return x;
    _roundDv.setFloat64(0, Math.abs(x));
    var hi = _roundDv.getUint32(0);
    var lo = _roundDv.getUint32(4);
    var expBits = (hi >>> 20) & 0x7ff;
    var mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
    var exp;
    if (expBits === 0) {
      exp = -1074;
    } else {
      mant = mant | (1n << 52n);
      exp = expBits - 1075;
    }
    var num = mant, den = 1n;
    if (exp >= 0) num = mant << BigInt(exp);
    else den = 1n << BigInt(-exp);
    var scale = 10n ** BigInt(digits);
    var scaled = num * scale;
    var q = scaled / den;
    var r = scaled % den;
    var twice = r * 2n;
    if (twice > den || (twice === den && (q & 1n) === 1n)) q += 1n;
    var s = q.toString();
    var text;
    if (digits === 0) text = s;
    else {
      while (s.length <= digits) s = '0' + s;
      text = s.slice(0, s.length - digits) + '.' + s.slice(s.length - digits);
    }
    var out = (x < 0 ? -1 : 1) * Number(text);
    return out === 0 ? 0 : out;
  }

  // 保留旧导出名，语义改为统一规范；新代码使用 roundHalfEven。
  var pyRound = roundHalfEven;

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function log10(x) {
    // 与 engine.py 的 _log10 逐运算一致：先 frexp 归约到 [1,2)，再用 atanh 级数。
    var buf = new ArrayBuffer(8);
    var dv = new DataView(buf);
    dv.setFloat64(0, x);
    var hi = dv.getUint32(0);
    var lo = dv.getUint32(4);
    var expBits = (hi >>> 20) & 0x7ff;
    var m, e;
    if (expBits === 0) {
      // 次正规数：乘 2^54 变成正规数再归约
      var sub = x * 18014398509481984;
      var r = frexpParts(sub);
      m = r[0]; e = r[1] - 54;
    } else {
      e = expBits - 1022;
      var mhi = (hi & 0x000fffff) | (1022 << 20);
      dv.setUint32(0, mhi);
      dv.setUint32(4, lo);
      m = dv.getFloat64(0);
    }
    m *= 2.0;
    e -= 1;
    var y = (m - 1.0) / (m + 1.0);
    var y2 = y * y;
    var term = y;
    var total = y;
    for (var k = 1; k < 24; k++) {
      term *= y2;
      total += term / (2 * k + 1);
    }
    var lnM = 2.0 * total;
    return (lnM + e * LN2) / LN10;
  }

  function frexpParts(x) {
    var buf = new ArrayBuffer(8);
    var dv = new DataView(buf);
    dv.setFloat64(0, x);
    var hi = dv.getUint32(0);
    var lo = dv.getUint32(4);
    var expBits = (hi >>> 20) & 0x7ff;
    var e = expBits - 1022;
    var mhi = (hi & 0x000fffff) | (1022 << 20);
    dv.setUint32(0, mhi);
    dv.setUint32(4, lo);
    return [dv.getFloat64(0), e];
  }

  function normNum(x) { return x === 0 ? 0 : x; }

  function pyVal(v) {
    if (Array.isArray(v)) {
      return '[' + v.map(function (x) {
        if (typeof x === 'string') return "'" + x + "'";
        return String(x);
      }).join(', ') + ']';
    }
    return String(v);
  }

  // 与 engine.py 的 to_num 一一对应：抽得出数字就给数字，抽不出给 null（这项没数据）。
  // 支持标准科学计数法（1e5 / 2.5E-2）；非法指数（1e、1e+）整条拒绝，不截前缀。
  var NUM_RE = /[-+]?[0-9][0-9,]*(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?/;
  var SCALE = { '万': 10000, 'w': 10000, 'W': 10000, '千': 1000, 'k': 1000, 'K': 1000 };

  function flatKey(s) { return String(s).replace(/\s+/g, '').toLowerCase(); }

  function isAsciiLetter(ch) {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
  }

  function toNum(value, ranks) {
    if (value === null || value === undefined || typeof value === 'boolean') return null;
    if (typeof value === 'number') {
      if (!isFinite(value) || Math.abs(value) > MAX_ABS) return null;
      return normNum(value);
    }
    if (typeof value !== 'string') return null;
    var text = value.trim();
    if (!text) return null;
    if (ranks && ranks.length) {
      if (!Array.isArray(ranks)) return null;
      var flat = flatKey(text);
      for (var i = 0; i < ranks.length; i++) {
        var key = flatKey(ranks[i]);
        if (key && (key === flat || flat.indexOf(key) !== -1)) return i;
      }
      return null; // 定义了档位就只认档位词，不能把「4」当第 5 档
    }
    var m = NUM_RE.exec(text);
    if (!m) return null;
    var start = m.index;
    // 非法科学计数法（如 e5 / +e5）：数字紧跟在不属于单词的 e/E 后面，整条拒绝
    if (start > 0 && (text.charAt(start - 1) === 'e' || text.charAt(start - 1) === 'E') &&
        (start === 1 || !isAsciiLetter(text.charAt(start - 2)))) {
      return null;
    }
    var num = parseFloat(m[0].replace(/,/g, ''));
    if (!isFinite(num)) return null;
    var tail = text.charAt(m.index + m[0].length);
    if (tail === 'e' || tail === 'E') return null; // 指数部分不完整（1e / 1e+ 等）
    if (hasOwn(SCALE, tail)) num *= SCALE[tail];
    if (!isFinite(num) || Math.abs(num) > MAX_ABS) return null;
    return normNum(num);
  }

  var OPS = {
    '<=': function (a, b) { return a <= b; },
    '<': function (a, b) { return a < b; },
    '>=': function (a, b) { return a >= b; },
    '>': function (a, b) { return a > b; },
    '==': function (a, b) { return a === b; },
    '!=': function (a, b) { return a !== b; },
    'in': function (a, b) { return membership(a, b); },
    'not_in': function (a, b) { return !membership(a, b); }
  };

  function isTable(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function isPlainNumber(v) {
    return typeof v === 'number';
  }

  function valText(v) {
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') {
      if (isNaN(v)) return 'NaN';
      if (!isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
      if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
      return String(v);
    }
    if (Array.isArray(v)) {
      return '[' + v.map(function (x) {
        return typeof x === 'string' ? "'" + x + "'" : valText(x);
      }).join(', ') + ']';
    }
    return String(v);
  }

  function scalarText(v) {
    if (typeof v === 'string') return v.trim();
    return valText(v);
  }

  function scalarEq(a, b) {
    var aNum = isPlainNumber(a), bNum = isPlainNumber(b);
    if (aNum && bNum) return a === b;
    if (typeof a === 'string' && typeof b === 'string') return a.trim() === b.trim();
    if (aNum || bNum) return false; // 数字与不可解析文字不相等，两端一致且不抛异常
    return scalarText(a) === scalarText(b);
  }

  function membership(actual, expected) {
    if (Array.isArray(expected)) {
      return expected.some(function (el) { return scalarEq(actual, el); });
    }
    if (typeof expected === 'string') {
      return scalarText(actual).indexOf(expected.trim()) !== -1;
    }
    return scalarEq(actual, expected);
  }

  function safeOp(op) {
    if (typeof op !== 'string' || !hasOwn(OPS, op)) return null;
    return OPS[op];
  }

  function validateCase(needs, items) {
    if (!isTable(needs)) return ['needs.toml 必须是一个表'];
    var errors = [];
    ['title', 'budget', 'weights', 'directions'].forEach(function (key) {
      if (!hasOwn(needs, key)) errors.push('needs.toml 缺少 ' + key);
    });
    if (hasOwn(needs, 'budget')) {
      var budget = needs.budget;
      if (typeof budget !== 'number' || !isFinite(budget) ||
          Math.abs(budget) > MAX_ABS || budget < 0) {
        errors.push('budget 必须是 0 到 1e12 之间的有限数字');
      }
    }
    var itemList = Array.isArray(items) ? items : [];
    if (!itemList.length) errors.push('items.toml 没有任何 [[item]]');
    var weights = hasOwn(needs, 'weights') ? needs.weights : {};
    var directions = hasOwn(needs, 'directions') ? needs.directions : {};
    if (!isTable(weights)) { errors.push('weights 必须是一个表'); weights = {}; }
    if (!isTable(directions)) { errors.push('directions 必须是一个表'); directions = {}; }
    Object.keys(weights).forEach(function (metric) {
      var weight = weights[metric];
      if (!hasOwn(directions, metric)) errors.push('权重 ' + metric + ' 缺少 directions 方向定义');
      if (directions[metric] !== 'higher' && directions[metric] !== 'lower') {
        errors.push('directions.' + metric + ' 必须是 higher 或 lower');
      }
      if (typeof weight !== 'number' || !isFinite(weight) ||
          weight < 0 || Math.abs(weight) > MAX_ABS) {
        errors.push('weights.' + metric + ' 必须是 0 到 1e12 之间的有限数字');
      }
    });
    var hard = hasOwn(needs, 'hard') ? needs.hard : [];
    if (!Array.isArray(hard)) { errors.push('hard 必须是数组'); hard = []; }
    hard.forEach(function (rule) {
      if (!isTable(rule)) { errors.push('hard 规则必须是表'); return; }
      ['field', 'op', 'value', 'label'].forEach(function (key) {
        if (!hasOwn(rule, key)) errors.push('hard 规则缺少 ' + key);
      });
      var op = hasOwn(rule, 'op') ? rule.op : null;
      if (op !== undefined && op !== null && safeOp(op) === null) {
        errors.push('不支持的操作符：' + valText(op));
      }
    });
    var shapesRaw = hasOwn(needs, 'shapes') ? needs.shapes : null;
    if (shapesRaw !== null && shapesRaw !== undefined && !isTable(shapesRaw)) {
      errors.push('shapes 必须是一个表');
      shapesRaw = {};
    }
    var shapes = shapesRaw || {};
    Object.keys(shapes).forEach(function (metric) {
      var cfg = shapes[metric];
      if (!hasOwn(weights, metric)) {
        errors.push('shapes.' + metric + ' 没有对应的权重项');
        return;
      }
      if (!isTable(cfg)) {
        errors.push('shapes.' + metric + ' 必须是一个表');
        return;
      }
      if (cfg.shape && SHAPES.indexOf(cfg.shape) === -1) {
        errors.push('shapes.' + metric + '.shape 只能是 ' + SHAPES.join(' / '));
      }
      if (shapeOf(cfg) === 'target') {
        ['lo', 'hi', 'tol'].forEach(function (key) {
          var v = cfg[key];
          if (typeof v !== 'number' || !isFinite(v) || Math.abs(v) > MAX_ABS) {
            errors.push('shapes.' + metric + ' 按「越接近越好」算，必须给数字 ' + key);
          }
        });
        var tol = cfg.tol;
        if (typeof tol === 'number' && isFinite(tol) && Math.abs(tol) <= MAX_ABS && tol <= 0) {
          errors.push('shapes.' + metric + '.tol 必须大于 0');
        }
      }
    });
    var boundsRaw = hasOwn(needs, 'bounds') ? needs.bounds : null;
    if (boundsRaw !== null && boundsRaw !== undefined && !isTable(boundsRaw)) {
      errors.push('bounds 必须是一个表');
      boundsRaw = {};
    }
    var boundsTable = boundsRaw || {};
    Object.keys(boundsTable).forEach(function (metric) {
      var cfg = boundsTable[metric];
      if (!hasOwn(weights, metric)) {
        errors.push('bounds.' + metric + ' 没有对应的权重项');
        return;
      }
      if (!isTable(cfg)) {
        errors.push('bounds.' + metric + ' 必须是一个表');
        return;
      }
      var hasMin = hasOwn(cfg, 'min'), hasMax = hasOwn(cfg, 'max');
      if (hasOwn(cfg, 'integer') && typeof cfg.integer !== 'boolean') errors.push('bounds.' + metric + '.integer 必须是布尔值');
      if (hasOwn(cfg, 'values') && !validChoices(cfg.values))
        errors.push('bounds.' + metric + '.values 必须是包含 1 至 64 个有限数字的数组');
      if (!hasMin && !hasMax && cfg.integer !== true && !hasOwn(cfg, 'values')) {
        errors.push('bounds.' + metric + ' 至少需要 min 或 max');
        return;
      }
      var badNum = false;
      ['min', 'max'].forEach(function (key) {
        if (hasOwn(cfg, key) && (typeof cfg[key] !== 'number' || !isFinite(cfg[key]) || Math.abs(cfg[key]) > MAX_ABS)) {
          errors.push('bounds.' + metric + '.' + key + ' 必须是 -1e12 到 1e12 之间的有限数字');
          badNum = true;
        }
      });
      if (!badNum && hasMin && hasMax && Number(cfg.min) > Number(cfg.max)) {
        errors.push('bounds.' + metric + ' 的 min 不能大于 max');
      }
    });
    var ranksRaw = hasOwn(needs, 'ranks') ? needs.ranks : null;
    if (ranksRaw !== null && ranksRaw !== undefined && !isTable(ranksRaw)) {
      errors.push('ranks 必须是一个表');
    } else if (isTable(ranksRaw)) {
      Object.keys(ranksRaw).forEach(function (metric) {
        if (!Array.isArray(ranksRaw[metric])) errors.push('ranks.' + metric + ' 必须是数组');
      });
    }
    itemList.forEach(function (item, i) {
      if (!isTable(item)) {
        errors.push('第 ' + (i + 1) + ' 个候选必须是一个表');
        return;
      }
      ['id', 'name', 'price'].forEach(function (key) {
        if (!hasOwn(item, key)) errors.push('第 ' + (i + 1) + ' 个候选缺少 ' + key);
      });
      // 比较项缺失不算格式错误：缺就是「这项不知道」，打分时跳过该项、
      // 按有效指标权重算加权平均（不再放大），并单独给出数据完整度。
      // 硬约束字段缺失也不终止整组比较：交给 hardReasons 按候选逐一淘汰。
    });
    return errors;
  }

  function compare(actual, op, expected, ranks) {
    // 返回 true/false；null 表示未知状态（读不出可比的数字/值）
    if (actual === undefined || actual === null) return null;
    if (typeof actual === 'string' && actual.trim() === '') return null;
    if (typeof actual === 'number' && !isFinite(actual)) return null;
    var fn = safeOp(op);
    if (!fn) return null;
    if (op === 'in' || op === 'not_in') return fn(actual, expected);
    var a = toNum(actual, ranks), b = toNum(expected);
    if (op === '==' || op === '!=') {
      if (a !== null && b !== null) return fn(a, b);
      // 规则给的是数字、候选却读不出数字：不能退回文字比较（否则 != 会误放行）
      if (b !== null && a === null) return null;
      return fn(scalarText(actual), scalarText(expected));
    }
    if (a === null || b === null) return null;
    return fn(a, b);
  }

  function priceText(v) {
    if (v === null || v === undefined) return '空';
    if (typeof v === 'string') {
      var s = v.trim();
      return s === '' ? '空' : s;
    }
    return valText(v);
  }

  function hardReasons(item, needs) {
    var reasons = [];
    if (item.quote_pending) reasons.push('规格与报价尚未核实，请确认具体版本和到手价');
    var ranks = isTable(needs.ranks) ? needs.ranks : {};
    var rawBudget = needs.budget;
    if (rawBudget !== null && rawBudget !== undefined) {
      var budgetValid = typeof rawBudget === 'number' && isFinite(rawBudget) &&
                        Math.abs(rawBudget) <= MAX_ABS && rawBudget >= 0;
      if (!budgetValid) {
        reasons.push('预算配置无效（' + valText(rawBudget) + '），无法确认是否在预算内');
      } else {
        var rawPrice = item.price;
        var price = toNum(rawPrice);
        if (price === null) {
          reasons.push('价格填的是「' + priceText(rawPrice) + '」，读不出数字，无法确认是否在预算内');
        } else if (price < 0) {
          reasons.push('价格不能为负数，无法确认是否在预算内');
        } else if (price > rawBudget) {
          reasons.push('价格 ¥' + priceText(rawPrice) + ' 超出预算 ¥' + valText(rawBudget));
        }
      }
    }
    (needs.hard || []).forEach(function (rule) {
      var actual = item[rule.field];
      // 字段不存在 / null / 空字符串 / 纯空白统一按「缺少数据」淘汰，绝不视为满足硬约束
      if (actual === undefined || actual === null ||
          (typeof actual === 'string' && actual.trim() === '')) {
        reasons.push('缺少 ' + rule.field + ' 数据，无法验证「' + rule.label + '」');
        return;
      }
      var ok = compare(actual, rule.op, rule.value, ranks[rule.field]);
      if (ok === null) {
        reasons.push('「' + rule.label + '」这一项填的是「' + valText(actual) + '」，读不出数字，无法验证');
      } else if (!ok) {
        reasons.push(rule.label + '（实际 ' + valText(actual) + '，要求 ' +
                     rule.op + ' ' + valText(rule.value) + '）');
      }
    });
    return reasons;
  }

  /* 四种比法，与 engine.py 的 SHAPES / _make_scorer 一一对应：
   * span 按范围（默认）· log 对数刻度 · ordinal 按名次 · target 越接近越好 */
  var SHAPES = ['span', 'log', 'ordinal', 'target'];

  function shapeOf(cfg) {
    var s = String((cfg && cfg.shape) || 'span');
    return SHAPES.indexOf(s) === -1 ? 'span' : s;
  }

  function makeScorer(values, direction, cfg) {
    cfg = cfg || {};
    var shape = shapeOf(cfg);
    var known = values.filter(function (v) { return v !== null; });
    if (!known.length) return [null, { shape: shape }];

    if (shape === 'target') {
      var lo = cfg.lo, hi = cfg.hi, tol = cfg.tol;
      if (typeof lo !== 'number' || typeof hi !== 'number' || typeof tol !== 'number' ||
          !isFinite(lo) || !isFinite(hi) || !isFinite(tol)) {
        return [null, { shape: 'target', bad: true }];
      }
      if (lo > hi) { var t0 = lo; lo = hi; hi = t0; }
      if (tol <= 0) return [null, { shape: 'target', bad: true }];
      var scoreTarget = function (v) {
        var d;
        if (v < lo) d = lo - v;
        else if (v > hi) d = v - hi;
        else return 1.0;
        return Math.max(0.0, 1.0 - d / tol);
      };
      // 区间是绝对值，一件有数据也能比，不需要「至少两个点」
      return [scoreTarget, { shape: 'target', lo: lo, hi: hi, tol: tol }];
    }

    if (known.length < 2 && values.length > 1) return [null, { shape: shape }];

    if (shape === 'ordinal') {
      var uniq = [];
      known.slice().sort(function (a, b) { return a - b; }).forEach(function (v) {
        if (uniq.indexOf(v) === -1) uniq.push(v);
      });
      if (uniq.length < 2) return [function () { return 1.0; }, { shape: 'ordinal', flat: true }];
      var pos = {};
      uniq.forEach(function (v, i) { pos[v] = i / (uniq.length - 1); });
      var scoreOrdinal = function (v) {
        var r = pos[v];
        return direction === 'higher' ? r : 1.0 - r;
      };
      return [scoreOrdinal, { shape: 'ordinal' }];
    }

    // 对数是给正数用的。出现 0 / 负数就退回线性，并在 meta 里标明
    var useLog = shape === 'log' && known.every(function (v) { return v > 0; });
    var tf = useLog ? log10 : Number;
    var tvals = values.map(function (v) { return v === null ? null : tf(v); });
    var low = Math.min.apply(null, tvals.filter(function (x) { return x !== null; }));
    var high = Math.max.apply(null, tvals.filter(function (x) { return x !== null; }));
    var scoreSpan = function (v) {
      if (high === low) return 1.0;
      var ratio = (tf(v) - low) / (high - low);
      return direction === 'higher' ? ratio : 1.0 - ratio;
    };
    return [scoreSpan, {
      shape: useLog ? 'log' : 'span',
      log: useLog,
      low: low,
      high: high,
      log_fallback: shape === 'log' && !useLog
    }];
  }

  function applicableMetricsOf(items, weights, ranks) {
    // 完整度分母的「适用指标」= 本次比较的全部候选里至少一人有数据的加权指标。
    // 全体候选都缺失的指标不进分母、不降低任何人完整度；只有一人（含被硬约束淘汰者）
    // 有数据的指标必须进分母，堵死 Wardell 漏洞，避免「只剩一人通过」时自动 100%。
    ranks = ranks || {};
    var applicable = {};
    Object.keys(weights).forEach(function (m) {
      var any = items.some(function (it) { return toNum(it[m], ranks[m]) !== null; });
      if (any) applicable[m] = true;
    });
    return applicable;
  }

  function scoreItems(items, weights, directions, ranks, shapes, applicableMetrics) {
    ranks = ranks || {};
    shapes = shapes || {};
    var metrics = Object.keys(weights);
    var applicable = applicableMetrics || applicableMetricsOf(items, weights, ranks);
    var values = {}, scorers = {};
    metrics.forEach(function (m) {
      values[m] = items.map(function (it) { return toNum(it[m], ranks[m]); });
      scorers[m] = makeScorer(values[m], directions[m] || 'higher', shapes[m]);
    });
    // 完整度分母 = 适用指标权重和（至少一人有数据的指标）。全体候选都缺失的指标不进分母，
    // 不降低任何人完整度；只有一人（含被淘汰者）有数据的指标必须进分母。
    var totalW = 0;
    metrics.forEach(function (m) { if (applicable[m]) totalW += Number(weights[m]); });
    var scored = items.map(function (item, idx) {
      var parts = {}, avail = 0, coverage = 0, knownRaw = 0, missing = [];
      metrics.forEach(function (m) {
        var fn = scorers[m][0];
        var weight = Number(weights[m]);
        var v = values[m][idx];
        if (v === null) missing.push(m);
        else if (applicable[m]) coverage += weight;  // 完整度分子：候选填了适用指标就算
        if (fn === null || v === null) { parts[m] = null; return; }
        var rawPart = weight * fn(v);  // 中间量不舍入，避免误差累积
        knownRaw += rawPart;
        avail += weight;
        parts[m] = roundHalfEven(rawPart, 4);
      });
      // 兼容字段：加权原始分（实际拿到的各项之和，R4），不再乘 totalW/avail 放大
      var total = roundHalfEven(knownRaw, 4);
      var scorable = avail > 0 && totalW > 0;
      var perf = null, display = null;
      if (scorable) {
        var perfRaw = knownRaw / avail;
        perf = roundHalfEven(perfRaw, 4);
        display = roundHalfEven(perfRaw * 100, 1);
      }
      var completeness = totalW > 0 ? roundHalfEven(coverage / totalW, 4) : 0.0;
      var incomplete = totalW > 0 && coverage + 1e-9 < totalW;
      // P0-1：推荐资格用未舍入的 coverage/totalW 与 60% 比较，避免 R4 展示值抬过门槛。
      // 用交叉相乘 coverage*5 >= totalW*3 精确判定（等价 coverage/totalW >= 0.6），
      // 不引入浮点容差，防止略低于 60%（如 59.99999995%）被 1e-9 容差放行。
      var recommendable = scorable && totalW > 0 && coverage * 5 >= totalW * 3;
      return {
        item_id: String(item.id),
        name: String(item.name),
        price: item.price,
        total: total,
        parts: parts,
        performance_score: perf,
        display_score: display,
        data_completeness: completeness,
        known_weight: roundHalfEven(avail, 4),
        total_weight: roundHalfEven(totalW, 4),
        missing_metrics: missing,
        is_data_incomplete: incomplete,
        is_scorable: scorable,
        is_recommendable: recommendable
      };
    });
    // 与 engine.py 一致：分三组排序——可推荐(0) → 可评分但完整度不足(1) → 无法评分(2)。
    // 组内按表现得分降序 → 完整度降序 → 价格 → item_id。
    scored.sort(function (a, b) {
      var ga = a.is_recommendable ? 0 : (a.is_scorable ? 1 : 2);
      var gb = b.is_recommendable ? 0 : (b.is_scorable ? 1 : 2);
      if (ga !== gb) return ga - gb;
      var fa = a.performance_score === null ? 0 : a.performance_score;
      var fb = b.performance_score === null ? 0 : b.performance_score;
      if (fa !== fb) return fb - fa;
      if (a.data_completeness !== b.data_completeness) {
        return b.data_completeness - a.data_completeness;
      }
      var pa = toNum(a.price), pb = toNum(b.price);
      if (pa === null && pb !== null) return 1;
      if (pa !== null && pb === null) return -1;
      if (pa !== null && pb !== null && pa !== pb) return pa - pb;
      return a.item_id < b.item_id ? -1 : (a.item_id > b.item_id ? 1 : 0);
    });
    return scored;
  }

  function decimalPlaces(x) {
    if (!isFinite(x)) return 0;
    var s = String(x);
    var ei = s.indexOf('e');
    if (ei === -1) ei = s.indexOf('E');
    if (ei !== -1) {
      var mant = s.slice(0, ei);
      var exp = parseInt(s.slice(ei + 1), 10);
      var frac = mant.indexOf('.') !== -1 ? mant.split('.')[1].length : 0;
      return Math.max(0, frac - exp);
    }
    return s.indexOf('.') !== -1 ? s.split('.')[1].length : 0;
  }

  // k 为 BigInt 格点整数：避免超过 2^53 后 Number 递增失效，也避免 String(Number) 出现指数形式。
  function fromScaledInt(k, digits) {
    var neg = k < 0n;
    var s = (neg ? -k : k).toString();
    if (digits === 0) return k === 0n ? 0 : Number((neg ? '-' : '') + s);
    while (s.length <= digits) s = '0' + s;
    var text = (neg ? '-' : '') + s.slice(0, s.length - digits) + '.' + s.slice(s.length - digits);
    return Number(text);
  }

  // 精确计算 x * 10^digits 的 floor / ceil（BigInt）：直接从 double 的二进制位还原精确有理数，
  // 不经过 Number 乘法，避免大数或高精度时格点偏移；与 engine.py 的 as_integer_ratio 版本一致。
  function scaledBounds(x, digits) {
    var neg = x < 0;
    _roundDv.setFloat64(0, Math.abs(x));
    var hi = _roundDv.getUint32(0);
    var lo = _roundDv.getUint32(4);
    var expBits = (hi >>> 20) & 0x7ff;
    var mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
    var exp;
    if (expBits === 0) {
      exp = -1074;
    } else {
      mant = mant | (1n << 52n);
      exp = expBits - 1075;
    }
    var num = mant, den = 1n;
    if (exp >= 0) num = mant << BigInt(exp);
    else den = 1n << BigInt(-exp);
    var scaled = num * (10n ** BigInt(digits));
    var q = scaled / den;
    var r = scaled % den;
    if (!neg) return [q, r === 0n ? q : q + 1n];
    return [r === 0n ? -q : -(q + 1n), -q];
  }

  function metricPrecision(values) {
    var p = 4;
    values.forEach(function (v) {
      if (v !== null) p = Math.max(p, Math.min(12, decimalPlaces(v)));
    });
    return Math.min(9, p);
  }

  function validChoices(values) {
    return Array.isArray(values) && values.length>0 && values.length<=64 &&
      values.every(v=>Number.isFinite(v) && Math.abs(v)<=MAX_ABS);
  }

  function domainBounds(raw) {
    // 只认显式声明的 min / max，不拿候选池极值当硬范围；配置非法返回 null 让调用方保守跳过。
    if (raw === null || raw === undefined) return [null, null];
    if (!isTable(raw) || (!hasOwn(raw, 'min') && !hasOwn(raw, 'max') && raw.integer !== true && !hasOwn(raw,'values'))) return null;
    if (hasOwn(raw,'values') && !validChoices(raw.values)) return null;
    if (hasOwn(raw, 'min') && (typeof raw.min !== 'number' || !isFinite(raw.min) || Math.abs(raw.min) > MAX_ABS)) return null;
    if (hasOwn(raw, 'max') && (typeof raw.max !== 'number' || !isFinite(raw.max) || Math.abs(raw.max) > MAX_ABS)) return null;
    var lo = hasOwn(raw, 'min') ? Number(raw.min) : null;
    var hi = hasOwn(raw, 'max') ? Number(raw.max) : null;
    if (lo !== null && hi !== null && lo > hi) return null;
    return [lo, hi];
  }

  function counterfactual(items, winner, runnerUp, needs, applicableMetrics) {
    // P0-2：必须接收完整 needs；出口强制复查预算/硬约束、量表范围、完整度/推荐资格与完整重评分第一。
    if (!isTable(needs) || !items || !items.length) return [];
    var weights = needs.weights;
    if (!isTable(weights) || !Object.keys(weights).length) return [];
    var directions = isTable(needs.directions) ? needs.directions : {};
    var ranks = isTable(needs.ranks) ? needs.ranks : {};
    var shapes = isTable(needs.shapes) ? needs.shapes : {};
    if (needs.bounds !== null && needs.bounds !== undefined && !isTable(needs.bounds)) return [];
    var boundsAll = needs.bounds || {};
    if (!winner || !runnerUp) return [];
    if (winner.performance_score === null || runnerUp.performance_score === null) return [];
    if (!winner.is_recommendable || !runnerUp.is_recommendable) return [];
    var winnerId = String(winner.item_id);
    var challengerId = String(runnerUp.item_id);
    if (winnerId === challengerId) return [];
    var challenger = null;
    items.forEach(function (it) { if (String(it.id) === challengerId) challenger = it; });
    if (!challenger) return [];

    function buildTrial(metric, value) {
      var modItem = null;
      var trial = items.map(function (it) {
        var copy = {};
        Object.keys(it).forEach(function (k) { copy[k] = it[k]; });
        if (String(it.id) === challengerId) { copy[metric] = value; modItem = copy; }
        return copy;
      });
      return [trial, modItem];
    }

    function rescoreWith(metric, value) {
      // 评分探针：保持分数单调性，不把非单调硬约束混进二分谓词。
      var trial = buildTrial(metric, value)[0];
      var rescored = scoreItems(trial, weights, directions, ranks, shapes, applicableMetrics);
      var top = rescored.length ? rescored[0] : null, ch = null;
      rescored.forEach(function (s) { if (s.item_id === challengerId) ch = s; });
      var ok = !!(top && ch && ch.is_recommendable && top.is_recommendable && top.item_id === challengerId);
      return [ok, rescored];
    }

    function verifyWith(metric, value, domainLo, domainHi) {
      // 合法目标门：数值合法 + 显式上下限/非负价格 + hardReasons 为空 + 可推荐且完整重评分第一。
      if (typeof value !== 'number' || !isFinite(value) || Math.abs(value) > MAX_ABS) return [false, null];
      var v = Number(value);
      if (boundsAll[metric] && hasOwn(boundsAll[metric],'values') && !boundsAll[metric].values.includes(v)) return [false,null];
      if (boundsAll[metric] && boundsAll[metric].integer === true && !Number.isInteger(v)) return [false, null];
      if (domainLo !== null && v < domainLo) return [false, null];
      if (domainHi !== null && v > domainHi) return [false, null];
      var built = buildTrial(metric, v), trial = built[0], modItem = built[1];
      if (!modItem) return [false, null];
      var priceNum = toNum(modItem.price);
      if (priceNum === null || priceNum < 0) return [false, null];
      if (hardReasons(modItem, needs).length) return [false, null];
      if (toNum(modItem[metric], ranks[metric]) === null) return [false, null];
      var rescored = scoreItems(trial, weights, directions, ranks, shapes, applicableMetrics);
      var top = rescored.length ? rescored[0] : null, ch = null;
      rescored.forEach(function (s) { if (s.item_id === challengerId) ch = s; });
      var ok = !!(top && ch && ch.is_scorable && ch.is_recommendable &&
                  top.is_recommendable && top.item_id === challengerId);
      return ok ? [true, rescored] : [false, null];
    }

    function describeOutcome(rescored) {
      var newCh = null, oldW = null;
      rescored.forEach(function (s) {
        if (s.item_id === challengerId) newCh = s;
        if (s.item_id === winnerId) oldW = s;
      });
      if (!newCh || newCh.performance_score === null) return '';
      if (!oldW || oldW.performance_score === null) return '反超';
      if (newCh.performance_score > oldW.performance_score) return '反超';
      return '追平';
    }

    function quantizeVerified(metric, good, direction, precision, domainLo, domainHi) {
      var bounds = scaledBounds(good, precision);
      var k, limit, step;
      if (direction > 0) {
        k = bounds[0] - 2n; limit = k + 200n; step = 1n;
      } else {
        k = bounds[1] + 2n; limit = k - 200n; step = -1n;
      }
      while (direction > 0 ? k <= limit : k >= limit) {
        var candidate = fromScaledInt(k, precision);
        if ((domainLo === null || candidate >= domainLo) && (domainHi === null || candidate <= domainHi)) {
          var r = verifyWith(metric, candidate, domainLo, domainHi);
          if (r[0] && r[1]) return [candidate, r[1]];
        }
        k += step;
      }
      return [null, null];
    }

    var moves = [];
    Object.keys(weights).forEach(function (metric) {
      var domain = domainBounds(hasOwn(boundsAll, metric) ? boundsAll[metric] : null);
      if (domain === null) return;
      var domainLo = domain[0], domainHi = domain[1];
      if (metric === 'price') domainLo = domainLo === null ? 0.0 : Math.max(0.0, domainLo);
      var rankWords = ranks[metric];
      if (Array.isArray(rankWords) && rankWords.length) return; // 档位指标不生成小数档位索引
      var weight = Number(weights[metric]);
      var info = makeScorer(
        items.map(function (it) { return toNum(it[metric], ranks[metric]); }),
        directions[metric] || 'higher', shapes[metric]);
      var fn = info[0], meta = info[1];
      if (weight <= 0 || fn === null) return;
      var shape = meta.shape;
      // 名次型离散跳变，不满足连续单调，不用二分
      if (shape === 'ordinal') return;
      var current = toNum(challenger[metric], ranks[metric]);
      if (current === null) return; // 保留 P0.5 口径：缺失指标不补值、不虚构参数
      var allKnown = items.map(function (it) { return toNum(it[metric], ranks[metric]); });
      var known = allKnown.filter(function (v) { return v !== null; });
      var integerOnly = boundsAll[metric] && boundsAll[metric].integer === true;
      var precision = integerOnly ? 0 : metricPrecision(allKnown);
      var finalTarget = null, finalRescored = null;
      var choices = boundsAll[metric] && boundsAll[metric].values;
      if (!choices && (metric==='vram_gb' || metric==='fan_count')) return;
      if (Array.isArray(choices)) {
        // 与 Python 一致，优先尝试改动幅度最小的明确选项。
        var options = Array.from(new Set(choices)).sort((a,b)=>Math.abs(a-current)-Math.abs(b-current) || a-b);
        for (var option of options) {
          if (option === current) continue;
          var verified = verifyWith(metric, option, domainLo, domainHi);
          if (verified[0]) { finalTarget=option; finalRescored=verified[1]; break; }
        }
      } else {
        var direction, bad, good;

        if (shape === 'target') {
          var lo = meta.lo, hi = meta.hi;
          if (current >= lo && current <= hi) return;
          direction = current < lo ? 1 : -1;
          var bound = current < lo ? lo : hi;
          if (!rescoreWith(metric, bound)[0]) return;
          bad = current; good = bound;
        } else {
          direction = directions[metric] === 'higher' ? 1 : -1;
          var useLog = !!meta.log;
          var lowLimit = useLog ? 1e-12 : -MAX_ABS;
          var highLimit = MAX_ABS;
          if (domainLo !== null) lowLimit = Math.max(lowLimit, domainLo);
          if (domainHi !== null) highLimit = Math.min(highLimit, domainHi);
          if (lowLimit > highLimit) return;
          var valueMin = known.length ? Math.min.apply(null, known) : current;
          var valueMax = known.length ? Math.max.apply(null, known) : current;
          var probe;
          if (direction > 0) {
            probe = valueMax > current ? valueMax
              : current + Math.max(valueMax - valueMin, Math.max(Math.abs(current) * 0.01, 1e-6));
          } else {
            probe = valueMin < current ? valueMin
              : current - Math.max(valueMax - valueMin, Math.max(Math.abs(current) * 0.01, 1e-6));
          }
          probe = Math.max(lowLimit, Math.min(highLimit, probe));
          var okProbe = probe !== current && rescoreWith(metric, probe)[0];
          var dist = Math.abs(probe - current);
          var guard = 0;
          while (!okProbe && guard < 120) {
            guard += 1;
            if (dist <= 0) dist = Math.max(Math.abs(current) * 0.01, 1e-6);
            dist *= 2.0;
            probe = current + direction * dist;
            if (direction > 0 && probe > highLimit) {
              if (probe !== highLimit) probe = highLimit; else break;
            }
            if (direction < 0 && probe < lowLimit) {
              if (probe !== lowLimit) probe = lowLimit; else break;
            }
            okProbe = rescoreWith(metric, probe)[0];
            if (probe === (direction > 0 ? highLimit : lowLimit) && !okProbe) break;
          }
          if (!okProbe) return;
          bad = current; good = probe;
        }

        // 二分逼近分数阈值（仅对已确认单调的 span/log/target 使用）
        for (var iter = 0; iter < 80; iter++) {
          var mid = bad + (good - bad) / 2.0;
          if (mid === bad || mid === good) break;
          if (rescoreWith(metric, mid)[0]) good = mid; else bad = mid;
        }

        for (var extra = 0; extra < (integerOnly ? 1 : 4); extra++) {
          var q = quantizeVerified(metric, good, direction, precision + extra, domainLo, domainHi);
          if (q[0] !== null) { finalTarget = q[0]; finalRescored = q[1]; break; }
        }
      }
      if (finalTarget === null || finalRescored === null) return;
      // 写入 Move 前独立完整验证一次（含预算、全部硬约束、范围、完整度与重评分第一）
      var finalCheck = verifyWith(metric, finalTarget, domainLo, domainHi);
      if (!finalCheck[0] || !finalCheck[1]) return;
      finalRescored = finalCheck[1];

      var relative;
      if (shape === 'target') {
        var scale = Number(meta.tol);
        relative = scale > 0 ? Math.abs(finalTarget - current) / scale : 0.0;
      } else if (meta.log) {
        var scaleLog = Number(meta.high) - Number(meta.low);
        var deltaLog = (finalTarget > 0 && current > 0)
          ? Math.abs(log10(finalTarget) - log10(current)) : 0.0;
        relative = scaleLog > 0 ? deltaLog / scaleLog : 0.0;
      } else {
        var rawScale = known.length > 1 ? (Math.max.apply(null, known) - Math.min.apply(null, known)) : 0.0;
        relative = rawScale > 0 ? Math.abs(finalTarget - current) / rawScale : 0.0;
      }

      moves.push({
        metric: metric,
        current: current,
        target: finalTarget,
        relative: relative ? roundHalfEven(relative, 4) : 0.0,
        outcome: describeOutcome(finalRescored)
      });
    });
    moves.sort(function (a, b) {
      if (a.relative !== b.relative) return a.relative - b.relative;
      return a.metric < b.metric ? -1 : (a.metric > b.metric ? 1 : 0);
    });
    return moves;
  }

  function sensitivity(items, weights, directions, ranks, shapes, applicableMetrics) {
    shapes = shapes || {};
    // P0-1：基线与每次扰动都只取可推荐候选，不让低完整度候选在扰动中翻盘成「第一名」。
    // 完整度分母沿用传入的适用指标集，不随扰动子池变化。
    function recommendableOf(scored) {
      return scored.filter(function (s) { return s.is_recommendable; });
    }
    var baseRec = recommendableOf(scoreItems(items, weights, directions, ranks, shapes, applicableMetrics));
    if (baseRec.length < 2) {
      return {
        baseline: baseRec.length ? baseRec[0].item_id : null,
        trials: 0, flips: [], verdict: '无法评估'
      };
    }
    var baseline = baseRec[0].item_id;
    var trials = 0, flips = [];
    Object.keys(weights).forEach(function (metric) {
      [0.75, 1.25].forEach(function (factor) {
        var perturbed = {};
        Object.keys(weights).forEach(function (m) { perturbed[m] = weights[m]; });
        perturbed[metric] = Number(weights[metric]) * factor;
        trials += 1;
        var topList = recommendableOf(scoreItems(items, perturbed, directions, ranks, shapes, applicableMetrics));
        var top = topList.length ? topList[0].item_id : null;
        if (top !== baseline) flips.push(metric + ' ×' + factor);
      });
    });
    var verdict = flips.length === 0 ? '稳健' : (flips.length <= 1 ? '基本稳健' : '脆弱');
    return { baseline: baseline, trials: trials, flips: flips, verdict: verdict };
  }

  function decide(needs, items, caseId) {
    var errors = validateCase(needs, items);
    var result = {
      case_id: caseId || 'case',
      title: needs.title || '',
      scene: needs.scene || '',
      budget: needs.budget || 0,
      weights: {},
      directions: {},
      shapes: {},
      hard_rules: [],
      accepted: [],
      rejected: [],
      moves: [],
      sensitivity: {},
      winner: null,
      runner_up: null
    };
    if (errors.length) return { result: result, errors: errors };

    result.weights = needs.weights;
    result.directions = needs.directions;
    result.shapes = needs.shapes || {};
    result.hard_rules = needs.hard || [];

    var eligible = [];
    items.forEach(function (item) {
      var reasons = hardReasons(item, needs);
      if (reasons.length) {
        result.rejected.push({
          item_id: String(item.id), name: String(item.name), reasons: reasons
        });
      } else {
        eligible.push(item);
      }
    });

    // 完整度分母的适用指标集：基于 decide 入参的全部候选（含被硬约束淘汰者）算，
    // 至少一人有数据的指标才进分母；反事实/敏感性沿用同一适用集，不随子池缩小漂移。
    var applicable = applicableMetricsOf(items, needs.weights, needs.ranks);
    if (eligible.length) {
      result.accepted = scoreItems(eligible, needs.weights, needs.directions,
                                   needs.ranks, needs.shapes || {}, applicable);
    }
    // P0-1：只有达到 60% 完整度门槛（is_recommendable）的候选才能当推荐赢家/第二名。
    var recommendable = result.accepted.filter(function (s) { return s.is_recommendable; });
    result.winner = recommendable[0] || null;
    result.runner_up = recommendable[1] || null;
    if (recommendable.length >= 2) {
      result.moves = counterfactual(eligible, recommendable[0], recommendable[1],
                                    needs, applicable);
      result.sensitivity = sensitivity(eligible, needs.weights, needs.directions,
                                       needs.ranks, needs.shapes || {}, applicable);
    }
    return { result: result, errors: [] };
  }

  /* ---------------- 营养缺口推荐（对应 specpick/nutrition.py） ----------------
   * 表里是每 100g 可食部的常见参考值，只用于同表内相对比较；
   * NRV 用《预包装食品营养标签通则》的每日参考值，把「吃一份能补多少」算成百分比。
   * 这张表必须和 Python 侧逐字一致，web/verify.py 会交叉校验。
   */
  var _NUT_COLS = ['vc', 'k', 'fiber', 'folate', 'ca', 'fe', 'va'];
  var NUTRIENTS = [
    ['vc', '维生素C', 'mg', 100.0],
    ['fiber', '膳食纤维', 'g', 25.0],
    ['k', '钾', 'mg', 2000.0],
    ['folate', '叶酸', 'µg', 400.0],
    ['ca', '钙', 'mg', 800.0],
    ['fe', '铁', 'mg', 15.0],
    ['va', '维生素A', 'µg', 800.0]
  ];
  var FOODS_RAW = [
    ['冬枣', '水果', 243.0, 195.0, 1.9, 20.0, 22.0, 1.2, 40.0, 28.0],
    ['猕猴桃', '水果', 62.0, 312.0, 2.6, 25.0, 27.0, 1.2, 6.0, 10.0],
    ['番石榴', '水果', 68.0, 235.0, 5.9, 49.0, 13.0, 0.2, 31.0, 8.0],
    ['草莓', '水果', 47.0, 131.0, 1.1, 24.0, 18.0, 1.8, 5.0, 7.0],
    ['橙子', '水果', 33.0, 159.0, 1.8, 30.0, 20.0, 0.4, 13.0, 11.0],
    ['木瓜', '水果', 43.0, 182.0, 1.7, 44.0, 12.0, 0.3, 47.0, 8.0],
    ['芒果', '水果', 23.0, 138.0, 1.3, 43.0, 11.0, 0.2, 150.0, 14.0],
    ['圣女果', '水果', 14.0, 179.0, 1.8, 15.0, 10.0, 0.5, 92.0, 4.0],
    ['蓝莓', '水果', 10.0, 77.0, 2.4, 6.0, 6.0, 0.3, 3.0, 10.0],
    ['香蕉', '水果', 8.0, 256.0, 1.2, 20.0, 7.0, 0.4, 5.0, 15.0],
    ['牛油果', '水果', 8.0, 599.0, 6.7, 81.0, 12.0, 0.6, 3.0, 1.0],
    ['梨', '水果', 6.0, 92.0, 3.1, 8.0, 9.0, 0.5, 6.0, 10.0],
    ['苹果', '水果', 4.0, 119.0, 1.7, 3.0, 4.0, 0.6, 3.0, 13.0],
    ['火龙果', '水果', 3.0, 20.0, 1.6, 8.0, 6.0, 0.3, 5.0, 13.0],
    ['彩椒', '蔬菜', 72.0, 142.0, 1.4, 46.0, 10.0, 0.3, 57.0, 4.0],
    ['西兰花', '蔬菜', 51.0, 316.0, 2.6, 63.0, 50.0, 0.7, 60.0, 3.0],
    ['菠菜', '蔬菜', 32.0, 558.0, 2.2, 194.0, 66.0, 2.9, 487.0, 1.0],
    ['红薯', '蔬菜', 26.0, 130.0, 2.2, 12.0, 23.0, 0.5, 125.0, 6.0],
    ['胡萝卜', '蔬菜', 5.0, 320.0, 2.8, 12.0, 32.0, 0.5, 688.0, 5.0],
    ['燕麦', '主食豆类', 0.0, 214.0, 10.6, 26.0, 54.0, 3.6, 0.0, 1.0],
    ['杂豆（鹰嘴豆）', '主食豆类', 1.0, 291.0, 7.6, 172.0, 49.0, 2.9, 1.0, 3.0],
    ['北豆腐', '主食豆类', 0.0, 106.0, 0.5, 27.0, 164.0, 1.9, 0.0, 0.0],
    ['猪肝', '肉蛋奶', 20.0, 235.0, 0.0, 236.0, 6.0, 22.6, 4972.0, 0.0],
    ['瘦牛肉', '肉蛋奶', 0.0, 284.0, 0.0, 6.0, 6.0, 2.8, 0.0, 0.0],
    ['鸡蛋', '肉蛋奶', 0.0, 154.0, 0.0, 47.0, 56.0, 1.6, 234.0, 0.0],
    ['牛奶', '肉蛋奶', 1.0, 109.0, 0.0, 5.0, 104.0, 0.3, 24.0, 5.0],
    ['杏仁', '坚果', 0.0, 705.0, 12.2, 30.0, 97.0, 2.1, 0.0, 4.0],
    ['荔枝', '水果', 71.5, 171.0, 1.3, 14.0, 5.0, 0.3, 0.0, 15.2],
    ['柠檬', '水果', 53.0, 138.0, 2.8, 11.0, 26.0, 0.6, 1.0, 2.5],
    ['菠萝', '水果', 47.8, 109.0, 1.4, 18.0, 13.0, 0.3, 3.0, 9.8],
    ['金橘', '水果', 43.9, 186.0, 6.5, 17.0, 62.0, 0.9, 15.0, 9.4],
    ['哈密瓜', '水果', 36.7, 267.0, 0.9, 21.0, 9.0, 0.2, 169.0, 7.9],
    ['桑葚', '水果', 36.4, 194.0, 1.7, 6.0, 39.0, 1.9, 1.0, 8.1],
    ['杨桃', '水果', 34.4, 133.0, 2.8, 12.0, 3.0, 0.1, 3.0, 4.0],
    ['西柚', '水果', 33.3, 148.0, 1.1, 10.0, 12.0, 0.1, 2.0, 7.3],
    ['百香果', '水果', 30.0, 348.0, 10.4, 14.0, 12.0, 1.6, 64.0, 11.2],
    ['青柠', '水果', 29.1, 102.0, 2.8, 8.0, 33.0, 0.6, 2.0, 1.7],
    ['砂糖橘', '水果', 26.7, 166.0, 1.8, 16.0, 37.0, 0.1, 34.0, 10.6],
    ['树莓', '水果', 26.2, 151.0, 6.5, 21.0, 25.0, 0.7, 2.0, 4.4],
    ['黑莓', '水果', 21.0, 162.0, 5.3, 25.0, 29.0, 0.6, 11.0, 4.9],
    ['大蕉', '水果', 18.4, 487.0, 1.7, 22.0, 3.0, 0.6, 56.0, 17.5],
    ['白兰瓜', '水果', 18.0, 228.0, 0.8, 19.0, 6.0, 0.2, 3.0, 8.1],
    ['蔓越莓', '水果', 14.0, 80.0, 3.6, 1.0, 8.0, 0.2, 3.0, 4.3],
    ['波罗蜜', '水果', 13.7, 448.0, 1.5, 24.0, 24.0, 0.2, 5.0, 19.1],
    ['番荔枝', '水果', 12.6, 287.0, 3.0, 23.0, 10.0, 0.3, 0.0, 12.9],
    ['石榴', '水果', 10.2, 236.0, 4.0, 38.0, 10.0, 0.3, 0.0, 13.7],
    ['杏', '水果', 10.0, 259.0, 2.0, 9.0, 13.0, 0.4, 96.0, 9.2],
    ['李子', '水果', 9.5, 157.0, 1.4, 5.0, 6.0, 0.2, 17.0, 9.9],
    ['西瓜', '水果', 8.1, 112.0, 0.4, 3.0, 7.0, 0.2, 28.0, 6.2],
    ['柿子', '水果', 7.5, 161.0, 3.6, 8.0, 8.0, 0.1, 81.0, 12.5],
    ['樱桃', '水果', 7.0, 222.0, 2.1, 4.0, 13.0, 0.4, 3.0, 12.8],
    ['桃', '水果', 6.6, 190.0, 1.5, 4.0, 6.0, 0.2, 16.0, 8.4],
    ['油桃', '水果', 5.4, 201.0, 1.7, 5.0, 6.0, 0.3, 17.0, 7.9],
    ['酸角', '水果', 3.5, 628.0, 5.1, 14.0, 74.0, 2.8, 2.0, 38.8],
    ['葡萄', '水果', 3.2, 191.0, 0.9, 2.0, 10.0, 0.4, 3.0, 15.5],
    ['无花果', '水果', 2.0, 232.0, 2.9, 6.0, 35.0, 0.4, 7.0, 16.3],
    ['枇杷', '水果', 1.0, 266.0, 1.7, 14.0, 16.0, 0.3, 76.0, 0.0],
    ['椰枣', '水果', 0.0, 696.0, 6.7, 15.0, 64.0, 0.9, 7.0, 66.5],
    ['欧芹', '蔬菜', 133.0, 554.0, 3.3, 152.0, 138.0, 6.2, 421.0, 0.8],
    ['羽衣甘蓝', '蔬菜', 93.4, 348.0, 4.1, 62.0, 254.0, 1.6, 241.0, 1.0],
    ['抱子甘蓝', '蔬菜', 85.0, 389.0, 3.8, 61.0, 42.0, 1.4, 38.0, 2.2],
    ['苦瓜', '蔬菜', 84.0, 296.0, 2.8, 72.0, 19.0, 0.4, 24.0, 0.0],
    ['青椒', '蔬菜', 80.4, 175.0, 1.7, 10.0, 10.0, 0.3, 18.0, 2.4],
    ['芥菜', '蔬菜', 70.0, 384.0, 3.2, 12.0, 115.0, 1.6, 151.0, 1.3],
    ['水芹', '蔬菜', 69.0, 606.0, 1.1, 80.0, 81.0, 1.3, 346.0, 4.4],
    ['苤蓝', '蔬菜', 62.0, 350.0, 3.6, 16.0, 24.0, 0.4, 2.0, 2.6],
    ['细香葱', '蔬菜', 58.1, 296.0, 2.5, 105.0, 92.0, 1.6, 218.0, 1.9],
    ['菜花', '蔬菜', 48.2, 299.0, 2.0, 57.0, 22.0, 0.4, 0.0, 1.9],
    ['莲藕', '蔬菜', 44.0, 556.0, 4.9, 13.0, 45.0, 1.2, 0.0, 0.0],
    ['豆瓣菜', '蔬菜', 43.0, 330.0, 0.5, 9.0, 120.0, 0.2, 160.0, 0.2],
    ['卷心菜', '蔬菜', 36.6, 170.0, 2.5, 43.0, 40.0, 0.5, 5.0, 3.2],
    ['豇豆', '蔬菜', 33.0, 215.0, 3.3, 53.0, 65.0, 1.0, 68.0, 5.0],
    ['大蒜', '蔬菜', 31.2, 401.0, 2.1, 3.0, 181.0, 1.7, 0.0, 1.0],
    ['香菜', '蔬菜', 27.0, 521.0, 2.8, 62.0, 67.0, 1.8, 337.0, 0.9],
    ['秋葵', '蔬菜', 23.0, 299.0, 3.2, 60.0, 82.0, 0.6, 36.0, 1.5],
    ['白萝卜', '蔬菜', 22.0, 227.0, 1.6, 28.0, 27.0, 0.4, 0.0, 2.5],
    ['奶油南瓜', '蔬菜', 21.0, 352.0, 2.0, 27.0, 48.0, 0.7, 532.0, 2.2],
    ['沙葛', '蔬菜', 20.2, 150.0, 4.9, 12.0, 12.0, 0.6, 1.0, 1.8],
    ['芥蓝', '蔬菜', 20.2, 196.0, 2.7, 83.0, 108.0, 2.1, 131.0, 0.4],
    ['土豆', '蔬菜', 19.7, 425.0, 2.1, 15.0, 12.0, 0.8, 0.0, 0.8],
    ['莴笋', '蔬菜', 19.5, 330.0, 1.7, 46.0, 39.0, 0.6, 175.0, 0.0],
    ['小葱', '蔬菜', 18.8, 276.0, 2.6, 64.0, 72.0, 1.5, 50.0, 2.3],
    ['西葫芦', '蔬菜', 17.9, 261.0, 1.0, 24.0, 16.0, 0.4, 10.0, 2.5],
    ['芝麻菜', '蔬菜', 15.0, 369.0, 1.6, 97.0, 160.0, 1.5, 119.0, 2.0],
    ['小萝卜', '蔬菜', 14.8, 233.0, 1.6, 25.0, 25.0, 0.3, 0.0, 1.9],
    ['番茄', '蔬菜', 13.7, 237.0, 1.2, 15.0, 10.0, 0.3, 42.0, 2.6],
    ['茴香', '蔬菜', 12.0, 414.0, 3.1, 27.0, 49.0, 0.7, 48.0, 3.9],
    ['南瓜', '蔬菜', 9.0, 340.0, 0.5, 16.0, 21.0, 0.8, 426.0, 2.8],
    ['红葱头', '蔬菜', 8.0, 334.0, 3.2, 34.0, 37.0, 1.2, 0.0, 7.9],
    ['佛手瓜', '蔬菜', 7.7, 125.0, 1.7, 93.0, 17.0, 0.3, 0.0, 1.7],
    ['洋葱', '蔬菜', 7.4, 146.0, 1.7, 19.0, 23.0, 0.2, 0.0, 4.2],
    ['玉米', '蔬菜', 6.8, 270.0, 2.0, 42.0, 2.0, 0.5, 9.0, 6.3],
    ['芦笋', '蔬菜', 5.6, 202.0, 2.1, 52.0, 24.0, 2.1, 38.0, 1.9],
    ['姜', '蔬菜', 5.0, 415.0, 2.0, 11.0, 16.0, 0.6, 0.0, 1.7],
    ['甜菜根', '蔬菜', 4.9, 325.0, 2.8, 109.0, 16.0, 0.8, 2.0, 6.8],
    ['芋头', '蔬菜', 4.5, 591.0, 4.1, 22.0, 43.0, 0.6, 4.0, 0.4],
    ['生菜', '蔬菜', 4.0, 247.0, 2.1, 136.0, 33.0, 1.0, 436.0, 1.2],
    ['竹笋', '蔬菜', 4.0, 533.0, 2.2, 7.0, 13.0, 0.5, 1.0, 3.0],
    ['芹菜', '蔬菜', 3.1, 260.0, 1.6, 36.0, 40.0, 0.2, 22.0, 1.3],
    ['海带', '蔬菜', 3.0, 89.0, 1.3, 180.0, 168.0, 2.9, 6.0, 0.6],
    ['牛蒡', '蔬菜', 3.0, 308.0, 3.3, 23.0, 41.0, 0.8, 0.0, 2.9],
    ['黄瓜', '蔬菜', 2.8, 147.0, 0.5, 7.0, 16.0, 0.3, 5.0, 1.7],
    ['茄子', '蔬菜', 2.2, 229.0, 3.0, 22.0, 9.0, 0.2, 1.0, 3.5],
    ['白蘑菇', '蔬菜', 2.1, 318.0, 1.0, 17.0, 3.0, 0.5, 0.0, 2.0],
    ['茼蒿', '蔬菜', 1.4, 567.0, 3.0, 177.0, 117.0, 2.3, 94.0, 0.0],
    ['平菇', '蔬菜', 0.0, 420.0, 2.3, 38.0, 3.0, 1.3, 2.0, 1.1],
    ['纳豆', '主食豆类', 13.0, 729.0, 5.4, 8.0, 217.0, 8.6, 0.0, 4.9],
    ['斑豆', '主食豆类', 6.3, 1393.0, 15.5, 525.0, 113.0, 5.1, 0.0, 2.1],
    ['黄豆', '主食豆类', 6.0, 1797.0, 9.3, 375.0, 277.0, 15.7, 1.0, 7.3],
    ['绿豆', '主食豆类', 4.8, 1246.0, 16.3, 625.0, 132.0, 6.7, 6.0, 6.6],
    ['小扁豆', '主食豆类', 4.5, 677.0, 10.7, 479.0, 35.0, 6.5, 2.0, 2.0],
    ['红芸豆', '主食豆类', 4.5, 1406.0, 24.9, 394.0, 143.0, 8.2, 0.0, 2.2],
    ['鹰嘴豆', '主食豆类', 4.0, 718.0, 12.2, 557.0, 57.0, 4.3, 3.0, 10.7],
    ['蚕豆', '主食豆类', 1.4, 1062.0, 25.0, 423.0, 103.0, 6.7, 3.0, 5.7],
    ['嫩豆腐', '主食豆类', 0.2, 120.0, 0.2, 44.0, 111.0, 1.1, 0.0, 0.7],
    ['味噌', '主食豆类', 0.0, 210.0, 5.4, 19.0, 57.0, 2.5, 4.0, 6.2],
    ['大米', '主食豆类', 0.0, 115.0, 1.3, 387.0, 28.0, 4.3, 0.0, 0.1],
    ['大麦', '主食豆类', 0.0, 280.0, 15.6, 23.0, 29.0, 2.5, 1.0, 0.8],
    ['小米', '主食豆类', 0.0, 195.0, 8.5, 85.0, 8.0, 3.0, 0.0, 0.0],
    ['玉米粒', '主食豆类', 0.0, 287.0, 7.3, 19.0, 7.0, 2.7, 11.0, 0.6],
    ['糙米', '主食豆类', 0.0, 250.0, 3.6, 23.0, 9.0, 1.3, 0.0, 0.7],
    ['红豆', '主食豆类', 0.0, 1254.0, 12.7, 622.0, 66.0, 5.0, 1.0, 0.0],
    ['花生', '主食豆类', 0.0, 705.0, 8.5, 240.0, 92.0, 4.6, 0.0, 4.7],
    ['荞麦', '主食豆类', 0.0, 460.0, 10.0, 30.0, 18.0, 2.2, 0.0, 0.0],
    ['高粱', '主食豆类', 0.0, 363.0, 6.7, 20.0, 13.0, 3.4, 0.0, 2.5],
    ['黑豆', '主食豆类', 0.0, 1483.0, 15.5, 444.0, 123.0, 5.0, 0.0, 2.1],
    ['黑麦', '主食豆类', 0.0, 510.0, 15.1, 38.0, 24.0, 2.6, 1.0, 1.0],
    ['贻贝', '肉蛋奶', 8.0, 320.0, 0.0, 42.0, 26.0, 4.0, 48.0, 0.0],
    ['鸭肉', '肉蛋奶', 5.8, 271.0, 0.0, 25.0, 11.0, 2.4, 24.0, 0.0],
    ['章鱼', '肉蛋奶', 5.0, 350.0, 0.0, 16.0, 53.0, 5.3, 45.0, 0.0],
    ['鱿鱼', '肉蛋奶', 4.7, 246.0, 0.0, 5.0, 32.0, 0.7, 10.0, 0.0],
    ['三文鱼', '肉蛋奶', 3.9, 363.0, 0.0, 26.0, 9.0, 0.3, 58.0, 0.0],
    ['蟹肉', '肉蛋奶', 3.0, 329.0, 0.0, 44.0, 89.0, 0.7, 2.0, 0.0],
    ['鳕鱼', '肉蛋奶', 1.0, 413.0, 0.0, 7.0, 16.0, 0.4, 12.0, 0.0],
    ['原味酸奶', '肉蛋奶', 0.5, 155.0, 0.0, 7.0, 121.0, 0.1, 27.0, 4.7],
    ['凤尾鱼', '肉蛋奶', 0.0, 383.0, 0.0, 9.0, 147.0, 3.2, 15.0, 0.0],
    ['切达奶酪', '肉蛋奶', 0.0, 76.0, 0.0, 27.0, 711.0, 0.2, 263.0, 0.3],
    ['扇贝', '肉蛋奶', 0.0, 205.0, 0.0, 16.0, 6.0, 0.4, 1.0, 0.0],
    ['牛肉末', '肉蛋奶', 0.0, 289.0, 0.0, 6.0, 12.0, 2.0, 0.0, 0.0],
    ['牡蛎', '肉蛋奶', 0.0, 156.0, 0.0, 7.0, 59.0, 4.6, 13.0, 0.6],
    ['猪里脊', '肉蛋奶', 0.0, 399.0, 0.0, 0.0, 5.0, 1.0, 0.0, 0.0],
    ['罗非鱼', '肉蛋奶', 0.0, 302.0, 0.0, 24.0, 10.0, 0.6, 0.0, 0.0],
    ['虾', '肉蛋奶', 0.0, 113.0, 0.0, 19.0, 54.0, 0.2, 54.0, 0.0],
    ['蛤蜊', '肉蛋奶', 0.0, 46.0, 0.0, 5.0, 39.0, 1.6, 90.0, 0.0],
    ['金枪鱼', '肉蛋奶', 0.0, 252.0, 0.0, 2.0, 8.0, 1.0, 655.0, 0.0],
    ['鲶鱼', '肉蛋奶', 0.0, 302.0, 0.0, 10.0, 8.0, 0.2, 0.0, 0.0],
    ['鸡胸肉', '肉蛋奶', 0.0, 220.0, 0.0, 4.0, 11.0, 0.7, 24.0, 0.0],
    ['鸡腿肉', '肉蛋奶', 0.0, 204.0, 0.0, 3.0, 7.0, 0.7, 23.0, 0.0],
    ['榛子', '坚果', 6.3, 680.0, 9.7, 113.0, 114.0, 4.7, 1.0, 4.3],
    ['开心果', '坚果', 5.6, 1025.0, 10.6, 51.0, 105.0, 3.9, 26.0, 7.7],
    ['南瓜子', '坚果', 1.9, 809.0, 6.0, 58.0, 46.0, 8.8, 1.0, 1.4],
    ['葵花籽', '坚果', 1.4, 645.0, 8.6, 227.0, 78.0, 5.2, 3.0, 2.6],
    ['核桃', '坚果', 1.3, 441.0, 6.7, 98.0, 98.0, 2.9, 1.0, 2.6],
    ['夏威夷果', '坚果', 1.2, 368.0, 8.6, 11.0, 85.0, 3.7, 0.0, 4.6],
    ['碧根果', '坚果', 1.1, 410.0, 9.6, 22.0, 70.0, 2.5, 3.0, 4.0],
    ['松子', '坚果', 0.8, 597.0, 3.7, 34.0, 16.0, 5.5, 1.0, 3.6],
    ['亚麻籽', '坚果', 0.6, 813.0, 27.3, 87.0, 255.0, 5.7, 0.0, 1.6],
    ['腰果', '坚果', 0.5, 660.0, 3.3, 25.0, 37.0, 6.7, 0.0, 5.9],
    ['芝麻', '坚果', 0.0, 468.0, 11.8, 97.0, 975.0, 14.6, 0.0, 0.3],
  ];

  // 「一次别超过多少克」：猪肝的维A 是日需的 60 倍/100g，照用户选的 200g 算会给出伤人的建议
  var MAX_G = {
    '猪肝': 30, '牛奶': 300, '杏仁': 30,
    '核桃': 30,
    '腰果': 30,
    '开心果': 30,
    '榛子': 30,
    '碧根果': 30,
    '夏威夷果': 30,
    '松子': 30,
    '葵花籽': 30,
    '南瓜子': 30,
    '芝麻': 30,
    '亚麻籽': 30,
    '柠檬': 30,
    '青柠': 30,
    '姜': 20,
    '大蒜': 20,
    '香茅': 10,
    '小葱': 30,
    '细香葱': 20,
    '香菜': 30,
    '欧芹': 30,
    '椰枣': 30,
    '酸角': 30
  };

  var NRV = {}, NLABEL = {}, NUNIT = {};
  NUTRIENTS.forEach(function (n) { NRV[n[0]] = n[3]; NLABEL[n[0]] = n[1]; NUNIT[n[0]] = n[2]; });
  var FOODS = FOODS_RAW.map(function (row) {
    var per = {};
    _NUT_COLS.forEach(function (col, i) { per[col] = row[2 + i]; });
    return { name: row[0], cat: row[1], per100: per, sugar: row[9],
             max_g: MAX_G[row[0]] || 0 };
  });

  function gramsOf(food, portion) {
    return (food.max_g > 0 && food.max_g < portion) ? food.max_g : portion;
  }

  function nutritionPlan(targets, opts) {
    opts = opts || {};
    var portion = opts.portion == null ? 200 : Number(opts.portion);
    var lowSugar = !!opts.lowSugar;
    var limitK = !!opts.limitK;
    var cats = opts.cats || null;
    var top = opts.top == null ? 8 : opts.top;

    var keys = [];
    (targets || []).forEach(function (t) {
      if (NRV[t] != null && keys.indexOf(t) === -1) keys.push(t);
    });
    if (!keys.length) {
      return { targets: [], portion: portion, rows: [],
               combo: { items: [], cover: {} }, gaps: [],
               error: '先选至少一个想补的营养素' };
    }

    var pool = FOODS.filter(function (f) { return !cats || cats.indexOf(f.cat) !== -1; });
    var rows = pool.map(function (food) {
      var grams = gramsOf(food, portion);
      var per100 = {}, pcts = {};
      keys.forEach(function (k) {
        per100[k] = food.per100[k] / NRV[k] * 100;      // 每 100g 能补到的百分比
        pcts[k] = per100[k] * grams / 100;
      });
      var cover = 0;
      keys.forEach(function (k) { cover += Math.min(1, pcts[k] / 100); });
      cover = cover / keys.length;
      var flags = [];
      if (limitK && food.per100.k >= 300) flags.push('钾偏高');
      if (lowSugar && food.sugar >= 15) flags.push('糖偏高');
      var score = cover;
      if (flags.indexOf('钾偏高') !== -1) score *= 0.6;
      if (flags.indexOf('糖偏高') !== -1) score *= 0.7;
      return { name: food.name, cat: food.cat, sugar: food.sugar,
               used: grams, capped: grams < portion,
               pct: pcts, pct100: per100, score: score, flags: flags };
    });

    // 同分（都够补满）时先比「每 100g 的含量」再比糖，否则补维 C 时
    // 冬枣（243mg）会因为糖高被含量只有四分之一的番石榴挤下去。
    function avg100(r) {
      var sum = 0, n = 0;
      for (var k in r.pct100) { sum += r.pct100[k]; n++; }
      return n ? sum / n : 0;
    }
    rows.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var pa = avg100(a), pb = avg100(b);
      if (pb !== pa) return pb - pa;
      if (a.sugar !== b.sugar) return a.sugar - b.sugar;
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });

    var bestByTarget = {};
    keys.forEach(function (k) {
      var m = 0;
      rows.forEach(function (r) { if (r.pct[k] > m) m = r.pct[k]; });
      bestByTarget[k] = m;
    });
    var gaps = keys.filter(function (k) { return bestByTarget[k] < 30; });

    return {
      targets: keys.map(function (k) {
        return { key: k, label: NLABEL[k], unit: NUNIT[k], nrv: NRV[k],
                 best_pct: bestByTarget[k] };
      }),
      portion: portion,
      rows: rows.slice(0, top),
      combo: nutritionCombo(rows, keys),
      gaps: gaps
    };
  }

  function nutritionCombo(rows, keys) {
    var picked = [], cover = {}, remaining = rows.slice();
    keys.forEach(function (k) { cover[k] = 0; });
    for (var slot = 0; slot < 3; slot++) {
      var best = null, bestGain = 0, bestG = 0;
      remaining.forEach(function (row) {
        var grams = row.used >= 100 ? 100 : row.used;
        var gain = 0, waste = 0;
        keys.forEach(function (k) {
          var add = row.pct100[k] * grams / 100;
          gain += Math.min(1, (cover[k] + add) / 100) - Math.min(1, cover[k] / 100);
          waste += Math.max(0, cover[k] + add - 100) / 100;
        });
        var value = gain - 0.25 * waste;   // 够用就好：同样能补齐，选浪费少的
        if (value > bestGain + 1e-9) { best = row; bestGain = value; bestG = grams; }
      });
      if (!best) break;
      var pct = {};
      keys.forEach(function (k) { pct[k] = best.pct100[k] * bestG / 100; });
      picked.push({ name: best.name, cat: best.cat, g: bestG, pct: pct });
      keys.forEach(function (k) { cover[k] += pct[k]; });
      remaining = remaining.filter(function (r) { return r !== best; });
    }
    var out = {};
    keys.forEach(function (k) { out[k] = cover[k]; });
    return { items: picked, cover: out };
  }

  return {
    decide: decide,
    nutritionPlan: nutritionPlan,
    nutritionNutrients: NUTRIENTS,
    nutritionFoods: FOODS_RAW,
    validateCase: validateCase,
    hardReasons: hardReasons,
    quoteKey: function(it, fields, unit) {
      return JSON.stringify([it.name,it.price,unit||'cny',fields.map(f=>[f.key,String(it[f.key]??'')])]);
    },
    quoteIssue: function(it) {
      const title=String(it.name||'');
      if (/显卡|显存|GDDR|(?:GTX|RTX|RX)\s*\d/i.test(title) && !/笔记本|游戏本|整机|内存|SSD|RAM\b/i.test(title)) {
        const sizes=new Set(Array.from(title.matchAll(/(?:^|[^\d.])(\d{1,2})\s*GB?(?![a-z])/gi),m=>+m[1]));
        if(sizes.size>1) return '标题含多个显存版本，请将名称改为实际购买的版本';
        if(sizes.size && toNum(it.vram_gb)!=null && !sizes.has(toNum(it.vram_gb))) return '名称与显存参数不一致';
      }
      const versions=new Set(Array.from(title.matchAll(/(\d{1,2})\s*(?:GB?)?\s*\+\s*(\d{2,4})/gi),m=>m[1]+'+'+m[2]));
      return versions.size>1?'名称含多个容量组合，请只保留实际购买的版本':'';
    },
    scoreItems: scoreItems,
    counterfactual: counterfactual,
    sensitivity: sensitivity,
    toNum: toNum,
    pyRound: pyRound,
    roundHalfEven: roundHalfEven
  };
});
