// QUOTATION EXCEL (claude/quotation-excel-inquiry): 「匯出 Excel」改成跟列印 PDF 同樣的版面（字級、框線、底色、
// 紅色標題、備註），並新增「詢價 Excel」：總表＋每個大項一個分頁，單價清空，複價／小計／總表總計都是公式，
// 讓工班填單價就自動加總。用 ExcelJS（按下按鈕時才下載）才能寫出樣式與公式；舊的 SheetJS 版 exportToExcel
// 留在 output.js 不動，這裡覆寫同名函式。金額數字與 PDF 用同一套算法（Math.round 單價、Math.round 數量×單價）。

const EXCELJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
const EXCELJS_SRI = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';
let _excelJsLoading = null;
function loadExcelJS(){
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (_excelJsLoading) return _excelJsLoading;
  _excelJsLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = EXCELJS_URL; s.integrity = EXCELJS_SRI; s.crossOrigin = 'anonymous';
    s.onload = () => window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('ExcelJS 沒有載入'));
    s.onerror = () => reject(new Error('Excel 元件下載失敗，請確認網路後再試一次'));
    document.head.appendChild(s);
  }).catch(e => { _excelJsLoading = null; throw e; });
  return _excelJsLoading;
}

const XL_FONT = '微軟正黑體';
const XL_LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 55 60" width="110" height="120"><polygon points="27.5,0.0 9.86,10.6 9.86,4.46 6.26,4.46 6.26,12.76 0.0,16.53 0.0,27.76 1.44,27.76 1.44,17.24 27.5,1.58 53.56,17.24 53.56,28.11 55.0,28.11 55.0,16.53 27.5,0.0" fill="#4e4c4b"/><polygon points="53.56,42.76 27.5,58.42 1.44,42.76 1.44,32.24 0.0,32.24 0.0,43.47 27.5,60.0 55.0,43.47 55.0,32.59 53.56,32.59 53.56,42.76" fill="#4e4c4b"/><polygon points="36.26,40.65 36.26,17.92 19.18,17.92 19.18,41.3 24.41,41.3 24.41,47.13" fill="#4e4c4b"/><polygon points="25.6,24.44 35.29,19.1 35.29,40.06 25.38,45.35" fill="white"/><circle cx="27.89" cy="33.24" r="1.8" fill="#4e4c4b"/></svg>';
function xlLogoPng(){
  return new Promise(resolve => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = 110; c.height = 120;
          c.getContext('2d').drawImage(img, 0, 0, 110, 120);
          resolve(c.toDataURL('image/png'));
        } catch (e) { resolve(''); }
      };
      img.onerror = () => resolve('');
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(XL_LOGO_SVG);
    } catch (e) { resolve(''); }
  });
}

// ── 樣式（對應 quotation.css 的 .pd 列印樣式）──
const XL_THIN = c => ({ style: 'thin', color: { argb: 'FF' + c } });
const XL_MED = { style: 'medium', color: { argb: 'FF000000' } };
const XL_BOX = c => ({ top: XL_THIN(c), bottom: XL_THIN(c), left: XL_THIN(c), right: XL_THIN(c) });
const XL_FILL = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + c } });
const XL_NUM = '#,##0';
const XL_NUM_BLANK0 = '#,##0;-#,##0;""';
const xlFont = (sz, extra) => Object.assign({ name: XL_FONT, size: sz, color: { argb: 'FF000000' } }, extra || {});

function xlSet(cell, value, o){
  if (value !== undefined) cell.value = value;
  o = o || {};
  cell.font = xlFont(o.sz || 9, o.font);
  cell.alignment = Object.assign({ vertical: 'middle', horizontal: o.h || 'left', wrapText: !!o.wrap }, o.align || {});
  if (o.border) cell.border = o.border;
  if (o.fill) cell.fill = XL_FILL(o.fill);
  if (o.numFmt) cell.numFmt = o.numFmt;
  return cell;
}
const XL_COLS = [{ width: 6 }, { width: 46 }, { width: 6.5 }, { width: 8.5 }, { width: 11 }, { width: 13 }, { width: 18 }];
const XL_HEADS = ['項次', '名稱與說明', '單位', '預估數量', '單　價', '複　價', '備　註'];

