// 合作案 (claude/coop-cases)：
// - 新增個案選「合作案」：代號 YT-COOP-年-流水號、預設夥伴比例、不分潤、不進淨利潤儀表。
// - 每案營業稅（銷項 − 有發票的進項 − 開發票夥伴分配款的 5%）、營所稅 3%、可分配、各夥伴要付多少。
// - 資金試算：合作案專戶和合作案的收付款、稅不算宇德自己的錢；轉到國泰還沒繳的稅另外扣。
// - 宇德那份轉回國泰：記成公司開銷的負數（抵開銷），刪除轉帳紀錄時一起拿掉。
// - 合作夥伴角色：只看得到自己是夥伴的合作案、可以請款，看不到資金試算、薪資、出勤。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-coop-cases.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitSynced, lastToast } = H;
const acceptDialogs = page => page.on('dialog', d => (d.type() === 'prompt' ? d.accept(d.defaultValue()) : d.accept()));

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-11T10:00:00+08:00') });
const page = await openApp(ctx);
acceptDialogs(page);

// 1. 新增合作案
const created = await page.evaluate(() => {
  openNewCaseModal();
  const sel = document.getElementById('new-client-code');
  sel.value = sel.options[1].value;
  document.getElementById('new-case-type').value = 'coop';
  syncNewCaseTypeDefaults();
  const preview = document.getElementById('new-case-code').value;
  document.getElementById('new-case-name').value = 'QA唯心弱電';
  submitNewCase();
  const c = CASES.find(x => x.name === 'QA唯心弱電');
  return { preview, c: c && JSON.parse(JSON.stringify(c)) };
});
const C = created.c;
check('新增合作案：代號 YT-COOP-2026-流水號（預覽跟建立的一樣）', !!C && /^YT-COOP-2026-\d{3}$/.test(C.code) && created.preview === C.code, created);
check('合作案：不分潤、不進淨利潤儀表、類型＝合作案',
  C && C.caseType === '合作案' && C.profitSplit === '不分潤' && C.excludeFromProfitReports === true, C);
check('預設夥伴：周宗緯 35（不開發票）／宇德 15／顏志洋 25（開發票）／邵陽鼎 25（開發票）',
  JSON.stringify(C.coop.partners.map(p => [p.name, p.ratio, !!p.invoice, !!p.company])) === JSON.stringify([['周宗緯', 35, false, false], ['宇德', 15, false, true], ['顏志洋', 25, true, false], ['邵陽鼎', 25, true, false]]), C.coop);
const code = C.code;

// 2. 合作案專戶（用項目設定勾選）＋資金試算的基準
const base = await page.evaluate(() => {
  if (!CASH_ITEMS.length) cashCreateDefaults();
  CASH_ITEMS.filter(i => i.kind === 'account').forEach(i => { i.asOfDate = '2026-12-10'; });
  navTo('cash', document.getElementById('nav-cash'));
  cashStartEditItem('new');
  document.getElementById('cash-item-kind').value = 'account';
  document.getElementById('cash-item-name').value = 'QA上海商銀合作專戶';
  document.getElementById('cash-item-coop').checked = true;
  cashSaveItem();
  const a = CASH_ITEMS.find(i => i.name === 'QA上海商銀合作專戶');
  a.amount = 1000000; a.asOfDate = '2026-12-10';
  const r = cashCompute();
  const line = l => r.lines.find(x => x.label === l);
  return { coop: !!a.coop, own: r.own, bank: cashWithin90(r).bank, vat: line('預留營業稅')?.amount, it: line('預留營所稅')?.amount,
    accountLine: r.lines.some(x => x.label === 'QA上海商銀合作專戶'), html: document.getElementById('cash-container').innerHTML.includes('合作案專戶') };
});
check('資金試算：可以把銀行帳戶勾成「合作案專戶」，餘額不列在宇德的銀行帳戶', base.coop && !base.accountLine, base);
check('資金試算頁面有「合作案專戶」區塊', base.html, base);

