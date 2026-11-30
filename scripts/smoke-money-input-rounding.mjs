// 收付款金額四捨五入到元 (claude/money-input-rounding)：應付手動新增／編輯／核准、廠商請款、應收新增／入帳的金額欄位
// 改用 opsMoneyInput——保留小數點再四捨五入（舊寫法只留數字，63409.5 會存成 634095）。
// 編輯舊帳時金額沒改，就保留原本的小數（不動到舊帳）。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-money-input-rounding.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady, waitSynced } = H;
const Q = 'YT-QA-2026-098';

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T15:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());

const oldId = await page.evaluate(Q => {
  CASES.push({ code: Q, name: 'QA小數', client: 'QAR', clientName: 'QA客戶', status: '進行中', amount: 1000000, person: '李鎮宇', profitSplit: '三人' });
  const id = pyNextId++;
  PAYABLES.push({ id, case: Q, caseName: 'QA小數', vendor: '北富耀', summary: '舊燈具', amount: 4257.75, status: 'paid', doneDate: '2026-03-10', wantDate: '2026-03-10', paymentType: 'vendor' });
  saveData();
  return id;
}, Q);

check('opsMoneyInput：千分位、小數、空白', await page.evaluate(() => opsMoneyInput('63,409.5') === 63410 && opsMoneyInput('4,257.4') === 4257 && opsMoneyInput('$1,000') === 1000 && Number.isNaN(opsMoneyInput('')) && opsMoneyInput('63409.5', 63409.5) === 63409.5 && opsMoneyInput('63409.6', 63409.5) === 63410));

// 應付手動新增
const add = await page.evaluate(Q => {
  openAddPayableModal();
  document.getElementById('ap-add-case').value = Q;
  document.getElementById('ap-add-vendor').value = 'QA廠商';
  document.getElementById('ap-add-amount').value = '63,409.5';
  document.getElementById('ap-add-summary').value = 'QA人造石';
  document.getElementById('ap-add-date').value = '2026-12-05';
  submitAddPayable();
  return PAYABLES.filter(p => p.summary === 'QA人造石').map(p => p.amount);
}, Q);
check('應付手動新增：63,409.5 → 存 63,410（以前會變成 634,095）', JSON.stringify(add) === '[63410]', add);

// 編輯舊帳但沒改金額 → 保留小數
const kept = await page.evaluate(id => {
  openEditPayableModal(id);
  const shown = document.getElementById('ap-add-amount').value;
  document.getElementById('ap-add-note').value = '補備註';
  submitAddPayable();
  return { shown, amount: PAYABLES.find(p => p.id === id).amount, note: PAYABLES.find(p => p.id === id).note };
}, oldId);
check('編輯舊帳（4,257.75）只改備註：金額保留 4,257.75 不被改掉', kept.amount === 4257.75 && kept.note === '補備註', kept);
const changed = await page.evaluate(id => {
  openEditPayableModal(id);
  document.getElementById('ap-add-amount').value = '4,300.5';
  submitAddPayable();
  return PAYABLES.find(p => p.id === id).amount;
}, oldId);
check('編輯時改成 4,300.5 → 存 4,301', changed === 4301, changed);

// 廠商請款
const pr = await page.evaluate(Q => {
  openPayreqModal();
  document.getElementById('pr-case').value = Q;
  document.getElementById('pr-vendor').value = 'QA請款廠商';
  document.getElementById('pr-amount').value = '9,586.5';
  document.getElementById('pr-summary').value = 'QA燈具請款';
  document.getElementById('pr-date').value = '2026-12-06';
  payreqSubmitting = false;
  submitPayReq();
  payreqSubmitting = false;
  return PAYABLES.filter(p => p.summary === 'QA燈具請款').map(p => ({ id: p.id, amount: p.amount }));
}, Q);
check('廠商請款：9,586.5 → 存 9,587', pr.length === 1 && pr[0].amount === 9587, pr);

// 核准時改金額
const ap = await page.evaluate(id => {
  openApprove(id);
  document.getElementById('ap-amount').value = '79,369.5';
  document.getElementById('ap-transfer-date').value = '2026-12-10';
  const bank = document.getElementById('ap-bank'); bank.value = [...bank.options].find(o => o.value)?.value || '';
  confirmApprove();
  const p = PAYABLES.find(x => x.id === id);
  return { amount: p.amount, status: p.status };
}, pr[0].id);
check('核准時改成 79,369.5 → 存 79,370', ap.amount === 79370 && ap.status === 'approved', ap);

// 應收新增＋入帳
const rv = await page.evaluate(Q => {
  openAddReceivableModal();
  document.getElementById('rv-add-case').value = Q;
  document.getElementById('rv-add-client').value = 'QAR';
  document.getElementById('rv-add-buyer').value = 'QA客戶';
  document.getElementById('rv-add-item').value = 'QA二期';
  document.getElementById('rv-add-receivable-amt').value = '105,000.4';
  submitAddReceivable();
  const r = RECEIVABLES.find(x => x.item === 'QA二期');
  openInvoice(r.id);
  document.getElementById('rv-collect-date').value = '2026-12-01';
  document.getElementById('rv-collect-amount').value = '104,999.5';
  const bank = document.getElementById('rv-collect-bank'); bank.value = [...bank.options].find(o => o.value)?.value || '';
  confirmCollected();
  const after = RECEIVABLES.find(x => x.item === 'QA二期');
  return { receivableAmt: after.receivableAmt, collectAmt: after.collectAmt, status: after.status };
}, Q);
check('應收：應收 105,000.4 → 105,000；入帳 104,999.5 → 105,000', rv.receivableAmt === 105000 && rv.collectAmt === 105000, rv);

await waitSynced(page);
await page.reload({ waitUntil: 'load' }); await waitReady(page);
const after = await page.evaluate(Q => PAYABLES.filter(p => p.case === Q).map(p => p.amount).sort((a, b) => a - b), Q);
check('重新載入後金額不變（雲端同步）', JSON.stringify(after) === JSON.stringify([4301, 63410, 79370]), after);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
