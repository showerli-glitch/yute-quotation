// 申請開發票：品項明細（claude/invoice-request-items）。照 ezPay 開立畫面，每列品名、數量、單價，可勾「單價含稅」，
// 自動算每列金額、銷售額、稅額、總計；可新增／刪除列；另有「發票檔名」欄位。Mock cloud only; never touches production.
//
// Setup (outside the repo):  mkdir /tmp/ops-smoke && cd /tmp/ops-smoke && npm i playwright-core
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-invoice-items.mjs <label> <rootDir> <port> <out.json> [screenshotDir]
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson, shotDir] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, clearToasts } = H;

H.setScenario('A-manage(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-11T14:30:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());
await page.setViewportSize({ width: 1440, height: 900 });
const toast = () => page.evaluate(() => (window.__toasts || [])[window.__toasts.length - 1] || '');
const rows = () => page.locator('#ir-items .ir-item-row');
const totals = () => page.evaluate(() => [...document.querySelectorAll('#ir-totals .ir-total-value')].map(x => x.textContent));
const amts = () => page.evaluate(() => [...document.querySelectorAll('#ir-items .ir-it-amt')].map(x => x.textContent));
const fillRow = async (i, name, qty, price) => {
  const r = rows().nth(i);
  await r.locator('.ir-it-name').fill(name);
  await r.locator('.ir-it-qty').fill(qty);
  await r.locator('.ir-it-price').fill(price);
};

await page.evaluate(() => { navTo('receivable', document.getElementById('nav-receivable')); irOpenRequestModal(); });
await page.waitForTimeout(300);
check('開啟：一列空白品項、數量預設 1、預設勾「單價含稅」、合計都是 $0',
  (await rows().count()) === 1 && (await rows().nth(0).locator('.ir-it-qty').inputValue()) === '1'
  && await page.isChecked('#ir-taxinc') && JSON.stringify(await totals()) === JSON.stringify(['$0', '$0', '$0']));
check('有「發票檔名」欄位、沒有舊的單一品項／金額欄', await page.evaluate(() => !!document.getElementById('ir-filename') && !document.getElementById('ir-item') && !document.getElementById('ir-amount')));

const caseCode = await page.evaluate(() => { const o = [...document.querySelectorAll('#ir-case option')].find(x => x.value && (CASES.find(c => c.code === x.value) || {}).client); return o ? o.value : ''; });
await page.selectOption('#ir-case', caseCode);
await fillRow(0, '工程款第二期', '2', '52,500');
check('含稅：一列 2 × 52,500 → 金額 $105,000；銷售額 $100,000、稅額 $5,000、總計 $105,000',
  (await amts())[0] === '$105,000' && JSON.stringify(await totals()) === JSON.stringify(['$100,000', '$5,000', '$105,000']), { amts: await amts(), totals: await totals() });

await page.click('.ir-add-row');
check('按「新增一列」多一列，游標跳到新列的品名', (await rows().count()) === 2 && await page.evaluate(() => document.activeElement === document.querySelectorAll('#ir-items .ir-it-name')[1]));
await fillRow(1, '追加工程', '3', '１，０００');
check('第二列（全形數字也可以）3 × 1,000 → $3,000；含稅總計 $108,000、銷售額 $102,857、稅額 $5,143',
  (await amts())[1] === '$3,000' && JSON.stringify(await totals()) === JSON.stringify(['$102,857', '$5,143', '$108,000']), { amts: await amts(), totals: await totals() });

await page.click('#ir-taxinc');
check('取消「單價含稅」（未稅）：銷售額 $108,000、稅額 $5,400、總計 $113,400', JSON.stringify(await totals()) === JSON.stringify(['$108,000', '$5,400', '$113,400']), await totals());

await page.click('.ir-add-row');
await rows().nth(2).locator('.ir-it-name').fill('沒填單價');
await page.fill('#ir-buyer', 'QA 測試股份有限公司');
await page.fill('#ir-taxid', '');
await clearToasts(page);
await page.evaluate(() => irSubmitRequest());
check('有品名沒單價的列被擋下', (await toast()).includes('單價要填大於 0'), await toast());
await rows().nth(2).locator('.ir-it-del').click();
check('按 ✕ 刪掉那一列，合計不變', (await rows().count()) === 2 && JSON.stringify(await totals()) === JSON.stringify(['$108,000', '$5,400', '$113,400']));
await page.click('.ir-add-row');
await clearToasts(page);
await page.fill('#ir-filename', 'QA測試_工程款第二期');
const before = await page.evaluate(() => INVOICE_REQUESTS.length);
await page.evaluate(() => irSubmitRequest());
const req = await page.evaluate(() => INVOICE_REQUESTS[INVOICE_REQUESTS.length - 1]);
check('完全空白的列忽略，送出成功', (await page.evaluate(() => INVOICE_REQUESTS.length)) === before + 1, await toast());
check('存下品項明細、未稅、銷售額／稅額／含稅總計、品名合併、發票檔名',
  req.items.length === 2 && req.items[0].name === '工程款第二期' && req.items[0].qty === 2 && req.items[0].price === 52500 && req.items[0].amount === 105000
  && req.items[1].qty === 3 && req.items[1].price === 1000 && req.taxIncluded === false
  && req.untaxedAmount === 108000 && req.taxAmount === 5400 && req.amount === 113400
  && req.itemText === '工程款第二期、追加工程' && req.fileName === 'QA測試_工程款第二期' && !('itemProblem' in req) && req.status === 'requested', req);

const text = await page.evaluate(id => irRequestText(INVOICE_REQUESTS.find(r => r.id === id)), req.id);
check('複製文字：每列品名數量單價、未稅、銷售額、稅額、總計、發票檔名',
  text.includes('品項1：工程款第二期（數量 2，單價 $52,500 未稅，金額 $105,000）') && text.includes('品項2：追加工程（數量 3，單價 $1,000 未稅，金額 $3,000）')
  && text.includes('單價：未稅') && text.includes('銷售額：$108,000') && text.includes('稅額：$5,400') && text.includes('總計（含稅）：$113,400') && text.includes('發票檔名：QA測試_工程款第二期'), text);

await page.evaluate(() => { try { localStorage.removeItem('yutesign_ops_ir_panel'); } catch (e) {} renderReceivable(); });
const card = await page.evaluate(id => {
  const cards = [...document.querySelectorAll('#rv-invoice-queue-list .ir-card')];
  const c = cards.find(x => x.textContent.includes('QA 測試股份有限公司'));
  if (!c) return null;
  const rowsOut = [...c.querySelectorAll('.ir-row')].map(r => ({ label: r.querySelector('.ir-label').textContent, buttons: [...r.querySelectorAll('.ir-copy')].map(b => b.textContent) }));
  return rowsOut;
}, req.id);
check('開票待辦卡片：每個品項有「品名／數量／單價」複製鈕，另有單價含稅與否、銷售額、稅額、總計、發票檔名',
  !!card && JSON.stringify(card.find(r => r.label === '品項1')?.buttons) === JSON.stringify(['品名', '數量', '單價'])
  && card.some(r => r.label === '品項2') && card.some(r => r.label === '單價' && !r.buttons.length)
  && ['銷售額', '稅額', '總計（含稅）', '發票檔名'].every(l => card.some(r => r.label === l)), card);
const copied = await page.evaluate(async () => {
  let got = null; const orig = navigator.clipboard && navigator.clipboard.writeText;
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: t => { got = t; return Promise.resolve(); } } }); } catch (e) { return 'noclip'; }
  const c = [...document.querySelectorAll('#rv-invoice-queue-list .ir-card')].find(x => x.textContent.includes('QA 測試股份有限公司'));
  const row = [...c.querySelectorAll('.ir-row')].find(r => r.querySelector('.ir-label').textContent === '品項2');
  [...row.querySelectorAll('.ir-copy')].find(b => b.textContent === '單價').click();
  return got;
});
check('按「單價」複製的是純數字（ezPay 可直接貼）', copied === '1000', copied);
const precise = await page.evaluate(() => {
  const r = { items: [{ name: '小數', qty: 100000, price: 1.23456, amount: 123456 }], taxIncluded: true, untaxedAmount: 117577, taxAmount: 5879, amount: 123456, buyerName: 'x', itemText: '小數' };
  const row = irFieldList(r).find(x => x[0] === '品項');
  return { text: row[1], copies: row[2] };
});
check('小數單價：複製鈕給完整數字（1.23456），顯示也不截位（Codex 審查）', precise.copies.find(c => c[0] === '單價')[1] === '1.23456' && precise.copies.find(c => c[0] === '數量')[1] === '100000' && precise.text.includes('1.23456'), precise);

