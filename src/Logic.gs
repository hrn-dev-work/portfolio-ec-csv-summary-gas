// 変換と集計のロジック（純粋な関数だけ。Drive・シートには触らない）
// Node のテスト（test/run.js）からも同じファイルを読み込んで確かめる

var DEFAULT_SETTINGS = {
  folderId: '',
  taxRatePercent: 10,
  lowStockThreshold: 10,
  rankingLimit: 10,
};

// 「設定」シートの項目名 → 設定のキー
var SETTING_KEYS = {
  取り込みフォルダID: 'folderId',
  '消費税率（%）': 'taxRatePercent',
  在庫アラートの基準: 'lowStockThreshold',
  ランキングの件数: 'rankingLimit',
};

// お店ごとのCSVの形。列は「名前」で探す（列の順番が変わっても読める）
var STORE_FORMATS = {
  A: {
    storeName: 'A店風',
    isTaxIncluded: true,
    columns: {
      orderId: ['注文番号'],
      orderDate: ['注文日'],
      code: ['商品コード'],
      productName: ['商品名'],
      quantity: ['数量'],
      unitPriceYen: ['単価（税込）', '販売価格（税込）'],
    },
  },
  B: {
    storeName: 'B店風',
    isTaxIncluded: false,
    columns: {
      orderId: ['受注ID'],
      orderDate: ['受注日'],
      code: ['品番'],
      productName: ['品名'],
      quantity: ['個数'],
      unitPriceYen: ['単価（税抜）'],
    },
  },
};

var CODE_LENGTH = 5;
var UNIFIED_HEADER = [
  '店',
  '注文番号',
  '注文日',
  '月',
  '商品コード',
  '商品名',
  '数量',
  '売上（税込・円）',
  '元のファイル',
];

// 全角・半角、前後と連続の空白をそろえる
function normalizeText(value) {
  return String(value == null ? '' : value)
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

// 列名の比べ方：全角・半角とカッコ、空白の違いを無視する
function normalizeHeader(value) {
  return normalizeText(value)
    .replace(/^\uFEFF/, '')
    .replace(/\s/g, '')
    .toLowerCase();
}

// 商品名の表記ゆれを吸収する：【人気】などの飾り、空白、全角・半角、大文字・小文字
function normalizeProductName(value) {
  return normalizeText(value)
    .replace(/[【[][^】\]]*[】\]]/g, '')
    .replace(/\s/g, '')
    .toLowerCase();
}

// UTF-8 として読めなかった文字（U+FFFD）があれば、文字コードが違う
function hasBrokenCharacters(text) {
  return String(text).indexOf('\uFFFD') !== -1;
}

function stripBom(text) {
  return String(text).replace(/^\uFEFF/, '');
}

function parseSettings(rows) {
  var settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  (rows || []).forEach(function (row) {
    var key = findSettingKey_(row[0]);
    if (!key) return;
    var value = row[1];
    if (key === 'folderId') {
      settings.folderId = normalizeText(value);
      return;
    }
    var number = toInteger_(value);
    if (number !== null && number >= 0) settings[key] = number;
  });
  if (settings.rankingLimit < 1) settings.rankingLimit = DEFAULT_SETTINGS.rankingLimit;
  return settings;
}

function findSettingKey_(label) {
  var target = normalizeHeader(label);
  var labels = Object.keys(SETTING_KEYS);
  for (var i = 0; i < labels.length; i++) {
    if (normalizeHeader(labels[i]) === target) return SETTING_KEYS[labels[i]];
  }
  return null;
}

// 先頭0が消えた商品コード（123）も、5桁（00123）にそろえる
function normalizeCode(value) {
  var text = normalizeText(value).replace(/\.0+$/, '');
  if (text === '') return '';
  if (/^\d+$/.test(text) && text.length <= CODE_LENGTH) {
    return ('0'.repeat(CODE_LENGTH) + text).slice(-CODE_LENGTH);
  }
  return text;
}

// 「商品マスタ」シートの行 → { byCode, byName, items }
function parseMaster(rows) {
  var byCode = {};
  var byName = {};
  var items = [];
  (rows || []).forEach(function (row) {
    var code = normalizeCode(row[0]);
    var name = normalizeText(row[1]);
    if (!code || !name) return;
    var item = {
      code: code,
      name: name,
      priceYen: toInteger_(row[2]),
      stock: toInteger_(row[3]),
    };
    byCode[code] = item;
    byName[normalizeProductName(name)] = item;
    items.push(item);
  });
  return { byCode: byCode, byName: byName, items: items };
}