function xlProject(){
  const v = id => (document.getElementById(id)?.value || '').trim();
  return {
    name: v('projName'), client: v('projClient'), addr: v('projAddr'),
    date: v('projDate') || new Date().toISOString().split('T')[0],
    email: v('projEmail') || 'shower.li@yutesign.com',
  };
}

function xlNewSheet(wb, name, printTitleRows){
  const ws = wb.addWorksheet(name, {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.47, right: 0.47, top: 0.55, bottom: 0.6, header: 0.2, footer: 0.25 }, horizontalCentered: true },
    views: [{ showGridLines: false }],
  });
  ws.columns = XL_COLS.map(c => ({ width: c.width }));
  if (printTitleRows) ws.pageSetup.printTitlesRow = printTitleRows;
  ws.headerFooter.oddFooter = '&C&8第 &P 頁，共 &N 頁';
  return ws;
}

// 公司抬頭（跟 PDF makePageHeader 一樣：標誌＋公司名＋聯絡資料，右側日期，下方粗黑線）。回傳下一個空白列號。
function xlPageHeader(ws, P, logoId, metaLine){
  ws.getRow(1).height = 22; ws.getRow(2).height = 14;
  if (logoId != null) ws.addImage(logoId, { tl: { col: 0.25, row: 0.15 }, ext: { width: 28, height: 31 }, editAs: 'oneCell' });
  ws.mergeCells('B1:E1');
  xlSet(ws.getCell('B1'), '宇德室內裝修股份有限公司', { sz: 12, font: { bold: true } });
  ws.mergeCells('F1:G1');
  xlSet(ws.getCell('F1'), '日期：' + P.date, { sz: 8.5, h: 'right' });
  ws.mergeCells('B2:G2');
  xlSet(ws.getCell('B2'), 'TEL: (02)2652-2112　　台北市忠孝東路六段70巷21弄2號　　E-mail: ' + P.email, { sz: 7.5, font: { color: { argb: 'FF333333' } } });
  let last = 2;
  if (metaLine) {
    ws.mergeCells('B3:G3');
    xlSet(ws.getCell('B3'), metaLine, { sz: 8 });
    ws.getRow(3).height = 14;
    last = 3;
  }
  for (let c = 1; c <= 7; c++) ws.getCell(last, c).border = { bottom: XL_MED };
  return last + 1;
}

function xlTitle(ws, r, text, sz){
  ws.mergeCells(r, 1, r, 7);
  xlSet(ws.getCell(r, 1), text, { sz, h: 'center', font: { bold: true, color: { argb: 'FFC0392B' } } });
  ws.getRow(r).height = sz + 12;
}

function xlColHeads(ws, r){
  XL_HEADS.forEach((t, i) => xlSet(ws.getCell(r, i + 1), t, { sz: 8.5, h: 'center', font: { bold: true }, fill: 'EBEBEB', border: XL_BOX('888888') }));
  ws.getRow(r).height = 18;
}

