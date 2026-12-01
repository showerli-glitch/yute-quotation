// 應付「已預約」(claude/payable-auto-debit)：期票、ACH 自動扣款先跟銀行預約好，按一次就整組標已付款（完成匯款日＝票期），
// 到期不用每期再按。資金試算：已付款但完成匯款日在銀行餘額登錄日之後的，錢還在帳上，另列「已預約、還沒從銀行扣款」照樣扣；
// 登錄日過了完成日就自動不扣。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-payable-reserved.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady, waitSynced } = H;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-01T10:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());

const LOAN = 'YT-LOAN-QA-009';
await page.evaluate(code => {
  CASES.push({ code, name: 'QA李鎮宇 股東往來', client: '', status: '進行中', amount: 0, person: '李鎮宇', profitSplit: '不分潤', excludeFromProfitReports: true, caseType: '私人借支', accountingTreatment: 'receivable_from_related_party' });
  if (!CASH_ITEMS.length) cashCreateDefaults();
  CASH_ITEMS = CASH_ITEMS.filter(i => i.kind === 'account');
  const zx = CASH_ITEMS.find(i => i.name === '瑞興銀行 支存');
  if (zx) zx.id = 'qa-bank-zx'; else CASH_ITEMS.push({ id: 'qa-bank-zx', kind: 'account', name: '瑞興銀行 支存', amount: 3000000, asOfDate: '2026-11-30' });
  CASH_ITEMS.forEach(i => { if (i.kind === 'account') i.asOfDate = '2026-11-30'; });
  refreshAllCaseDropdowns();
  navTo('payable', document.getElementById('nav-payable'));
}, LOAN);

const fill = f => page.evaluate(f => {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  set('ap-add-payment-type', f.type); apTogglePaymentType();
  const el = document.getElementById('ap-add-case'); if (![...el.options].some(o => o.value === f.case)) { const o = document.createElement('option'); o.value = f.case; o.textContent = f.case; el.appendChild(o); } el.value = f.case;
  set('ap-add-vendor', f.vendor); set('ap-add-amount', f.amount); set('ap-add-summary', f.summary); set('ap-add-ticket', f.ticket);
  set('ap-add-date', '2026-12-01'); set('ap-add-bank', f.bank || '');
  document.getElementById('ap-installment-on').checked = true;
  set('ap-installment-count', String(f.count));
  document.getElementById('ap-installment-reserved').checked = !!f.reserved;
  apUpdateInstallmentPreview();
  return document.getElementById('ap-installment-preview').textContent;
}, f);
const rowsOf = vendor => page.evaluate(v => PAYABLES.filter(p => p.vendor === v).sort((a, b) => String(a.ticket).localeCompare(String(b.ticket))).map(p => ({ id: p.id, ticket: p.ticket, status: p.status, done: p.doneDate, amount: p.amount })), vendor);
// 模擬資料本來就有已付款、完成日在 12 月的帳（10／20／30 號批次），只看 QA 賓士的部分；整行金額＝全部加總
const reservedLine = () => page.evaluate(() => {
  const r = cashCompute(); const l = r.lines.find(x => x.label.startsWith('已預約、還沒從銀行扣款'));
  const all = cashReservedPayables(CASH_ITEMS).filter(x => !(x.p.profitPerson === 'shower'));
  const qa = all.filter(x => x.p.vendor === 'QA賓士資融');
  const end = cashWindowEnd();
  return l ? { label: l.label, total: l.amount, sumAll: all.reduce((s, x) => s + x.p.amount, 0), amount: qa.reduce((s, x) => s + x.p.amount, 0), n: qa.length,
    due90: qa.filter(x => x.p.doneDate <= end).reduce((s, x) => s + x.p.amount, 0), lineDue90: l.due90, detail: l.detail } : null;
});

// 1. 賓士 ACH：26 期、勾「已預約」
await page.evaluate(() => openAddPayableModal());
const resetOff = await page.evaluate(() => document.getElementById('ap-installment-reserved').checked === false);
const preview = await fill({ type: 'private_loan', case: LOAN, vendor: 'QA賓士資融', amount: '1,796,600', summary: '賓士租金', ticket: '2026-12-07', count: 26, reserved: true });
check('期票分期多一個「已預約轉帳／自動扣款」選項（預設不勾）；勾了預覽寫全部標已預約、到期不用再按', resetOff && preview.includes('26 張，每張 $69,100') && preview.includes('全部標「已預約」') && preview.includes('到期不用再按已付款'), preview);
await page.evaluate(() => submitAddPayable());
const benz = await rowsOf('QA賓士資融');
check('建立 26 筆，全部已付款、完成匯款日＝票期（2026-12-07 ～ 2029-01-07）', benz.length === 26 && benz.every(r => r.status === 'paid' && r.done === r.ticket && r.amount === 69100) && benz[0].ticket === '2026-12-07' && benz[25].ticket === '2029-01-07', benz.slice(0, 2));
const badge = await page.evaluate(id => { renderPayable(); const tr = [...document.querySelectorAll('#py-tbody tr')].find(t => t.innerText.includes('QA賓士資融') && t.innerText.includes('期票 1/26')); return tr ? tr.innerText : ''; }, benz[0].id);
check('應付列表：還沒到完成日的顯示「已預約 12-07」，不是「已付款」', badge.includes('已預約 12-07') && !badge.includes('已付款'), badge.slice(0, 200));

const l1 = await reservedLine();
check('資金試算：銀行登錄日 11/30，26 期都還在帳上 → 「已預約、還沒從銀行扣款」$1,796,600；今日可動用只扣 90 天內 3 期 $207,300', !!l1 && l1.amount === 1796600 && l1.n === 26 && l1.due90 === 207300 && l1.total === l1.sumAll && l1.detail.startsWith('2026-12-07 QA賓士資融 $69,100'), l1);