// 3. 本案的帳
await page.evaluate(code => {
  const c = CASES.find(x => x.code === code);
  const now = new Date().toISOString();
  RECEIVABLES.push({ id: 990001, case: code, caseName: c.name, item: 'QA第一期', amount: 1050000, invoiceAmt: 1050000, invoiceDate: '2026-11-20', collectAmt: 1050000, collectDate: '2026-11-25', status: '已收', createdAt: now, updatedAt: now });
  RECEIVABLES.push({ id: 990002, case: code, caseName: c.name, item: 'QA第二期', amount: 525000, invoiceAmt: 525000, invoiceDate: '2026-12-05', collectAmt: 0, status: '未收', createdAt: now, updatedAt: now });
  PAYABLES.push({ id: 990101, case: code, caseName: c.name, vendor: 'QA有發票廠商', summary: '材料', amount: 315000, status: 'paid', doneDate: '2026-11-22', receipt: '有', invoice: '有', paymentType: 'vendor', createdAt: now, updatedAt: now });
  PAYABLES.push({ id: 990102, case: code, caseName: c.name, vendor: 'QA個體戶師傅', summary: '工資', amount: 105000, status: 'paid', doneDate: '2026-11-23', receipt: '無', invoice: '有', paymentType: 'vendor', createdAt: now, updatedAt: now });
  PAYABLES.push({ id: 990103, case: code, caseName: c.name, vendor: 'QA待付廠商', summary: '線材', amount: 52500, status: 'approved', wantDate: '2026-12-20', receipt: '有', invoice: '有', paymentType: 'vendor', createdAt: now, updatedAt: now });
  EXPENSES.push({ id: 990201, caseKey: code, item: 'QA五金', amount: 21000, receipt: '發票', status: 'approved', date: '2026-11-24', month: '2026-11', person: 'shower', category: '工程雜支' });
}, code);
const L = await page.evaluate(code => {
  const l = coopLedger(CASES.find(x => x.code === code));
  return { invoiceTotal: l.invoiceTotal, collected: l.collected, uncollected: l.uncollected, costPaid: l.costPaid, costOpen: l.costOpen,
    vatRows: l.vatRows.map(r => ({ period: r.period, output: r.output, input: r.input, payoutInput: r.payoutInput, owed: r.owed, due: r.due })),
    vatNoPayout: l.vatNoPayout, incomeTax: l.incomeTax, profit: l.profit, partners: l.partners.map(p => ({ name: p.name, share: p.share, pay: p.pay, remaining: p.remaining })) };
}, code);
// 銷項：1,050,000 → 50,000（11~12 月）＋ 525,000 → 25,000（同一期）＝ 75,000
// 進項：315,000 → 15,000、21,000 → 1,000（11 月付）、52,500 待付（看預計付款日 12/20）→ 2,500；個體戶 105,000 沒有進項
const vat = L.vatRows.find(r => r.period === '2026-11~12');
check('營業稅：銷項只算本案發票，進項只算「有發票」的應付和費用（個體戶沒有）',
  vat && vat.output === 75000 && vat.input === 18500 && vat.owed === 56500 && vat.due === '2027-01-15' && L.vatNoPayout === 56500, L.vatRows);
check('營所稅＝本案發票含稅金額 × 3%', L.invoiceTotal === 1575000 && L.incomeTax === 47250, L);
const profit = 1575000 - (315000 + 105000 + 21000 + 52500) - 56500 - 47250;
check('可分配＝發票 − 成本 − 營業稅 − 營所稅', L.profit === profit && L.costPaid === 441000 && L.costOpen === 52500, { profit: L.profit, expected: profit });
const P = Object.fromEntries(L.partners.map(p => [p.name, p]));
check('分配：照比例；開發票的夥伴要付分配額 × 1.05，不開的照分配額',
  P['周宗緯'].share === Math.round(profit * 0.35) && P['周宗緯'].pay === P['周宗緯'].share
  && P['顏志洋'].share === Math.round(profit * 0.25) && P['顏志洋'].pay === Math.round(P['顏志洋'].share * 1.05)
  && P['宇德'].share === Math.round(profit * 0.15), P);