// 一列明細：[項次, 名稱, 單位, 數量, 單價, 複價, 備註]；單價／複價可以是數字或 {formula,result}
// 估算換行後需要幾行（中文字算 1、英數算 0.55），Excel 不會替指定高度的列自動長高，所以每列自己算高度。
function xlLines(text, perLine){
  return String(text == null ? '' : text).split('\n').reduce((n, part) => {
    let w = 0; for (const ch of part) w += ch.charCodeAt(0) < 0x2E80 ? 0.55 : 1;
    return n + Math.max(1, Math.ceil(w / perLine));
  }, 0);
}
function xlItemRow(ws, r, vals, o){
  o = o || {};
  ws.getRow(r).height = Math.ceil(Math.max(18, xlLines(vals[1], 26) * 12.5 + 5, xlLines(vals[6], 12) * 10.5 + 5));
  const b = XL_BOX(o.borderColor || 'AAAAAA');
  xlSet(ws.getCell(r, 1), vals[0], { h: 'center', border: b });
  xlSet(ws.getCell(r, 2), vals[1], { wrap: true, border: b });
  xlSet(ws.getCell(r, 3), vals[2], { h: 'center', border: b });
  xlSet(ws.getCell(r, 4), vals[3], { h: 'center', border: b });
  xlSet(ws.getCell(r, 5), vals[4], { h: 'right', border: b, numFmt: o.priceFmt || XL_NUM, fill: o.priceFill });
  xlSet(ws.getCell(r, 6), vals[5], { h: 'right', border: b, numFmt: o.amtFmt || XL_NUM });
  xlSet(ws.getCell(r, 7), vals[6], { sz: 7.5, wrap: true, border: b });
}

// 合計／小計列：A–E 合併放文字，F 放金額
function xlSumRow(ws, r, label, value, o){
  o = o || {};
  ws.mergeCells(r, 1, r, 5);
  const bc = o.borderColor || 'AAAAAA';
  const border = Object.assign(XL_BOX(bc), o.top ? { top: XL_MED } : {}, o.bottom ? { bottom: XL_MED } : {});
  const font = Object.assign({ bold: !!o.bold }, o.color ? { color: { argb: 'FF' + o.color } } : {});
  for (let c = 1; c <= 7; c++) xlSet(ws.getCell(r, c), undefined, { sz: o.sz || 9, h: 'right', font, border, fill: o.fill });
  ws.getCell(r, 1).value = label;
  ws.getCell(r, 6).value = value;
  ws.getCell(r, 6).numFmt = o.numFmt || XL_NUM;
  if (o.height) ws.getRow(r).height = o.height;
}

