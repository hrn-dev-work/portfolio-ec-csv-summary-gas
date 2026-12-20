// 外側の処理：Drive のCSVを読み、シートに書き、グラフを作る
// 変換と集計の中身は Logic.gs（テストあり）
/* global DEFAULT_SETTINGS, SAMPLE_MASTER, UNIFIED_HEADER, buildErrorRows, buildMonthlyHeader,
   buildUnifiedRows, convertRows, dedupeRecords, detectFormat, findLowStock, hasBrokenCharacters,
   parseMaster, parseSettings, rankProducts, stripBom, summarizeByMonth */

var SHEET = {
  settings: '設定',
  master: '商品マスタ',
  unified: '統一形式',
  summary: '集計',
  errors: '要確認',
  log: '実行ログ',
};
var FOLDER_NAME = 'EC集計_取り込み（架空）';
var HEADER_COLOR = '#e8eaed';
var ALERT_COLOR = '#f4c7c3';
// 列の幅（ピクセル）。autoResizeColumns は日本語の幅を狭く見積もるので、決めた幅にする
var COLUMN_WIDTHS = {
  設定: [170, 300, 380],
  商品マスタ: [90, 220, 120, 60],
  統一形式: [60, 90, 90, 70, 90, 220, 50, 120, 200],
  集計: [80, 90, 90, 90, 30, 50, 90, 220, 50, 120, 30, 90, 220, 50],
  要確認: [200, 50, 300, 420],
  実行ログ: [140, 70, 80, 110, 60, 70, 100],
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('CSV集計')
    .addItem('① 準備（シートと取り込みフォルダを作る）', 'setupSheets')
    .addItem('② 取り込んで集計する', 'runImport')
    .addToUi();
}

// ① 準備：設定・商品マスタのシートと、Drive の取り込みフォルダを作る（2回押しても作り直さない）
function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingsSheet = getOrCreateSheet_(ss, SHEET.settings);
  var folderId = '';
  if (settingsSheet.getLastRow() > 1) {
    folderId = parseSettings(settingsSheet.getDataRange().getValues().slice(1)).folderId;
  }
  if (!folderId) {
    folderId = DriveApp.createFolder(FOLDER_NAME).getId();
    fillSheet_(settingsSheet, [
      ['項目', '値', '説明'],
      ['取り込みフォルダID', folderId, 'このフォルダに置いたCSVを全部読みます'],
      [
        '消費税率（%）',
        DEFAULT_SETTINGS.taxRatePercent,
        '税抜の店の金額に足します（1円未満は切り捨て）',
      ],
      ['在庫アラートの基準', DEFAULT_SETTINGS.lowStockThreshold, 'この数以下の商品を赤くします'],
      ['ランキングの件数', DEFAULT_SETTINGS.rankingLimit, '商品別ランキングに出す件数'],
    ]);
  }

  var masterSheet = getOrCreateSheet_(ss, SHEET.master);
  if (masterSheet.getLastRow() <= 1) {
    masterSheet.getRange('A:A').setNumberFormat('@');
    fillSheet_(
      masterSheet,
      [['商品コード', '商品名', '価格（税抜・円）', '在庫']].concat(SAMPLE_MASTER),
    );
  }

  [SHEET.unified, SHEET.summary, SHEET.errors, SHEET.log].forEach(function (name) {
    getOrCreateSheet_(ss, name);
  });
  var folderUrl = DriveApp.getFolderById(folderId).getUrl();
  SpreadsheetApp.getUi().alert(
    '準備ができました。\n\nDrive の「' +
      FOLDER_NAME +
      '」フォルダに、2つのCSVを置いてから「② 取り込んで集計する」を押してください。\n\n' +
      folderUrl,
  );
}