if (shotDir) {
  await page.evaluate(() => { irOpenRequestModal(); });
  await page.selectOption('#ir-case', caseCode);
  await fillRow(0, '工程款第二期', '1', '100000');
  await page.click('.ir-add-row');
  await fillRow(1, '追加：浴室防水', '2', '6500');
  await page.fill('#ir-filename', '上洋高雄_工程款第二期');
  await page.locator('#modal-invoice-request .modal').screenshot({ path: `${shotDir}/invoice-request-desktop.png` });
  await page.evaluate(() => closeModal('modal-invoice-request'));
}

// 登錄發票號碼：新增的應收列用含稅總計、品名合併
await page.evaluate(id => irOpenIssueModal(id), req.id);
check('登錄視窗摘要顯示發票檔名', (await page.textContent('#ir-issue-summary')).includes('檔名：QA測試_工程款第二期'));
await page.fill('#ir-issue-no', 'QA12345678');
await page.evaluate(() => irSubmitIssue());
const recv = await page.evaluate(id => { const r = INVOICE_REQUESTS.find(x => x.id === id); return { r, rv: RECEIVABLES.find(x => x.id === r.receivableId) }; }, req.id);
check('登錄後應收列：發票金額＝含稅總計 113,400、項目＝品名合併', recv.r.status === 'issued' && recv.rv && recv.rv.invoiceAmt === 113400 && recv.rv.receivableAmt === 113400 && recv.rv.item === '工程款第二期、追加工程', recv.rv);

