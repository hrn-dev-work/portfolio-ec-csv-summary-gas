// GASのコード（src/Logic.gs）をそのまま読み込み、Drive・シートに触らない関数をテストする。
// 実行：npm test
// 期待値は手で書いた値をそのまま書く（本体と同じ計算で作らない）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const g = { console };
vm.createContext(g);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'SampleData.gs'), 'utf8'), g);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'Logic.gs'), 'utf8'), g);
// vm の中で作られた配列は別の世界の Array なので、比べるときは JSON で作り直す
const plain = (x) => JSON.parse(JSON.stringify(x));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('  NG  ' + name + '\n' + e.stack);
    process.exitCode = 1;
  }
}

// GAS の Utilities.parseCsv の代わり（テスト用。引用符つきの値も読む）
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) rows.push(row.concat([cell]));
  return rows;
}

const master = g.parseMaster(g.SAMPLE_MASTER);
const settings = g.parseSettings([]);
const A_HEADER = ['注文番号', '注文日', '商品コード', '商品名', '数量', '単価（税込）'];
const B_HEADER = ['受注ID', '受注日', '品番', '品名', '個数', '単価（税抜）'];

function record(overrides) {
  return Object.assign(
    {
      storeName: 'A店風',
      orderId: 'A-1',
      orderDate: '2026-12-01',
      month: '2026-12',
      code: '00101',
      productName: 'ステンレスマグ 350ml',
      quantity: 1,
      amountYen: 1980,
      sourceName: 'a.csv',
    },
    overrides,
  );
}

console.log('文字コードと見出し');

test('UTF-8として読めない文字（U+FFFD）があるとき、文字コード違いと判定される', () => {
  const result = g.hasBrokenCharacters('��ID,�󒍓�');

  assert.strictEqual(result, true);
});

test('ふつうの日本語のとき、文字コード違いと判定されない', () => {
  const result = g.hasBrokenCharacters('受注ID,受注日');

  assert.strictEqual(result, false);
});

test('先頭にBOMがあるとき、取り除かれる', () => {
  const result = g.stripBom('\uFEFF注文番号,注文日');

  assert.strictEqual(result, '注文番号,注文日');
});

test('A店風の見出しのとき、Aと判定される', () => {
  const result = g.detectFormat(A_HEADER);

  assert.strictEqual(result, 'A');
});

test('B店風の見出しで列の順番が違うとき、Bと判定される', () => {
  const result = g.detectFormat(['品名', '受注ID', '個数', '受注日', '単価（税抜）', '品番']);

  assert.strictEqual(result, 'B');
});

test('見出しが半角カッコや空白入りのとき、同じ列として扱われる', () => {
  const result = g.detectFormat([
    '注文番号 ',
    '注文日',
    '商品コード',
    '商品名',
    '数量',
    '単価(税込)',
  ]);

  assert.strictEqual(result, 'A');
});

test('どのお店の形にも合わないとき、null になる', () => {
  const result = g.detectFormat(['日付', '金額']);

  assert.strictEqual(result, null);
});

test('列が足りないとき、足りない列名つきのエラーになる', () => {
  const header = ['注文番号', '注文日', '商品コード', '商品名'];

  assert.throws(() => g.findColumns(header, 'A'), /列が見つかりません：数量、単価（税込）/);
});

test('列の順番が違うとき、名前で正しい位置が見つかる', () => {
  const result = g.findColumns(['品名', '受注ID', '個数', '受注日', '単価（税抜）', '品番'], 'B');

  assert.deepStrictEqual(plain(result), {
    orderId: 1,
    orderDate: 3,
    code: 5,
    productName: 0,
    quantity: 2,
    unitPriceYen: 4,
  });
});

console.log('日付・コード・金額');

test('「2026/12/01」のとき、2026-12-01 になる', () => {
  assert.strictEqual(g.parseOrderDate('2026/12/01'), '2026-12-01');
});

test('「20261201」のとき、2026-12-01 になる', () => {
  assert.strictEqual(g.parseOrderDate('20261201'), '2026-12-01');
});

test('「2026/1/5 13:20」のように0なし・時刻つきのとき、2026-01-05 になる', () => {
  assert.strictEqual(g.parseOrderDate('2026/1/5 13:20'), '2026-01-05');
});

test('年末の「2026/12/31」のとき、そのまま読める', () => {
  assert.strictEqual(g.parseOrderDate('2026/12/31'), '2026-12-31');
});

test('11月31日のように無い日付のとき、null になる', () => {
  assert.strictEqual(g.parseOrderDate('20261131'), null);
});

test('うるう年でない2月29日のとき、null になる', () => {
  assert.strictEqual(g.parseOrderDate('2026/02/29'), null);
});

test('空文字のとき、null になる', () => {
  assert.strictEqual(g.parseOrderDate(''), null);
});