// 4. 資金試算排除合作案
const after = await page.evaluate(() => {
  const r = cashCompute();
  const line = l => r.lines.find(x => x.label === l);
  const anyCoop = r.lines.some(x => String(x.detail || '').includes('QA唯心弱電') || String(x.detail || '').includes('QA待付廠商'));
  return { own: r.own, bank: cashWithin90(r).bank, vat: line('預留營業稅')?.amount, it: line('預留營所稅')?.amount, anyCoop, moves: cashMovesSince('2000-01-01').some(m => String(m.label).includes('QA')) };
});
check('資金試算：合作案的發票、應付、費用、稅都不算進宇德的自有資金（加了合作案的帳，數字不變）',
  after.own === base.own && after.bank === base.bank && after.vat === base.vat && after.it === base.it && !after.anyCoop && !after.moves, { base, after });
check('合作案不出現在未結算個案（淨利潤儀表、資金試算分潤）', await page.evaluate(code => !psIsProfitSettlementCase(CASES.find(x => x.code === code)) && !cashOpenCases().some(c => c.code === code), code));
check('其他員工（彭）看不到合作案的帳', await page.evaluate(code => {
  const keep = currentUser; currentUser = USERS.find(u => u.id === 'peng');
  try { return !userCanViewCaseFinancials(code, 'payable') && !userCanViewCaseFinancials(code, 'payreq'); } finally { currentUser = keep; }
}, code));

// 5. 建立顏志洋的分配應付 → 付款後，分配款發票的 5% 回抵本案營業稅，但可分配不變
await page.evaluate(code => { navTo('coop'); coopOpen(code); coopCreatePayout(code, 2); }, code);
const pay = await page.evaluate(code => {
  const p = PAYABLES.find(x => x.case === code && x.paymentType === 'coop_payout');
  return p && { amount: p.amount, status: p.status, partner: p.coopPartner, invoice: p.coopInvoice, cost: isProjectCostPayment(p), label: paymentTypeLabel ? paymentTypeLabel(p.paymentType) : '' };
}, code);
check('建立分配應付：金額＝分配額 × 1.05、待付款、類型「合作案分配款」、不算工程成本',
  pay && pay.amount === P['顏志洋'].pay && pay.status === 'approved' && pay.partner === '顏志洋' && pay.invoice === true && pay.cost === false, pay);
const L2 = await page.evaluate(code => {
  const p = PAYABLES.find(x => x.case === code && x.paymentType === 'coop_payout');
  p.status = 'paid'; p.doneDate = '2026-12-08'; p.receipt = '有';
  const l = coopLedger(CASES.find(x => x.code === code));
  const r = l.vatRows.find(x => x.period === '2026-11~12');
  return { owed: r.owed, payoutInput: r.payoutInput, profit: l.profit, yan: l.partners.find(x => x.name === '顏志洋'), cash: l.cashOnHand };
}, code);
const payoutVat = Math.round(P['顏志洋'].pay / 1.05 * 0.05);
check('分配款付了：5% 算進本案進項，營業稅少繳；可分配不變；顏志洋還沒付＝0',
  L2.payoutInput === payoutVat && L2.owed === 56500 - payoutVat && L2.profit === profit && L2.yan.remaining === 0 && L2.yan.paid === P['顏志洋'].pay, L2);

// 6. 營業稅轉國泰 → 資金試算多一行「合作案稅款」
await page.evaluate(code => coopRecordTransfer(code, 'vat', '2026-11~12'), code);
const t1 = await page.evaluate(code => {
  const c = CASES.find(x => x.code === code);
  const r = cashCompute();
  const line = r.lines.find(x => x.label.startsWith('合作案稅款'));
  return { transfers: c.coop.transfers, line: line && { amount: line.amount, due90: line.due90 }, vatRow: coopLedger(c).vatRows.find(x => x.period === '2026-11~12') };
}, code);
check('記錄營業稅已轉國泰：預設金額＝該期還沒轉的，記下日期和人',
  t1.transfers.length === 1 && t1.transfers[0].kind === 'vat' && t1.transfers[0].amount === 56500 - payoutVat && t1.transfers[0].date === '2026-12-11' && t1.transfers[0].by === '李鎮宇' && t1.vatRow.remaining === 0, t1);