// 見出しの行から、どのお店の形かを当てる。どれにも合わなければ null
function detectFormat(headerRow) {
  var keys = Object.keys(STORE_FORMATS);
  for (var i = 0; i < keys.length; i++) {
    if (findMissingColumns_(headerRow, STORE_FORMATS[keys[i]]).length === 0) return keys[i];
  }
  return null;
}

// 列の位置を名前で探す。見つからない列があればエラーにする
function findColumns(headerRow, formatKey) {
  var format = STORE_FORMATS[formatKey];
  var missing = findMissingColumns_(headerRow, format);
  if (missing.length > 0) {
    throw new Error('列が見つかりません：' + missing.join('、'));
  }
  var normalized = (headerRow || []).map(normalizeHeader);
  var indexes = {};
  Object.keys(format.columns).forEach(function (key) {
    indexes[key] = indexOfAny_(normalized, format.columns[key]);
  });
  return indexes;
}

function findMissingColumns_(headerRow, format) {
  var normalized = (headerRow || []).map(normalizeHeader);
  return Object.keys(format.columns)
    .filter(function (key) {
      return indexOfAny_(normalized, format.columns[key]) === -1;
    })
    .map(function (key) {
      return format.columns[key][0];
    });
}

function indexOfAny_(normalizedHeaders, names) {
  for (var i = 0; i < names.length; i++) {
    var index = normalizedHeaders.indexOf(normalizeHeader(names[i]));
    if (index !== -1) return index;
  }
  return -1;
}

// 2026/12/01、2026/1/5、2026-12-01、20261201 を 2026-12-01 にそろえる。読めなければ null
function parseOrderDate(value) {
  var text = normalizeText(value);
  var match =
    text.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s.*)?$/) ||
    text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!match) return null;
  var year = Number(match[1]);
  var month = Number(match[2]);
  var day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  var lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > lastDay) return null;
  return year + '-' + pad2_(month) + '-' + pad2_(day);
}

// 「1,980」「¥1,980」「1980円」を整数に。読めなければ null
function toInteger_(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  var text = normalizeText(value).replace(/[,¥円\\]/g, '');
  if (!/^-?\d+$/.test(text)) return null;
  return Number(text);
}

// 1行の売上（税込・円）。税抜の店は、行ごとに税を足して1円未満を切り捨てる
function calcAmountYen(unitPriceYen, quantity, isTaxIncluded, taxRatePercent) {
  var subtotal = unitPriceYen * quantity;
  if (isTaxIncluded) return subtotal;
  return Math.floor((subtotal * (100 + taxRatePercent)) / 100);
}

// CSVの行（見出しを含む2次元配列）→ 統一形式のレコードと、要確認の行
function convertRows(rows, formatKey, master, settings, sourceName) {
  var format = STORE_FORMATS[formatKey];
  var columns = findColumns(rows[0], formatKey);
  var records = [];
  var errors = [];
  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];
    var lineNumber = i + 1;
    if (isBlankRow_(row)) continue;
    var reasons = [];

    var orderId = normalizeText(row[columns.orderId]);
    if (!orderId) reasons.push('注文番号が空');

    var orderDate = parseOrderDate(row[columns.orderDate]);
    if (!orderDate) reasons.push('日付が読めない（' + normalizeText(row[columns.orderDate]) + '）');

    var quantity = toInteger_(row[columns.quantity]);
    if (quantity === null || quantity <= 0) reasons.push('数量が正しくない');

    var unitPriceYen = toInteger_(row[columns.unitPriceYen]);
    if (unitPriceYen === null || unitPriceYen < 0) reasons.push('単価が正しくない');

    var item = findItem_(master, row[columns.code], row[columns.productName]);
    if (!item)
      reasons.push(
        '商品マスタに無い（' + normalizeText(row[columns.code] || row[columns.productName]) + '）',
      );

    if (reasons.length > 0) {
      errors.push({
        sourceName: sourceName,
        lineNumber: lineNumber,
        reason: reasons.join('／'),
        raw: row.join(','),
      });
      continue;
    }
    records.push({
      storeName: format.storeName,
      orderId: orderId,
      orderDate: orderDate,
      month: orderDate.slice(0, 7),
      code: item.code,
      productName: item.name,
      quantity: quantity,
      amountYen: calcAmountYen(
        unitPriceYen,
        quantity,
        format.isTaxIncluded,
        settings.taxRatePercent,
      ),
      sourceName: sourceName,
    });
  }
  return { records: records, errors: errors };
}