// ② 取り込んで集計：フォルダのCSVを全部読み直して、シートを作り直す（何度押しても同じ結果）
function runImport() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) {
    SpreadsheetApp.getUi().alert('ほかの人が集計中です。少し待ってからもう一度押してください。');
    return;
  }
  try {
    var startedMs = Date.now();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var settings = parseSettings(readRows_(ss, SHEET.settings));
    if (!settings.folderId)
      throw new Error(
        '「設定」シートに取り込みフォルダIDがありません。先に「① 準備」を押してください。',
      );
    var master = parseMaster(readRows_(ss, SHEET.master));

    var records = [];
    var errors = [];
    var fileCount = 0;
    var inputRowCount = 0;
    listCsvFiles_(settings.folderId).forEach(function (file) {
      fileCount++;
      var rows = readCsv_(file);
      inputRowCount += Math.max(rows.length - 1, 0);
      var formatKey = rows.length > 0 ? detectFormat(rows[0]) : null;
      if (!formatKey) {
        errors.push({
          sourceName: file.getName(),
          lineNumber: 1,
          reason: 'どのお店の形にも合わない見出しです',
          raw: (rows[0] || []).join(','),
        });
        return;
      }
      var result = convertRows(rows, formatKey, master, settings, file.getName());
      records = records.concat(result.records);
      errors = errors.concat(result.errors);
    });

    var deduped = dedupeRecords(records);
    writeUnified_(ss, deduped.records);
    writeSummary_(ss, deduped.records, master, settings);
    writeErrors_(ss, errors);
    highlightLowStock_(ss, settings.lowStockThreshold);

    var elapsedSeconds = Math.round((Date.now() - startedMs) / 100) / 10;
    appendLog_(ss, [
      new Date(),
      fileCount,
      inputRowCount,
      deduped.records.length,
      deduped.duplicateCount,
      errors.length,
      elapsedSeconds,
    ]);
    ss.getSheetByName(SHEET.summary).activate();
    SpreadsheetApp.getUi().alert(
      '集計しました（' +
        elapsedSeconds +
        '秒）\n\n' +
        'CSV：' +
        fileCount +
        'ファイル・' +
        inputRowCount +
        '行\n' +
        '統一形式：' +
        deduped.records.length +
        '件（重複 ' +
        deduped.duplicateCount +
        '件を除外）\n' +
        '要確認：' +
        errors.length +
        '件',
    );
  } finally {
    lock.releaseLock();
  }
}

function listCsvFiles_(folderId) {
  var files = [];
  var iterator = DriveApp.getFolderById(folderId).getFiles();
  while (iterator.hasNext()) {
    var file = iterator.next();
    if (/\.csv$/i.test(file.getName()) || file.getMimeType() === 'text/csv') files.push(file);
  }
  return files.sort(function (a, b) {
    return a.getName() < b.getName() ? -1 : 1;
  });
}

// まず UTF-8 で読み、読めない文字があれば Shift_JIS で読み直す
function readCsv_(file) {
  var blob = file.getBlob();
  var text = blob.getDataAsString('UTF-8');
  if (hasBrokenCharacters(text)) text = blob.getDataAsString('Shift_JIS');
  return Utilities.parseCsv(stripBom(text));
}

function writeUnified_(ss, records) {
  var sheet = ss.getSheetByName(SHEET.unified);
  sheet.clear();
  var rows = [UNIFIED_HEADER].concat(buildUnifiedRows(records));
  sheet.getRange('B:E').setNumberFormat('@');
  sheet.getRange(1, 1, rows.length, UNIFIED_HEADER.length).setValues(rows);
  sheet.getRange(2, 8, Math.max(rows.length - 1, 1), 1).setNumberFormat('#,##0');
  styleHeader_(sheet, UNIFIED_HEADER.length);
  setColumnWidths_(sheet);
}