check('資金試算：已轉進國泰、還沒繳的合作案稅款列在稅金（申報期 1/15 在 90 天內）', t1.line && t1.line.amount === 56500 - payoutVat && t1.line.due90 === t1.line.amount, t1.line);
const filed = await page.evaluate(() => {
  TAX_LIABILITIES.push({ id: 'qa-vat', taxType: '營業稅', period: '2026-11~12', amount: 1, status: 'paid' });
  const hit = cashCompute().lines.some(x => x.label.startsWith('合作案稅款'));
  TAX_LIABILITIES = TAX_LIABILITIES.filter(r => r.id !== 'qa-vat');
  return hit;
});
check('那一期登錄繳納後，合作案稅款不再扣', filed === false);

// 7. 宇德那份轉回國泰：公司開銷記一筆負數；刪除轉帳紀錄一起拿掉
await page.evaluate(code => coopRecordTransfer(code, 'company'), code);
const t2 = await page.evaluate(code => {
  const c = CASES.find(x => x.code === code);
  const t = c.coop.transfers.find(x => x.kind === 'company');
  const v = (OVERHEAD['2026-12']?.variable || []).find(x => x.coopTransferId === t?.id);
  return { t, v, remaining: coopLedger(c).partners.find(p => p.company).remaining };
}, code);
check('宇德分回：記成 2026-12 公司開銷的負數（抵開銷），宇德還沒轉＝0',
  t2.t && t2.v && t2.v.amount === -P['宇德'].share && t2.t.amount === P['宇德'].share && t2.remaining === 0, t2);
await page.evaluate(({ code, id }) => coopUndoTransfer(code, id), { code, id: t2.t.id });
const t3 = await page.evaluate(code => ({ n: CASES.find(x => x.code === code).coop.transfers.length, v: (OVERHEAD['2026-12']?.variable || []).some(x => x.coopCase === code) }), code);
check('刪除宇德分回紀錄：公司開銷那筆負數一起拿掉', t3.n === 1 && !t3.v, t3);

// 8. 設定：比例合計不是 100% 不能存
await page.evaluate(code => { coopOpen(code); document.querySelectorAll('#coop-partner-rows .coop-p-ratio')[0].value = '30'; coopSaveSettings(code); }, code);
check('比例合計不是 100%：不能存', (await lastToast(page)).includes('100%') && (await page.evaluate(code => CASES.find(x => x.code === code).coop.partners[0].ratio, code)) === 35, await lastToast(page));

// 9. 合作夥伴帳號：存檔時強制免打卡、不分潤、權限用範本
const emp = await page.evaluate(() => {
  EMPLOYEES.push({ id: 'emp_qa_zhou', name: 'QA周宗緯', role: '合作夥伴', email: 'qa.zhou@yutesign.com', accessRole: 'partner', status: '在職', attendanceRequired: true, profitEligible: true });
  USER_PERMISSIONS.emp_qa_zhou = { dashboard: 'manage' };
  openEmployeeModal('emp_qa_zhou');
  submitEmployee();
  const e = EMPLOYEES.find(x => x.id === 'emp_qa_zhou');
  return { att: e.attendanceRequired, profit: e.profitEligible, perms: USER_PERMISSIONS.emp_qa_zhou || null, role: e.accessRole };
});
check('員工存成合作夥伴：免打卡、不分潤、不套用個別權限矩陣', emp.role === 'partner' && emp.att === false && emp.profit === false && emp.perms === null, emp);
await page.evaluate(({ code }) => {
  // 第二個合作案（沒有他）、連結他到第一個
  const c = CASES.find(x => x.code === code);
  coopOpen(code);
  document.querySelectorAll('#coop-partner-rows .coop-p-emp')[0].value = 'emp_qa_zhou';
  coopSaveSettings(code);
  CASES.push({ code: 'YT-COOP-2026-099', name: 'QA別人的合作案', client: c.client, status: '進行中', amount: 0, person: '李鎮宇', caseType: '合作案', profitSplit: '不分潤', excludeFromProfitReports: true, coop: { partners: [{ name: '某人', ratio: 100 }], account: '', transfers: [] } });
  saveData();
}, { code });
check('設定：夥伴可以連結系統帳號', await page.evaluate(code => CASES.find(x => x.code === code).coop.partners[0].employeeId === 'emp_qa_zhou', code));
await waitSynced(page);
await ctx.close();