// 商品コードで探し、コードが空や不明なら、表記ゆれをそろえた商品名で探す
function findItem_(master, rawCode, rawName) {
  var code = normalizeCode(rawCode);
  if (code && master.byCode[code]) return master.byCode[code];
  if (code) return null;
  return master.byName[normalizeProductName(rawName)] || null;
}

function isBlankRow_(row) {
  return (row || []).every(function (cell) {
    return normalizeText(cell) === '';
  });
}

// 同じ店・同じ注文番号・同じ商品の行は1つにする（同じファイルを2回入れても売上は1回分）
function dedupeRecords(records) {
  var seen = {};
  var unique = [];
  records.forEach(function (record) {
    var key = [record.storeName, record.orderId, record.code].join('|');
    if (seen[key]) return;
    seen[key] = true;
    unique.push(record);
  });
  return { records: unique, duplicateCount: records.length - unique.length };
}

function sortRecords(records) {
  return records.slice().sort(function (a, b) {
    return (
      compare_(a.orderDate, b.orderDate) ||
      compare_(a.storeName, b.storeName) ||
      compare_(a.orderId, b.orderId) ||
      compare_(a.code, b.code)
    );
  });
}

function buildUnifiedRows(records) {
  return sortRecords(records).map(function (r) {
    return [
      r.storeName,
      r.orderId,
      r.orderDate,
      r.month,
      r.code,
      r.productName,
      r.quantity,
      r.amountYen,
      r.sourceName,
    ];
  });
}

// 月別売上：[月, A店風, B店風, 合計]
function summarizeByMonth(records) {
  var storeNames = Object.keys(STORE_FORMATS).map(function (key) {
    return STORE_FORMATS[key].storeName;
  });
  var byMonth = {};
  records.forEach(function (r) {
    if (!byMonth[r.month]) byMonth[r.month] = {};
    byMonth[r.month][r.storeName] = (byMonth[r.month][r.storeName] || 0) + r.amountYen;
  });
  return Object.keys(byMonth)
    .sort()
    .map(function (month) {
      var amounts = storeNames.map(function (name) {
        return byMonth[month][name] || 0;
      });
      var total = amounts.reduce(function (sum, n) {
        return sum + n;
      }, 0);
      return [month].concat(amounts, [total]);
    });
}

function buildMonthlyHeader() {
  var storeNames = Object.keys(STORE_FORMATS).map(function (key) {
    return STORE_FORMATS[key].storeName;
  });
  return ['月'].concat(storeNames, ['合計']);
}

// 商品別ランキング（売上の多い順、同じなら商品コード順）：[順位, コード, 商品名, 数量, 売上]
function rankProducts(records, limit) {
  var byCode = {};
  records.forEach(function (r) {
    if (!byCode[r.code])
      byCode[r.code] = { code: r.code, name: r.productName, quantity: 0, amountYen: 0 };
    byCode[r.code].quantity += r.quantity;
    byCode[r.code].amountYen += r.amountYen;
  });
  return Object.keys(byCode)
    .map(function (code) {
      return byCode[code];
    })
    .sort(function (a, b) {
      return b.amountYen - a.amountYen || compare_(a.code, b.code);
    })
    .slice(0, limit)
    .map(function (p, index) {
      return [index + 1, p.code, p.name, p.quantity, p.amountYen];
    });
}

// 在庫が基準以下の商品（少ない順）：[コード, 商品名, 在庫]
function findLowStock(items, threshold) {
  return items
    .filter(function (item) {
      return item.stock !== null && item.stock <= threshold;
    })
    .sort(function (a, b) {
      return a.stock - b.stock || compare_(a.code, b.code);
    })
    .map(function (item) {
      return [item.code, item.name, item.stock];
    });
}

function buildErrorRows(errors) {
  return errors.map(function (e) {
    return [e.sourceName, e.lineNumber, e.reason, e.raw];
  });
}

function compare_(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}
