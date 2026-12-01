// Codex 審查「已預約」上線版（main cf06fe3）提出的 5 點 (claude/codex-reserved-fixes)：
// 1. 同名、同廠商的兩批期票，按其中一張「標記已付款」整組預約時，不能把另一批也一起標。
// 2. 股東往來：已預約、還沒兌現的支票／ACH 不算「公司已付」、不進「目前餘額」。
// 3. 已開票、90 天後才到期的保固款不算進「今日可動用」。
// 4. 已預約但付款帳戶沒填（對不到登錄的銀行帳戶）：用最早的登錄日，別家銀行更新餘額不會讓它提早消失。
// 5. 分潤已領超過（負數）照實列出，但不讓「今日可動用」變多。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-codex-reserved-fixes.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp } = H;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-01T10:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());

const LOAN = 'YT-LOAN-QA-019';
await page.evaluate(code => {
  CASES.push({ code, name: 'QA股東往來', client: '', status: '進行中', amount: 0, person: '李鎮宇', profitSplit: '不分潤', excludeFromProfitReports: true, caseType: '私人借支', accountingTreatment: 'receivable_from_related_party' });
  if (!CASH_ITEMS.length) cashCreateDefaults();
  CASH_ITEMS = CASH_ITEMS.filter(i => i.kind === 'account');
  CASH_ITEMS.forEach(i => { i.asOfDate = '2026-11-30'; });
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
}, f);
const add = async f => { await page.evaluate(() => openAddPayableModal()); await fill(f); await page.evaluate(() => submitAddPayable()); };
const rowsOf = vendor => page.evaluate(v => PAYABLES.filter(p => p.vendor === v).sort((a, b) => String(a.ticket).localeCompare(String(b.ticket))).map(p => ({ id: p.id, ticket: p.ticket, status: p.status, done: p.doneDate, g: p.installmentGroup || '' })), vendor);

// 1. 兩批都叫「月租」、各 2 張 5 萬：第一批 12、1 月，第二批 4、5 月
await add({ type: 'private_loan', case: LOAN, vendor: 'QA甲', amount: '100,000', summary: '月租', ticket: '2026-12-10', count: 2 });
await add({ type: 'private_loan', case: LOAN, vendor: 'QA甲', amount: '100,000', summary: '月租', ticket: '2027-04-10', count: 2 });
const a0 = await rowsOf('QA甲');
check('新建的期票每批有自己的批次編號', a0.length === 4 && a0[0].g && a0[0].g === a0[1].g && a0[2].g === a0[3].g && a0[0].g !== a0[2].g, a0);
await page.evaluate(id => markPaid(id), a0[0].id);
const a1 = await rowsOf('QA甲');
check('有批次編號：按第一批第一張整組預約，只標第一批 2 張（10 萬），第二批還是待付款', a1.slice(0, 2).every(r => r.status === 'paid') && a1.slice(2).every(r => r.status === 'approved'), a1);

// 舊資料（沒有批次編號）
await add({ type: 'private_loan', case: LOAN, vendor: 'QA乙', amount: '100,000', summary: '月租', ticket: '2026-12-10', count: 2 });
await add({ type: 'private_loan', case: LOAN, vendor: 'QA乙', amount: '100,000', summary: '月租', ticket: '2027-04-10', count: 2 });
await page.evaluate(() => PAYABLES.filter(p => p.vendor === 'QA乙').forEach(p => { delete p.installmentGroup; }));
const b0 = await rowsOf('QA乙');
await page.evaluate(id => markPaid(id), b0[0].id);
const b1 = await rowsOf('QA乙');
check('舊資料沒有批次編號：照「第幾張／共幾張」串，只標 12 月、1 月這批，4、5 月那批不動', b1.slice(0, 2).every(r => r.status === 'paid') && b1.slice(2).every(r => r.status === 'approved'), b1);
const b2 = await page.evaluate(id => pyTicketSeries(PAYABLES.find(p => p.id === id)).map(p => p.ticket), b0[3].id);
check('從第二批第 2 張往回找：只找到第二批第 1 張（4 月），不會抓到第一批', JSON.stringify(b2) === '["2027-04-10"]', b2);