H.setScenario('B-partner(QA周宗緯)');
const pctx = await newContext('qa.zhou@yutesign.com', { fixedTime: new Date('2026-12-11T10:00:00+08:00') });
// 新裝置第一次登入：本機資料還沒有這位員工，要讀雲端員工主檔才認得（按「使用 Google 帳號登入」）。
const loginFresh = async ctx => {
  const pg = await ctx.newPage();
  pg.on('pageerror', e => check('沒有頁面錯誤', false, String(e)));
  await pg.goto(`http://127.0.0.1:${portArg}/ops/`, { waitUntil: 'load' });
  await pg.waitForFunction(() => typeof opsStartGoogleLogin === 'function' && document.getElementById('ops-login-btn') && !document.getElementById('ops-login-btn').disabled, null, { timeout: 15000 });
  const before = await pg.evaluate(() => !!opsReadAuthSession());
  await pg.evaluate(() => opsStartGoogleLogin());
  return { pg, before };
};
const { pg: pp, before: hadSession } = await loginFresh(pctx);
await H.waitReady(pp);
check('新裝置：本機資料沒有這位夥伴，按 Google 登入後讀雲端員工主檔，可以登入', hadSession === false && await pp.evaluate(() => currentUser?.id === 'emp_qa_zhou'), { hadSession });
acceptDialogs(pp);
const view = await pp.evaluate(code => {
  const vis = id => { const el = document.getElementById(id); return !!el && el.style.display !== 'none'; };
  refreshAllCaseDropdowns();
  const opts = [...document.getElementById('pr-case').options].map(o => o.value);
  return {
    user: currentUser?.id, role: currentUser?.roleCode,
    nav: { coop: vis('nav-coop'), cash: vis('nav-cash'), dashboard: vis('nav-dashboard'), payroll: vis('nav-payroll'), attendance: vis('nav-attendance'), payreq: vis('nav-payreq') },
    cases: coopVisibleCases().map(c => c.code), manage: coopCanManage(),
    prMine: opts.includes(code), prOther: opts.includes('YT-COOP-2026-099'), prNormal: opts.some(v => v && !v.startsWith('YT-COOP-')),
  };
}, code);
check('合作夥伴登入：角色 PARTNER', view.user === 'emp_qa_zhou' && view.role === 'PARTNER', view);
check('選單：有合作案、廠商請款；沒有資金試算、個案總覽、薪資、出勤', view.nav.coop && view.nav.payreq && !view.nav.cash && !view.nav.dashboard && !view.nav.payroll && !view.nav.attendance, view.nav);
check('只看得到自己是夥伴的合作案，不能修改', JSON.stringify(view.cases) === JSON.stringify([code]) && view.manage === false, view);
check('請款可以選自己的合作案；別人的合作案、一般個案都選不到', view.prMine && !view.prOther && !view.prNormal, view);
const pv = await pp.evaluate(code => {
  navTo('coop'); coopOpen(code);
  const html = document.getElementById('coop-container').innerHTML;
  const before = JSON.stringify(CASES.find(x => x.code === code).coop.transfers);
  coopRecordTransfer(code, 'income_tax');
  return { detail: html.includes('營業稅') && html.includes('分配'), buttons: /記錄已轉|建立分配應付|儲存設定/.test(html), same: before === JSON.stringify(CASES.find(x => x.code === code).coop.transfers) };
}, code);
check('合作夥伴看得到本案營業稅、分配，但沒有轉帳、建立應付、設定按鈕，也不能記錄轉帳', pv.detail && !pv.buttons && pv.same, pv);
await pctx.close();

H.setScenario('C-not-enabled(qa.nobody)');
const nctx = await newContext('qa.nobody@yutesign.com', { fixedTime: new Date('2026-12-11T10:00:00+08:00') });
const { pg: np } = await loginFresh(nctx);
await np.waitForTimeout(1500);
const refused = await np.evaluate(() => ({ pending: document.body.classList.contains('auth-pending'), err: (document.getElementById('ops-auth-error')?.textContent || '').includes('此帳號尚未開通 OPS'), fb: firebase.auth().currentUser }));
check('雲端員工主檔也沒有的帳號：不能登入、登出 Firebase', refused.pending && refused.err && !refused.fb, refused);
await nctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