function xlSafeSheetName(raw, used){
  // Excel 分頁名稱不能有 \ / ? * [ ] :，全形的 ／＼？＊［］： 也一樣不行（否則開檔會「修復」掉整頁），一律換成「、」
  let n = [...String(raw)].map(ch => /[\\\/\?\*\[\]:]/.test(ch.normalize('NFKC')) ? '、' : ch).join('')
    .replace(/^'+|'+$/g, '').trim().slice(0, 31) || '工項';
  let k = 2, base = n;
  while (used.has(n.toLowerCase())) { const tail = '(' + (k++) + ')'; n = base.slice(0, 31 - tail.length) + tail; }
  used.add(n.toLowerCase());
  return n;
}
const xlSheetRef = name => "'" + name.replace(/'/g, "''") + "'";

async function xlSave(wb, fname){
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  if (window.showSaveFilePicker) {
    try {
      const fh = await window.showSaveFilePicker({ suggestedName: fname, types: [{ description: 'Excel 試算表', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }] });
      const w = await fh.createWritable(); await w.write(blob); await w.close();
      return;
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function xlStart(fallback){
  if (!quoteItems.length) { alert('請先加入工項再匯出'); return null; }
  let ExcelJS;
  try { ExcelJS = await loadExcelJS(); }
  catch (e) {
    if (fallback) { await fallback(); return null; }
    alert(e.message); return null;
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = '宇德室內裝修股份有限公司';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;
  const png = await xlLogoPng();
  const logoId = png ? wb.addImage({ base64: png, extension: 'png' }) : null;
  return { wb, logoId, P: xlProject() };
}

// ── 匯出 Excel：跟列印 PDF 同版面 ──
// 原本 SheetJS 版（output.js）留作備援：離線或 Excel 元件下載失敗時改用它，至少還能匯出。
const _legacyExportToExcel = window.exportToExcel;
window.exportToExcel = async function exportToExcel(){
  const st = await xlStart(typeof _legacyExportToExcel === 'function' ? _legacyExportToExcel : null); if (!st) return;
  const { wb, logoId, P } = st;
  const { mgmtPct, beforeTax, tax, total } = getCalc();
  const sections = Object.entries(getSections());
  const ex = getExtraItems();
  const { clean: pClean, design: pDesign, insurance: pIns } = ex;
  const pMgmtAmt = ex.mgmtBase * (mgmtPct / 100);

  // 第 1 頁：工程報價單
  const ws1 = xlNewSheet(wb, '報價單');
  let r = xlPageHeader(ws1, P, logoId, '');
  ws1.getRow(r).height = 6; r++;
  xlTitle(ws1, r, '工 程 報 價 單', 16); r++;
  ws1.mergeCells(r, 1, r, 7);
  xlSet(ws1.getCell(r, 1), '工程名稱：' + (P.name || '　　　　　　　　　　　　') + (P.client ? '　　　業主：' + P.client : ''), { sz: 9.5 });
  ws1.getRow(r).height = 17; r++;
  if (P.addr) { ws1.mergeCells(r, 1, r, 7); xlSet(ws1.getCell(r, 1), '工程地址：' + P.addr, { sz: 9.5 }); ws1.getRow(r).height = 17; r++; }
  for (let c = 1; c <= 7; c++) ws1.getCell(r - 1, c).border = { bottom: XL_THIN('CCCCCC') };
  ws1.getRow(r).height = 6; r++;
  xlColHeads(ws1, r); r++;
  let sIdx = 0;
  const num = () => NUM_ZH[sIdx] || String(sIdx + 1);
  const addRow = (name, unit, qty, price, amt, note) => {
    xlItemRow(ws1, r, [num(), name, unit, qty, price, amt, note || '']);
    r++; sIdx++;
  };
  sections.forEach(([cat, items]) => {
    const t = Math.round(items.reduce((s, i) => s + i.qty * i.price, 0));
    addRow(cat, '式', 1, t, t, catNotes[cat] || '');
  });
  if (pClean > 0) {
    const m = ex.cleanMode || 'unit';
    addRow('施工區域完工後清潔', m === 'fixed' ? '式' : '坪', m === 'fixed' ? 1 : (ex.cleanQty || 1),
      m === 'fixed' ? Math.round(pClean) : Math.round(ex.cleanPrice || pClean), Math.round(pClean));
  }
  if (mgmtPct > 0) addRow('監工管理費(' + mgmtPct + '%)', '式', 1, Math.round(pMgmtAmt), Math.round(pMgmtAmt));
  if (pDesign > 0) {
    const m = ex.designMode || 'fixed';
    addRow(m === 'pct' ? '設計規劃製圖費(' + ex.designPct + '%)' : '設計製圖費', m === 'unit' ? '坪' : '式', m === 'unit' ? ex.designQty : 1,
      m === 'unit' ? Math.round(ex.designPrice) : Math.round(pDesign), Math.round(pDesign));
  }
  for (const m of (ex.miscItems || [])) {
    const amt = Math.round((m.qty || 1) * (m.price || 0));
    if (amt > 0) addRow(m.name || '（未命名）', m.unit || '式', m.qty || 1, Math.round(m.price || 0), amt);
  }
  if (pIns > 0) addRow('工程保險費', '式', 1, Math.round(pIns), Math.round(pIns));
  xlSumRow(ws1, r++, '合　計', Math.round(beforeTax), { bold: true, sz: 10, top: true, height: 20 });
  xlSumRow(ws1, r++, '營業稅5%', Math.round(tax), { color: '444444', height: 18 });
  xlSumRow(ws1, r++, '總　金　額', Math.round(total), { bold: true, sz: 12, top: true, bottom: true, height: 24 });
  ws1.getRow(r).height = 8; r++;
  const remarks = [...remarksItems, ...(projDuration > 0 ? ['建議工期為' + projDuration + '天'] : [])].filter(x => String(x || '').trim());
  if (remarks.length) {
    ws1.mergeCells(r, 1, r, 7);
    xlSet(ws1.getCell(r, 1), '備　註', { sz: 8, font: { bold: true, color: { argb: 'FF444444' } } });
    for (let c = 1; c <= 7; c++) ws1.getCell(r, c).border = { top: XL_THIN('AAAAAA') };
    r++;
    remarks.forEach((t, i) => {
      ws1.mergeCells(r, 1, r, 7);
      xlSet(ws1.getCell(r, 1), (i + 1) + '. ' + t, { sz: 8, wrap: true, font: { color: { argb: 'FF444444' } } });
      ws1.getRow(r).height = Math.max(15, Math.ceil(String(t).length / 70) * 13);
      r++;
    });
  }

  // 第 2 頁起：報價明細表（每頁重複抬頭）
  const metaLine = (P.name ? '工程名稱：' + P.name : '') + (P.client ? '　業主：' + P.client : '') + (P.addr ? '　工程地址：' + P.addr : '');
  const ws2 = xlNewSheet(wb, '明細表');
  r = xlPageHeader(ws2, P, logoId, metaLine);
  xlTitle(ws2, r, '報 價 明 細 表', 13);
  ws2.pageSetup.printTitlesRow = '1:' + r; r++;
  sIdx = 0;
  sections.forEach(([cat, items]) => {
    ws2.getRow(r).height = 8; r++;
    ws2.mergeCells(r, 1, r, 7);
    xlSet(ws2.getCell(r, 1), num() + '、' + cat, { sz: 10.5, font: { bold: true } });
    for (let c = 1; c <= 7; c++) ws2.getCell(r, c).border = { bottom: XL_THIN('888888') };
    ws2.getRow(r).height = 20; r++;
    xlColHeads(ws2, r); r++;
    items.forEach((it, i) => {
      xlItemRow(ws2, r++, [i + 1, it.name, it.unit, it.qty, Math.round(it.price), Math.round(it.qty * it.price), it.note || '']);
    });
    const t = Math.round(items.reduce((s, i) => s + i.qty * i.price, 0));
    xlSumRow(ws2, r++, '小　計', t, { bold: true, fill: 'F5F5F5', borderColor: '777777', height: 18 });
    sIdx++;
  });

  await xlSave(wb, '宇德報價單_' + (P.name || '新工程') + '_' + P.date + '.xlsx');
};

// ── 詢價 Excel：總表＋每個大項一個分頁，單價空白，公式自動加總 ──
async function exportInquiryExcel(){
  const st = await xlStart(); if (!st) return;
  const { wb, logoId, P } = st;
  const sections = Object.entries(getSections());
  const metaLine = (P.name ? '工程名稱：' + P.name : '') + (P.client ? '　業主：' + P.client : '') + (P.addr ? '　工程地址：' + P.addr : '');
  const used = new Set(['總表']);

  // 總表先建立（第一個分頁），內容等各分頁的小計位置確定後再填
  const ws0 = xlNewSheet(wb, '總表');
  const sheetInfo = [];
  sections.forEach(([cat, items], s) => {
    const n = NUM_ZH[s] || String(s + 1);
    const name = xlSafeSheetName(n + '-' + cat, used);
    const ws = xlNewSheet(wb, name);
    let r = xlPageHeader(ws, P, logoId, metaLine);
    xlTitle(ws, r, n + '、' + cat, 13); r++;
    xlColHeads(ws, r);
    ws.pageSetup.printTitlesRow = '1:' + r; r++;
    const first = r;
    items.forEach((it, i) => {
      xlItemRow(ws, r, [i + 1, it.name, it.unit, Number(it.qty) || 0, null, { formula: 'D' + r + '*E' + r, result: 0 }, it.note || ''],
        { priceFill: 'FFF9C4', amtFmt: XL_NUM_BLANK0 });
      r++;
    });
    const last = r - 1;
    const subRow = r;
    xlSumRow(ws, r++, '小　計', { formula: 'SUM(F' + first + ':F' + last + ')', result: 0 }, { bold: true, fill: 'F5F5F5', borderColor: '777777', height: 18, numFmt: XL_NUM_BLANK0 });
    ws.getRow(r).height = 8; r++;
    ws.mergeCells(r, 1, r, 7);
    xlSet(ws.getCell(r, 1), '※ 請填寫黃色「單價」欄，複價與小計會自動計算；數量為預估，實際依現場為準。', { sz: 8, font: { color: { argb: 'FF666666' } } });
    sheetInfo.push({ n, cat, name, subRow });
  });

  let r = xlPageHeader(ws0, P, logoId, '');
  ws0.getRow(r).height = 6; r++;
  xlTitle(ws0, r, '工 程 詢 價 單', 16); r++;
  ws0.mergeCells(r, 1, r, 7);
  xlSet(ws0.getCell(r, 1), '工程名稱：' + (P.name || '　　　　　　　　　　　　') + (P.client ? '　　　業主：' + P.client : ''), { sz: 9.5 });
  ws0.getRow(r).height = 17; r++;
  if (P.addr) { ws0.mergeCells(r, 1, r, 7); xlSet(ws0.getCell(r, 1), '工程地址：' + P.addr, { sz: 9.5 }); ws0.getRow(r).height = 17; r++; }
  ws0.mergeCells(r, 1, r, 7);
  xlSet(ws0.getCell(r, 1), '報價廠商：＿＿＿＿＿＿＿＿＿＿　　聯絡人：＿＿＿＿＿＿　　電話：＿＿＿＿＿＿＿＿', { sz: 9.5 });
  ws0.getRow(r).height = 20; r++;
  for (let c = 1; c <= 7; c++) ws0.getCell(r - 1, c).border = { bottom: XL_THIN('CCCCCC') };
  ws0.getRow(r).height = 6; r++;
  xlColHeads(ws0, r); r++;
  const first = r;
  sheetInfo.forEach(si => {
    xlItemRow(ws0, r, [si.n, si.cat, '式', 1, { formula: xlSheetRef(si.name) + '!F' + si.subRow, result: 0 }, { formula: 'D' + r + '*E' + r, result: 0 }, '詳「' + si.name + '」分頁'],
      { priceFmt: XL_NUM_BLANK0, amtFmt: XL_NUM_BLANK0 });
    r++;
  });
  const last = r - 1;
  const sumRow = r;
  xlSumRow(ws0, r++, '合　計', { formula: 'SUM(F' + first + ':F' + last + ')', result: 0 }, { bold: true, sz: 10, top: true, height: 20, numFmt: XL_NUM_BLANK0 });
  xlSumRow(ws0, r++, '營業稅5%', { formula: 'ROUND(F' + sumRow + '*5%,0)', result: 0 }, { color: '444444', height: 18, numFmt: XL_NUM_BLANK0 });
  xlSumRow(ws0, r++, '總　金　額', { formula: 'F' + sumRow + '+F' + (sumRow + 1), result: 0 }, { bold: true, sz: 12, top: true, bottom: true, height: 24, numFmt: XL_NUM_BLANK0 });
  ws0.getRow(r).height = 8; r++;
  ws0.mergeCells(r, 1, r, 7);
  xlSet(ws0.getCell(r, 1), '※ 各工項單價請到對應分頁填寫，本頁金額會自動帶入加總。', { sz: 8, font: { color: { argb: 'FF666666' } } });

  await xlSave(wb, '宇德詢價單_' + (P.name || '新工程') + '_' + P.date + '.xlsx');
}