test('先頭0が消えた「123」のとき、「00123」に戻る', () => {
  assert.strictEqual(g.normalizeCode('123'), '00123');
});

test('数値の123のとき、「00123」に戻る', () => {
  assert.strictEqual(g.normalizeCode(123), '00123');
});

test('全角の「００１２３」のとき、「00123」になる', () => {
  assert.strictEqual(g.normalizeCode('００１２３'), '00123');
});

test('空のとき、空文字になる', () => {
  assert.strictEqual(g.normalizeCode(''), '');
});

test('税込の店のとき、単価×数量のままになる', () => {
  assert.strictEqual(g.calcAmountYen(1980, 3, true, 10), 5940);
});

test('税抜の店のとき、10%を足して1円未満を切り捨てる', () => {
  assert.strictEqual(g.calcAmountYen(999, 1, false, 10), 1098);
});

test('数量が0のとき、0円になる', () => {
  assert.strictEqual(g.calcAmountYen(900, 0, false, 10), 0);
});

console.log('表記ゆれ');

test('【人気】の飾り・全角英数字・全角空白があるとき、同じ商品名として扱われる', () => {
  const a = g.normalizeProductName('【人気】はちみつ　２００ｇ');
  const b = g.normalizeProductName('はちみつ 200g');

  assert.strictEqual(a, b);
});

console.log('変換');

test('A店風の1行のとき、統一形式の1件になる', () => {
  const rows = [A_HEADER, ['A-1', '2026/12/01', '00101', 'ステンレスマグ 350ml', '2', '1,980']];

  const result = g.convertRows(rows, 'A', master, settings, 'a.csv');

  assert.deepStrictEqual(plain(result.records), [record({ quantity: 2, amountYen: 3960 })]);
});

test('B店風で先頭0が消え、商品名がゆれているとき、マスタの商品名にそろう', () => {
  const rows = [
    B_HEADER,
    ['B1', '20261201', '101', '【人気】ステンレスマグ　３５０ｍｌ', '1', '1800'],
  ];

  const result = g.convertRows(rows, 'B', master, settings, 'b.csv');

  assert.deepStrictEqual(plain(result.records), [
    record({ storeName: 'B店風', orderId: 'B1', amountYen: 1980, sourceName: 'b.csv' }),
  ]);
});

test('品番が空のとき、商品名で商品マスタから探す', () => {
  const rows = [B_HEADER, ['B2', '20261201', '', 'リネンハンカチ　白', '1', '900']];

  const result = g.convertRows(rows, 'B', master, settings, 'b.csv');

  assert.strictEqual(result.records[0].code, '00104');
});

test('マスタに無い商品コードのとき、要確認に回る', () => {
  const rows = [B_HEADER, ['B3', '20261205', '00999', '試供品セット', '1', '0']];

  const result = g.convertRows(rows, 'B', master, settings, 'b.csv');

  assert.deepStrictEqual(plain(result.errors), [
    {
      sourceName: 'b.csv',
      lineNumber: 2,
      reason: '商品マスタに無い（00999）',
      raw: 'B3,20261205,00999,試供品セット,1,0',
    },
  ]);
});

test('日付と数量がおかしいとき、理由が両方書かれる', () => {
  const rows = [A_HEADER, ['A-9', '2026/13/01', '00101', 'ステンレスマグ 350ml', '0', '1980']];

  const result = g.convertRows(rows, 'A', master, settings, 'a.csv');

  assert.strictEqual(result.errors[0].reason, '日付が読めない（2026/13/01）／数量が正しくない');
});

test('空の行のとき、無視される', () => {
  const rows = [A_HEADER, ['', '', '', '', '', '']];

  const result = g.convertRows(rows, 'A', master, settings, 'a.csv');

  assert.deepStrictEqual([result.records.length, result.errors.length], [0, 0]);
});

test('見出しだけのとき、0件になる', () => {
  const result = g.convertRows([A_HEADER], 'A', master, settings, 'a.csv');

  assert.strictEqual(result.records.length, 0);
});

console.log('重複');

test('同じ店・注文番号・商品の行が2つあるとき、1件になる', () => {
  const result = g.dedupeRecords([record(), record()]);

  assert.deepStrictEqual([result.records.length, result.duplicateCount], [1, 1]);
});

test('同じ注文番号でも店が違うとき、別の件として残る', () => {
  const result = g.dedupeRecords([record(), record({ storeName: 'B店風' })]);

  assert.strictEqual(result.records.length, 2);
});