function writeSummary_(ss, records, master, settings) {
  var sheet = ss.getSheetByName(SHEET.summary);
  sheet.clear();
  sheet.getCharts().forEach(function (chart) {
    sheet.removeChart(chart);
  });

  var monthly = [buildMonthlyHeader()].concat(summarizeByMonth(records));
  var ranking = [['順位', '商品コード', '商品名', '数量', '売上（税込・円）']].concat(
    rankProducts(records, settings.rankingLimit),
  );
  var lowStock = [['商品コード', '商品名', '在庫']].concat(
    findLowStock(master.items, settings.lowStockThreshold),
  );

  writeBlock_(sheet, 1, 1, '月別売上（税込・円）', monthly);
  writeBlock_(
    sheet,
    1,
    6,
    '商品別ランキング（売上の多い順・上位' + settings.rankingLimit + '）',
    ranking,
  );
  writeBlock_(sheet, 1, 12, '在庫アラート（' + settings.lowStockThreshold + '以下）', lowStock);
  sheet
    .getRange(3, 2, Math.max(monthly.length - 1, 1), monthly[0].length - 1)
    .setNumberFormat('#,##0');
  sheet.getRange(3, 9, Math.max(ranking.length - 1, 1), 2).setNumberFormat('#,##0');
  if (lowStock.length > 1) sheet.getRange(3, 12, lowStock.length - 1, 3).setBackground(ALERT_COLOR);

  if (monthly.length > 1) {
    var chart = sheet
      .newChart()
      .asColumnChart()
      .addRange(sheet.getRange(2, 1, monthly.length, monthly[0].length - 1))
      .setNumHeaders(1)
      .setStacked()
      .setOption('title', '月別売上（店ごと・税込）')
      .setPosition(Math.max(monthly.length, ranking.length, lowStock.length) + 4, 1, 0, 0)
      .build();
    sheet.insertChart(chart);
  }
  setColumnWidths_(sheet);
}

function writeBlock_(sheet, row, column, title, rows) {
  sheet.getRange(row, column).setValue(title).setFontWeight('bold');
  // 商品コード（先頭0）と月（2026-12）は、日付や数値に変わらないよう文字のまま書く
  rows[0].forEach(function (name, index) {
    if (name.indexOf('コード') !== -1 || name === '月') {
      sheet.getRange(row + 1, column + index, rows.length, 1).setNumberFormat('@');
    }
  });
  sheet.getRange(row + 1, column, rows.length, rows[0].length).setValues(rows);
  sheet
    .getRange(row + 1, column, 1, rows[0].length)
    .setFontWeight('bold')
    .setBackground(HEADER_COLOR);
}

function writeErrors_(ss, errors) {
  var sheet = ss.getSheetByName(SHEET.errors);
  sheet.clear();
  var rows = [['ファイル', '行', '理由', '元の行']].concat(buildErrorRows(errors));
  sheet.getRange(1, 1, rows.length, 4).setNumberFormat('@').setValues(rows);
  styleHeader_(sheet, 4);
  setColumnWidths_(sheet);
}

// 「商品マスタ」の在庫の列で、基準以下を赤くする（条件付き書式なので在庫を直すと色も変わる）
function highlightLowStock_(ss, threshold) {
  var sheet = ss.getSheetByName(SHEET.master);
  setColumnWidths_(sheet);
  var range = sheet.getRange('D2:D');
  var rule = SpreadsheetApp.newConditionalFormatRule()
    .whenNumberLessThanOrEqualTo(threshold)
    .setBackground(ALERT_COLOR)
    .setRanges([range])
    .build();
  sheet.setConditionalFormatRules([rule]);
}

function appendLog_(ss, row) {
  var sheet = ss.getSheetByName(SHEET.log);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      '実行日時',
      'CSV数',
      '入力行数',
      '統一形式の件数',
      '重複',
      '要確認',
      'かかった秒数',
    ]);
    styleHeader_(sheet, 7);
    setColumnWidths_(sheet);
  }
  sheet.appendRow(row);
}

function readRows_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getDataRange().getValues().slice(1);
}

function fillSheet_(sheet, rows) {
  sheet.clear();
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  styleHeader_(sheet, rows[0].length);
  setColumnWidths_(sheet);
}

function styleHeader_(sheet, columnCount) {
  sheet.getRange(1, 1, 1, columnCount).setFontWeight('bold').setBackground(HEADER_COLOR);
  sheet.setFrozenRows(1);
}

function setColumnWidths_(sheet) {
  (COLUMN_WIDTHS[sheet.getName()] || []).forEach(function (width, index) {
    sheet.setColumnWidth(index + 1, width);
  });
}

function getOrCreateSheet_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