// 2. 銀行餘額登錄日到 12/08 → 12/07 那期已經反映在餘額裡，自動不扣
await page.evaluate(() => { CASH_ITEMS.forEach(i => { if (i.kind === 'account') i.asOfDate = '2026-12-08'; }); });
const l2 = await reservedLine();
check('銀行餘額登錄日改到 12/08：12/07 那期自動不扣（剩 25 期 $1,727,500），不用回去按已付款', !!l2 && l2.amount === 1727500 && l2.n === 25 && !l2.detail.startsWith('2026-12-07'), l2);
// 付款帳戶對得到的銀行帳戶用自己的登錄日
await page.evaluate(() => { CASH_ITEMS.forEach(i => { if (i.kind === 'account') i.asOfDate = '2026-11-30'; }); CASH_ITEMS.find(i => i.id === 'qa-bank-zx').asOfDate = '2026-12-08'; PAYABLES.filter(p => p.vendor === 'QA賓士資融').forEach(p => { p.bank = '瑞興銀行 支存 0001'; }); });
const l3 = await reservedLine();
check('付款帳戶「瑞興銀行 支存」只看那個帳戶的登錄日（12/08）：25 期', !!l3 && l3.amount === 1727500 && l3.n === 25, l3);
await page.evaluate(() => { CASH_ITEMS.forEach(i => { if (i.kind === 'account') i.asOfDate = '2026-11-30'; }); });

// 3. 已經開好的期票（待付款）：按其中一張「標記已付款」→ 問要不要整組預約；完成日＝票期，不是 10 號批次
await page.evaluate(() => openAddPayableModal());
await fill({ type: 'private_loan', case: LOAN, vendor: 'QA財盟', amount: '956,400', summary: '李公司車租金', ticket: '2026-12-05', count: 12, reserved: false });
await page.evaluate(() => submitAddPayable());
const fm0 = await rowsOf('QA財盟');
check('沒勾已預約：12 張待付款（照舊）', fm0.length === 12 && fm0.every(r => r.status === 'approved'), fm0.slice(0, 2));
const toast = await page.evaluate(id => { markPaid(id); return (window.__toasts || []).slice(-1)[0]; }, fm0[0].id);
const fm1 = await rowsOf('QA財盟');
check('按第一張「標記已付款」並同意整組預約：12 張都已付款，完成匯款日＝各自票期（第一張 12/05，不是 12/10 批次）', fm1.every(r => r.status === 'paid' && r.done === r.ticket) && fm1[0].done === '2026-12-05', { fm: fm1.slice(0, 3), toast });
const audit = await page.evaluate(() => AUDIT_LOGS.filter(a => a.action === 'markPaid' && String(a.targetLabel || '').includes('QA財盟')).length);
check('每張都有修改紀錄', audit === 12, audit);

// 4. 一般應付（沒有票期）：標已付款 → 完成日照 10／20／30 號批次（12/10），登錄日前還沒扣 → 照樣扣
const plain = await page.evaluate(() => {
  const row = { id: pyNextId++, case: '', vendor: 'QA一般廠商', summary: 'QA材料', amount: 12345, status: 'approved', paymentType: 'vendor', bank: '' };
  PAYABLES.push(row);
  markPaid(row.id);
  const r = cashCompute();
  const l = r.lines.find(x => x.label.startsWith('已預約、還沒從銀行扣款'));
  const ap = r.lines.find(x => x.label.startsWith('已核准未付'));
  return { done: row.doneDate, inLine: l.detail.includes('QA一般廠商'), approvedHas: ap.amount };
});
check('一般應付按已付款：完成日 12/10（匯款批次），銀行登錄日 11/30 前還沒出去 → 列在「已預約、還沒從銀行扣款」', plain.done === '2026-12-10' && plain.inLine, plain);

// 5. 不算的：轉入股東往來（錢沒付出去）、李鎮宇自己的分潤款、完成日在登錄日以前的
const ex = await page.evaluate(() => {
  const before = cashCompute().lines.find(x => x.label.startsWith('已預約、還沒從銀行扣款')).amount;
  const rows = [
    { id: pyNextId++, vendor: 'QA轉入', summary: 'QA', amount: 50000, status: 'paid', doneDate: '2026-12-20', paymentType: 'profit_settlement', profitPerson: 'peng', transferToLoanCase: 'YT-LOAN-QA-009' },
    { id: pyNextId++, vendor: '李鎮宇', summary: 'QA', amount: 60000, status: 'paid', doneDate: '2026-12-20', paymentType: 'profit_settlement', profitPerson: 'shower' },
    { id: pyNextId++, vendor: 'QA早付', summary: 'QA', amount: 70000, status: 'paid', doneDate: '2026-11-28', paymentType: 'vendor' },
  ];
  PAYABLES.push(...rows);
  const after = cashCompute().lines.find(x => x.label.startsWith('已預約、還沒從銀行扣款')).amount;
  rows.forEach(r => PAYABLES.splice(PAYABLES.indexOf(r), 1));
  return { before, after };
});
check('轉入股東往來、李鎮宇自己的分潤款、完成日在銀行登錄日以前的都不算', ex.before === ex.after, ex);

// 6. 存檔、重新載入後還在
await waitSynced(page);
await page.reload({ waitUntil: 'load' }); await waitReady(page);
const reload = await page.evaluate(() => PAYABLES.filter(p => p.vendor === 'QA賓士資融' && p.status === 'paid' && p.doneDate === p.ticket).length + PAYABLES.filter(p => p.vendor === 'QA財盟' && p.status === 'paid' && p.doneDate === p.ticket).length);
check('重新載入後 26＋12 筆已預約都還在（雲端同步）', reload === 38, reload);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
