// 架空のCSVを2本作る（npm run sample）
//   sample/A店風_注文_2026Q4.csv … UTF-8、日付 2026/12/01、税込、商品コードは先頭0つき
//   sample/B店風_受注_2026Q4.csv … Shift_JIS・CRLF、日付 20261201、税抜、
//                                    先頭0が消えたコード・商品名の表記ゆれ・重複行・壊れた行あり
// 乱数は種を固定しているので、何度動かしても同じファイルになる
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const context = {};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root, 'src/SampleData.gs'), 'utf8'), context);
const master = context.SAMPLE_MASTER;

// 種を固定した乱数（mulberry32）
function createRandom(seed) {
  let a = seed;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = createRandom(20261220);
const pick = (list) => list[Math.floor(random() * list.length)];
const between = (min, max) => min + Math.floor(random() * (max - min + 1));

// よく売れる商品に偏らせる（ランキングに差が出るように）
const weighted = master.flatMap((item, index) =>
  Array(index % 7 === 0 ? 6 : index % 3 === 0 ? 3 : 1).fill(item),
);

function randomDate() {
  const month = pick([10, 11, 12]);
  const lastDay = new Date(Date.UTC(2026, month, 0)).getUTCDate();
  return { year: 2026, month, day: between(1, lastDay) };
}
const pad = (n) => String(n).padStart(2, '0');
const taxIncluded = (priceExYen) => Math.floor((priceExYen * 110) / 100);
const quote = (value) => (/[",\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value);
const toCsv = (rows, newline) =>
  rows.map((row) => row.map((v) => quote(String(v))).join(',')).join(newline) + newline;

// A店風：260行
const aRows = [['注文番号', '注文日', '商品コード', '商品名', '数量', '単価（税込）']];
for (let i = 1; i <= 260; i++) {
  const d = randomDate();
  const item = pick(weighted);
  aRows.push([
    'A-' + String(100000 + i),
    `${d.year}/${pad(d.month)}/${pad(d.day)}`,
    item[0],
    item[1],
    between(1, 3),
    taxIncluded(item[2]),
  ]);
}

// B店風：200行 ＋ 重複12行 ＋ 壊れた行2行
function nameVariant(name) {
  const kind = between(0, 4);
  if (kind === 1) return '【人気】' + name;
  if (kind === 2) return name.replace(/ /g, '　');
  if (kind === 3)
    return name.replace(/[0-9A-Za-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  return name;
}
const bRows = [['受注ID', '受注日', '品番', '品名', '個数', '単価（税抜）']];
const bData = [];
for (let i = 1; i <= 200; i++) {
  const d = randomDate();
  const item = pick(weighted);
  const codeKind = between(0, 9);
  // 表計算ソフトで開いて保存し直したように、先頭0が消えた品番を混ぜる。数件は品番が空
  const code =
    codeKind < 4 ? String(Number(item[0])) : codeKind === 9 && i % 3 === 0 ? '' : item[0];
  bData.push([
    'B' + String(5000 + i),
    `${d.year}${pad(d.month)}${pad(d.day)}`,
    code,
    nameVariant(item[1]),
    between(1, 4),
    item[2],
  ]);
}
for (let i = 0; i < 12; i++) bData.push(bData[between(0, 199)].slice());
bData.push(['B5901', '20261131', '00105', 'リネンハンカチ 生成り', 1, 900]);
bData.push(['B5902', '20261205', '00999', '試供品セット', 1, 0]);
bData.sort((x, y) => (x[1] + x[0] < y[1] + y[0] ? -1 : 1));
bRows.push(...bData);

// Shift_JIS に書き出す（Node は Shift_JIS への変換を持たないので、読み取りの表から逆引き表を作る）
function buildShiftJisTable() {
  const decoder = new TextDecoder('shift_jis');
  const table = new Map();
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    if (lead > 0x9f && lead < 0xe0) continue;
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      if (trail === 0x7f) continue;
      const char = decoder.decode(Uint8Array.of(lead, trail));
      if (char.length === 1 && char !== '\uFFFD' && !table.has(char))
        table.set(char, [lead, trail]);
    }
  }
  return table;
}
function encodeShiftJis(text) {
  const table = buildShiftJisTable();
  const bytes = [];
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code < 0x80) bytes.push(code);
    else if (table.has(char)) bytes.push(...table.get(char));
    else throw new Error('Shift_JIS にできない文字：' + char);
  }
  return Buffer.from(bytes);
}

const outDir = path.join(root, 'sample');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'A店風_注文_2026Q4.csv'), toCsv(aRows, '\n'), 'utf8');
fs.writeFileSync(path.join(outDir, 'B店風_受注_2026Q4.csv'), encodeShiftJis(toCsv(bRows, '\r\n')));
console.log(`A店風 ${aRows.length - 1}行、B店風 ${bRows.length - 1}行を sample/ に作りました`);