test('同じファイルを2回取り込んだとき、売上は1回分になる', () => {
  const rows = [A_HEADER, ['A-1', '2026/12/01', '00101', 'ステンレスマグ 350ml', '1', '1980']];
  const first = g.convertRows(rows, 'A', master, settings, 'a.csv').records;
  const second = g.convertRows(rows, 'A', master, settings, 'a (1).csv').records;

  const result = g.summarizeByMonth(g.dedupeRecords(first.concat(second)).records);

  assert.deepStrictEqual(plain(result), [['2026-12', 1980, 0, 1980]]);
});

console.log('集計');

test('2つの店と2つの月があるとき、月ごと・店ごとに合計される', () => {
  const records = [
    record({ month: '2026-12', amountYen: 1000 }),
    record({ month: '2026-11', amountYen: 500 }),
    record({ storeName: 'B店風', month: '2026-12', amountYen: 300 }),
  ];

  const result = g.summarizeByMonth(records);

  assert.deepStrictEqual(plain(result), [
    ['2026-11', 500, 0, 500],
    ['2026-12', 1000, 300, 1300],
  ]);
});

test('0件のとき、月別売上も空になる', () => {
  assert.deepStrictEqual(plain(g.summarizeByMonth([])), []);
});

test('売上が同じ商品があるとき、商品コード順に並ぶ', () => {
  const records = [
    record({ code: '00102', productName: 'B', amountYen: 100 }),
    record({ code: '00101', productName: 'A', amountYen: 100 }),
    record({ code: '00103', productName: 'C', amountYen: 300, quantity: 2 }),
  ];

  const result = g.rankProducts(records, 10);

  assert.deepStrictEqual(plain(result), [
    [1, '00103', 'C', 2, 300],
    [2, '00101', 'A', 1, 100],
    [3, '00102', 'B', 1, 100],
  ]);
});

test('上限が2のとき、上位2件だけになる', () => {
  const records = [
    record({ code: '00101', amountYen: 300 }),
    record({ code: '00102', amountYen: 200 }),
    record({ code: '00103', amountYen: 100 }),
  ];

  const result = g.rankProducts(records, 2);

  assert.deepStrictEqual(
    plain(result).map((row) => row[1]),
    ['00101', '00102'],
  );
});

test('在庫が基準ちょうどのとき、アラートに入り、基準＋1は入らない', () => {
  const items = [
    { code: '00001', name: 'ちょうど', stock: 10 },
    { code: '00002', name: '＋1', stock: 11 },
    { code: '00003', name: '在庫なし', stock: 0 },
  ];

  const result = g.findLowStock(items, 10);

  assert.deepStrictEqual(plain(result), [
    ['00003', '在庫なし', 0],
    ['00001', 'ちょうど', 10],
  ]);
});

console.log('設定');

test('設定シートが空のとき、既定値（税率10%・基準10・上位10件）になる', () => {
  const result = g.parseSettings([]);

  assert.deepStrictEqual(plain(result), {
    folderId: '',
    taxRatePercent: 10,
    lowStockThreshold: 10,
    rankingLimit: 10,
  });
});

test('値が書かれているとき、その値が使われ、数字でない値は既定値のままになる', () => {
  const result = g.parseSettings([
    ['取り込みフォルダID', ' abc123 '],
    ['消費税率（%）', '8'],
    ['在庫アラートの基準', 'たくさん'],
    ['ランキングの件数', 5],
  ]);

  assert.deepStrictEqual(plain(result), {
    folderId: 'abc123',
    taxRatePercent: 8,
    lowStockThreshold: 10,
    rankingLimit: 5,
  });
});

console.log('サンプルCSV（sample/）を通しで');

function loadSample(fileName, encoding) {
  const text = new TextDecoder(encoding).decode(
    fs.readFileSync(path.join(ROOT, 'sample', fileName)),
  );
  return parseCsv(g.stripBom(text));
}

test('B店風のCSVをUTF-8で読んだとき、文字化けとして見つかる', () => {
  const text = new TextDecoder('utf-8').decode(
    fs.readFileSync(path.join(ROOT, 'sample', 'B店風_受注_2026Q4.csv')),
  );

  assert.strictEqual(g.hasBrokenCharacters(text), true);
});

test('2つのCSVを取り込んだとき、460件・重複12件・要確認2件になる', () => {
  const a = g.convertRows(loadSample('A店風_注文_2026Q4.csv', 'utf-8'), 'A', master, settings, 'A');
  const b = g.convertRows(
    loadSample('B店風_受注_2026Q4.csv', 'shift_jis'),
    'B',
    master,
    settings,
    'B',
  );

  const deduped = g.dedupeRecords(a.records.concat(b.records));

  assert.deepStrictEqual(
    [deduped.records.length, deduped.duplicateCount, a.errors.length + b.errors.length],
    [460, 12, 2],
  );
});

test('商品マスタのとき、在庫10以下は10商品になる', () => {
  const result = g.findLowStock(master.items, 10);

  assert.strictEqual(result.length, 10);
});

console.log(`\n${passed} 件 ok`);
