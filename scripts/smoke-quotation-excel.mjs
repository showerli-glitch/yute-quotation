// Quotation Excel (claude/quotation-excel-inquiry): 「匯出 Excel」與 PDF 同版面、「詢價 Excel」每個大項一頁、單價空白、
// 公式自動加總。Mock Google/Firebase only; ExcelJS is served from a local copy (same bytes as the cdnjs file).
// Saves the two downloaded workbooks into <outDir> so scripts/check-quotation-excel.py can inspect them.
//
// Setup (outside the repo):  cd /tmp/ops-smoke && npm i playwright-core exceljs@4.4.0
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs EXCELJS=/tmp/ops-smoke/node_modules/exceljs/dist/exceljs.min.js \
//         node scripts/smoke-quotation-excel.mjs <label> <rootDir> <port> <out.json> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson, outDir] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext } = H;
const ORIGIN = `http://127.0.0.1:${portArg}`;
const EXCELJS = fs.readFileSync(process.env.EXCELJS || '/tmp/ops-smoke/node_modules/exceljs/dist/exceljs.min.js', 'utf8');

H.setScenario('Q-excel');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-08T10:00:00+08:00') });
await ctx.route('https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js', route =>
  route.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: EXCELJS }));
await ctx.addInitScript(() => {
  try { if (!localStorage.getItem('yutesign_session')) localStorage.setItem('yutesign_session', JSON.stringify({ email: 'shower.li@yutesign.com', loginTime: Date.now() })); } catch (e) {}
  try { delete window.showSaveFilePicker; window.showSaveFilePicker = undefined; } catch (e) {}
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.accept(); });
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
await page.waitForFunction(() => typeof renderQuote === 'function' && document.getElementById('mainApp')?.style.display !== 'none', null, { timeout: 15000 });
await page.waitForTimeout(400);

const expected = await page.evaluate(() => {
  quoteItems.length = 0;
  const cats = [...new Set(dbItems.map(d => d['類別']))].slice(0, 4);
  cats.forEach(c => dbItems.filter(d => d['類別'] === c).slice(0, 3).forEach(it => addItem(it)));
  quoteItems[0].qty = 2.5; quoteItems[0].price = 1234.6; quoteItems[0].note = '測試備註';
  quoteItems[1].note = '這是一段很長的備註文字，用來確認匯出後列高會跟著變高，不會被裁切掉看不到內容';
  catNotes[quoteItems[1].cat] = '大項備註也很長，需要換行顯示才看得完整的內容文字說明';
  document.getElementById('projName').value = '測試工程';
  document.getElementById('projClient').value = '王先生';
  document.getElementById('projAddr').value = '台北市測試路1號';
  document.getElementById('mgmtFee').value = '5';
  renderQuote();
  const secs = Object.entries(getSections());
  const c = getCalc();
  return {
    sections: secs.map(([cat, items]) => ({ cat, items: items.map(i => ({ name: i.name, unit: i.unit, qty: i.qty, price: Math.round(i.price), amt: Math.round(i.qty * i.price), note: i.note || '' })), total: Math.round(items.reduce((s, i) => s + i.qty * i.price, 0)) })),
    beforeTax: Math.round(c.beforeTax), tax: Math.round(c.tax), total: Math.round(c.total), mgmtPct: c.mgmtPct,
    remarks: [...remarksItems],
  };
});
check('測試資料至少 3 個大項', expected.sections.length >= 3, expected.sections.map(s => s.cat));

fs.mkdirSync(outDir, { recursive: true });
async function grab(selector, file){
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.locator(selector).first().click()]);
  const p = path.join(outDir, file);
  await dl.saveAs(p);
  return { suggested: dl.suggestedFilename(), size: fs.statSync(p).size };
}
const a = await grab('button[onclick="exportToExcel()"]', 'quote.xlsx');
check('匯出 Excel 下載成功、檔名正確', a.suggested === '宇德報價單_測試工程_' + (await page.evaluate(() => document.getElementById('projDate').value)) + '.xlsx' && a.size > 5000, a);
const b = await grab('button[onclick="exportInquiryExcel()"]', 'inquiry.xlsx');
check('詢價 Excel 下載成功', b.suggested.startsWith('宇德詢價單_測試工程_') && b.size > 5000, b);
await page.evaluate(() => { ['projName', 'projClient', 'projAddr'].forEach(id => { document.getElementById(id).value = ''; }); });
const c = await grab('button[onclick="exportInquiryExcel()"]', 'inquiry-blank.xlsx');
check('工程資料全空白也能匯出詢價 Excel', c.size > 5000, c);
fs.writeFileSync(path.join(outDir, 'expected.json'), JSON.stringify(expected, null, 1));

const btnCount = await page.evaluate(() => document.querySelectorAll('button[onclick="exportInquiryExcel()"]').length);
check('上下兩排都有「詢價 Excel」按鈕', btnCount === 2, btnCount);
const loadedOnce = await page.evaluate(() => document.querySelectorAll('script[src*="exceljs"]').length);
check('ExcelJS 只在按下按鈕後載入一次', loadedOnce === 1, loadedOnce);

check('沒有頁面錯誤或警告視窗', errors.length === 0, errors);
await ctx.close();

// 離線（Excel 元件下載失敗）時，「匯出 Excel」改用原本的 SheetJS 版，仍然下載得到檔案
const ctx2 = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-08T10:00:00+08:00') });
await ctx2.route('https://cdnjs.cloudflare.com/ajax/libs/exceljs/**', route => route.abort('internetdisconnected'));
await ctx2.route('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', route =>
  route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(process.env.SHEETJS || '/tmp/ops-smoke/node_modules/xlsx/dist/xlsx.full.min.js', 'utf8') }));
await ctx2.addInitScript(() => {
  try { if (!localStorage.getItem('yutesign_session')) localStorage.setItem('yutesign_session', JSON.stringify({ email: 'shower.li@yutesign.com', loginTime: Date.now() })); } catch (e) {}
  try { window.showSaveFilePicker = undefined; } catch (e) {}
});
const p2 = await ctx2.newPage();
const dialogs2 = [];
p2.on('dialog', d => { dialogs2.push(d.message()); d.accept(); });
await p2.goto(`${ORIGIN}/`, { waitUntil: 'load' });
await p2.waitForFunction(() => typeof renderQuote === 'function' && document.getElementById('mainApp')?.style.display !== 'none', null, { timeout: 15000 });
await p2.evaluate(() => { quoteItems.length = 0; dbItems.slice(0, 3).forEach(it => addItem(it)); renderQuote(); });
const [dl2] = await Promise.all([p2.waitForEvent('download', { timeout: 20000 }).catch(() => null), p2.locator('button[onclick="exportToExcel()"]').first().click()]);
check('離線時「匯出 Excel」改用舊版仍可下載', !!dl2 && dl2.suggestedFilename().endsWith('.xlsx') && dialogs2.length === 0, { dl: dl2 && dl2.suggestedFilename(), dialogs2 });
await ctx2.close();
const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