// 2. 股東往來
const sf = await page.evaluate(code => {
  const l = sfLedger(code);
  const reserved = l.entries.filter(e => e.kind === 'out' && e.row.status === 'paid');
  return { outDone: l.outDone, balanceNow: l.balanceNow, checks: l.checks.count, checkAmt: l.checks.amount, tags: reserved.map(e => sfStatusTag(e)).join('') };
}, LOAN);
check('股東往來：已預約的 4 張（票期都在未來）不算公司已付、目前餘額不變，算在待兌現（8 張 40 萬），標「已預約」',
  sf.outDone === 0 && sf.balanceNow === 0 && sf.checks === 8 && sf.checkAmt === 400000 && sf.tags.includes('已預約 12-10') && !sf.tags.includes('已兌現'), sf);
const sfLater = await page.evaluate(code => { const keep = window.localDateKey; window.localDateKey = () => '2026-12-11'; try { const l = sfLedger(code); return { outDone: l.outDone, checks: l.checks.count }; } finally { window.localDateKey = keep; } }, LOAN);
check('過了 12/10 票期：那兩張（QA甲、QA乙各一張）才算公司已付 10 萬', sfLater.outDone === 100000 && sfLater.checks === 6, sfLater);

// 3. 已開票、90 天後才到期的保固款
const ret = await page.evaluate(() => {
  const line = () => cashCompute().lines.find(l => l.label.startsWith('已開發票未收款'));
  const before = line();
  RECEIVABLES.push({ id: rvNextId++, case: 'YT-QA-RET', caseName: 'QA保固', item: '保固款', receivableType: 'retention', retentionDue: '2027-06-01', invoiceAmt: 200000, invoiceDate: '2026-11-20', receivableAmt: 200000, status: 'pending' });
  const after = line();
  return { dAmt: after.amount - before.amount, dIn90: after.in90 - before.in90, detail: after.detail };
});
check('保固款 12/1 前開票、2027-06-01 到期：已開發票未收照算 20 萬，但 90 天內會收不算', ret.dAmt === 200000 && ret.dIn90 === 0 && ret.detail.includes('2027-06-01 到期，90 天後才收'), ret);

// 4. 付款帳戶沒填
const bank = await page.evaluate(() => {
  const accts = CASH_ITEMS.filter(i => i.kind === 'account');
  accts.forEach(i => { i.asOfDate = '2026-12-01'; }); accts[0].asOfDate = '2026-11-27';
  const row = { id: pyNextId++, case: '', vendor: 'QA沒填帳戶', summary: 'QA', amount: 50000, status: 'paid', doneDate: '2026-11-29', paymentType: 'vendor', bank: '' };
  PAYABLES.push(row);
  const hit = cashReservedPayables(CASH_ITEMS).find(x => x.p === row);
  const l = cashCompute().lines.find(x => x.label.startsWith('已預約、還沒從銀行扣款'));
  PAYABLES.splice(PAYABLES.indexOf(row), 1);
  accts.forEach(i => { i.asOfDate = '2026-11-30'; });
  return { found: !!hit, matched: hit?.matched, bankDate: hit?.bankDate, inDetail: !!l && l.detail.includes('QA沒填帳戶') && l.detail.includes('扣款帳戶待確認') };
});
check('付款帳戶沒填：甲銀行登錄日 11/27、其他 12/1，11/29 那筆 5 萬照樣扣（用最早的 11/27），標「扣款帳戶待確認」', bank.found && bank.matched === false && bank.bankDate === '2026-11-27' && bank.inDetail, bank);

// 5. 分潤已領超過
const over = await page.evaluate(() => {
  const orig = window.psUnsettledProfitPayables;
  window.psUnsettledProfitPayables = (person, ...rest) => person === 'peng' ? [{ amount: 50000000 }] : orig(person, ...rest);
  try {
    const r = cashCompute();
    const l = r.lines.find(x => x.group === '未領分潤' && x.label.includes('已領超過'));
    const w = cashWithin90(r);
    const others = r.lines.filter(x => x.side === 'liability' && x !== l).reduce((t, x) => t + (x.due90 == null ? x.amount : x.due90), 0);
    return l ? { amount: l.amount, due90: l.due90, outgoing: w.outgoing, others } : null;
  } finally { window.psUnsettledProfitPayables = orig; }
});
check('分潤已領超過：照實列負數，但 90 天內要付的不減少（今日可動用不會因此變多）', !!over && over.amount < 0 && over.due90 === 0 && over.outgoing === over.others, over);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