// 舊的申請（沒有品項明細）照舊顯示
await page.evaluate(() => { INVOICE_REQUESTS.push({ id: irNextId++, status: 'requested', case: '', caseName: '舊案', buyerName: '舊格式公司', taxId: '', itemText: '舊品項', amount: 52500, requestedBy: 'shower', requestedByName: '李鎮宇', requestedAt: '2026-12-11T05:00:00Z' }); renderReceivable(); });
const legacy = await page.evaluate(() => { const r = INVOICE_REQUESTS[INVOICE_REQUESTS.length - 1]; return irRequestText(r); });
check('舊格式申請：文字照舊（品項、含稅金額）', legacy.includes('品項：舊品項') && legacy.includes('含稅金額：$52,500') && !legacy.includes('銷售額'), legacy);

// 手機：品項列換行排，不會超出畫面
await page.setViewportSize({ width: 390, height: 844 });
await page.evaluate(() => { irOpenRequestModal(); });
await page.waitForTimeout(300);
await page.click('.ir-add-row');
const phone = await page.evaluate(() => {
  const modal = document.querySelector('#modal-invoice-request .modal');
  const row = document.querySelector('#ir-items .ir-item-row');
  const name = row.querySelector('.ir-it-name').getBoundingClientRect();
  const qty = row.querySelector('.ir-it-qty').getBoundingClientRect();
  const del = row.querySelector('.ir-it-del').getBoundingClientRect();
  return { overflow: modal.scrollWidth - modal.clientWidth, nameBelowQty: qty.top > name.bottom - 1, nameWide: name.width > 220, delH: Math.round(del.height) };
});
check('手機：品名獨佔一行、數量單價在下一行、刪除鈕 ≥ 40px、沒有左右捲動', phone.overflow <= 0 && phone.nameBelowQty && phone.nameWide && phone.delH >= 40, phone);
if (shotDir) {
  await fillRow(0, '工程款第二期', '1', '100000');
  await fillRow(1, '追加：浴室防水', '2', '6500');
  await page.locator('#modal-invoice-request .modal').screenshot({ path: `${shotDir}/invoice-request-phone.png` });
}
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
