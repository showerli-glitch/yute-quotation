// 資金試算：Codex 檢查後的修正 (claude/cash-review-fixes)：
// 1. 跨年營業稅：去年 11–12 月那期要到今年 1/15 才申報，1/1 起不能提早消失。
// 2. 本期結算日固定當天（存的是現在算出來的數字）。
// 3. 金額輸入：「30萬」看不懂、空白都擋下來，不再存成 30／0；借款等不能是負數。
// 4. 今日可動用＝銀行餘額 ＋ 90 天內會收的 − 90 天內要付的 − 安全水位。
// 5. 權限：資金試算、股東資金往來放進員工權限設定。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-cash-review-fixes.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, nav, lastToast } = H;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T15:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());
await nav(page, 'cash');
await page.evaluate(() => { if (!CASH_ITEMS.length) cashCreateDefaults(); cashRender(); });

// 1. 跨年營業稅
const vat = await page.evaluate(() => {
  RECEIVABLES.push({ id: rvNextId++, case: 'YT-QA-2026-060', item: 'QA跨年', invoiceAmt: 2100000, invoiceDate: '2026-11-20', receivableAmt: 2100000, status: 'pending' });
  const has = d => cashVatRows(d).some(r => r.period === '2026-11~12');
  return { dec31: has('2026-12-31'), jan10: has('2027-01-10'), jan16: has('2027-01-16') };
});
check('去年 11–12 月營業稅：12/31、1/10（還沒到 1/15 申報）都還在，1/16 過了期限才不列', vat.dec31 && vat.jan10 && !vat.jan16, vat);

// 3. 金額輸入
const bank = await page.evaluate(() => CASH_ITEMS.find(i => i.kind === 'account'));
const loan = await page.evaluate(() => CASH_ITEMS.find(i => i.kind === 'loan'));
const trySave = (id, text) => page.evaluate(({ id, text }) => {
  cashRender();
  const el = document.getElementById(`cash-val-${id}`); el.value = text; el.dispatchEvent(new Event('input'));
  const before = CASH_ITEMS.find(i => i.id === id).amount;
  cashSaveBalances();
  return { before, after: CASH_ITEMS.find(i => i.id === id).amount, border: document.getElementById(`cash-val-${id}`)?.style.borderColor || '' };
}, { id, text });
const w = await trySave(bank.id, '30萬');
check('輸入「30萬」：擋下來、提示看不懂，金額不變', w.after === w.before && (await lastToast(page)).includes('「30萬」看不懂'), { w, toast: await lastToast(page) });
const b = await trySave(bank.id, '');
check('空白：擋下來、提示沒有就填 0', b.after === b.before && (await lastToast(page)).includes('沒填金額（沒有就填 0）'), { b, toast: await lastToast(page) });
await page.evaluate(() => { cashDrafts = {}; cashRender(); });
const n = await trySave(loan.id, '-300,000');
check('借款填負數：擋下來', n.after === n.before && (await lastToast(page)).includes('不能是負數'), { n, toast: await lastToast(page) });
await page.evaluate(() => { cashDrafts = {}; cashRender(); });
const ok = await trySave(bank.id, '１２３,４５６');
check('「１２３,４５６」（全形）照常存成 123,456', ok.after === 123456, ok);
const zero = await trySave(bank.id, '0');
check('明確填 0 可以存', zero.after === 0, zero);

// 2. 結算日固定當天
const st = await page.evaluate(() => {
  cashDrafts = {};
  cashOpenSettle();
  const el = document.getElementById('cash-settle-date');
  el.value = '2026-10-01';
  const box = document.getElementById('cash-settle-moves-ok'); if (box) box.checked = true;
  const n = CASH_SNAPSHOTS.length;
  cashConfirmSettle();
  const s = CASH_SNAPSHOTS[CASH_SNAPSHOTS.length - 1];
  return { disabled: el.disabled, added: CASH_SNAPSHOTS.length - n, date: s?.date };
});
check('結算日固定當天：欄位鎖住，就算改了值，存下來的仍是 2026-11-30', st.disabled && st.added === 1 && st.date === '2026-11-30', st);

// 4. 今日可動用（90 天內）
const w90 = await page.evaluate(() => {
  const loan = CASH_ITEMS.find(i => i.kind === 'loan');
  loan.amount = 2400000; loan.monthlyPayment = 80000; loan.payDay = 15;
  PAYABLES.push({ id: pyNextId++, vendor: 'QA票近', summary: 'QA', amount: 10000, status: 'approved', ticket: '2026-12-20', paymentType: 'vendor' });
  PAYABLES.push({ id: pyNextId++, vendor: 'QA票遠', summary: 'QA', amount: 70000, status: 'approved', ticket: '2027-06-20', paymentType: 'vendor' });
  cashRender();
  const r = cashCompute();
  const w = cashWithin90(r);
  const line = l => r.lines.find(x => x.label.startsWith(l));
  const card = [...document.querySelectorAll('#cash-container .kpi-card')].find(c => c.querySelector('.kpi-label')?.textContent === '今日可動用');
  return { end: w.end, loanDue: line(loan.name)?.due90, loanAmt: line(loan.name)?.amount, checkDue: line('已開支票未兌現')?.due90, checkAmt: line('已開支票未兌現')?.amount,
    taxDue: line('預留營所稅')?.due90, taxAmt: line('預留營所稅')?.amount, shown: card?.querySelector('.kpi-val')?.textContent, exp: cashMoney(w.available), sub: card?.querySelector('.kpi-sub')?.textContent || '',
    manual: w.bank + w.incoming - w.outgoing - r.safety === w.available };
});
check('90 天到 2027-02-28；借款填每月 15 號還 8 萬：只扣 12/15、1/15、2/15 三期 24 萬', w90.end === '2027-02-28' && w90.loanDue === 240000 && w90.loanAmt === 2400000, w90);
check('支票只扣票期在 90 天內的；營所稅 2027-05-31 才繳，不扣', w90.checkAmt - w90.checkDue >= 70000 && w90.taxDue === 0, w90);
check('卡片「今日可動用」＝銀行＋90 天內會收的−90 天內要付的−安全水位，說明寫 90 天後才付的不扣', w90.shown === w90.exp && w90.manual && w90.sub.includes('90 天內（到 2027-02-28）') && w90.sub.includes('90 天後才付的'), w90);
const soon = await page.evaluate(() => {
  CASH_SETTINGS = { ...CASH_SETTINGS, estimateExclude: [] };
  const c = cashOpenCases().find(x => !cashEstimateRow(x.code));
  const a = cashCaseActuals(c);
  CASH_ESTIMATES.push({ id: cashEstNextId++, caseCode: c.code, caseName: c.name, finalRevenue: a.collected + a.billedOpen + 500000, finalCost: a.recordedCost, date: '2026-11-30' });
  cashRender();
  const before = cashWithin90(cashCompute()).incoming;
  const box = document.querySelector(`#cash-container tr[data-cash-case="${c.code}"] .cash-est-soon`);
  if (box) { box.checked = true; box.dispatchEvent(new Event('change')); }
  const after = cashWithin90(cashCompute()).incoming;
  return { hasBox: !!box, diff: after - before, flag: cashEstimateRow(c.code).soon };
});
check('預估還可收勾「90 天內收」才算進今日可動用（多 50 萬）', soon.hasBox && soon.flag === true && soon.diff === 500000, soon);

// 5. 權限
const perm = await page.evaluate(() => {
  const mods = EMP_PERM_MODULES.map(m => m.key);
  const out = { mods: mods.includes('cash') && mods.includes('shareholder'), ncFilled: USER_PERMISSIONS.nc?.cash === 'manage' && USER_PERMISSIONS.nc?.shareholder === 'manage' };
  const real = currentUser;
  currentUser = USERS.find(u => u.id === 'peng'); out.pengNone = !cashCanAccess() && !sfCanAccess();
  USER_PERMISSIONS.peng = { ...USER_PERMISSIONS.peng, cash: 'view_all' };
  out.pengView = cashCanAccess() && !cashCanManage(); out.pengRequire = cashRequire();
  delete USER_PERMISSIONS.peng.cash;
  currentUser = real;
  USER_PERMISSIONS.shower = { ...USER_PERMISSIONS.shower, cash: 'none' }; out.ownerAlways = cashCanManage(); USER_PERMISSIONS.shower.cash = 'manage';
  openEmployeeModal('nc'); out.modalNc = document.getElementById('ep-cash')?.value; out.modalSf = document.getElementById('ep-shareholder')?.value; closeModal('modal-employee');
  return out;
});
check('員工權限設定多了「資金試算」「股東資金往來」；鄭詩褣原本有的自動帶完整管理，編輯視窗也顯示完整管理', perm.mods && perm.ncFilled && perm.modalNc === 'manage' && perm.modalSf === 'manage', perm);
check('彭俞豪預設無權限；設成查看全部後看得到但不能改；李鎮宇本人永遠完整管理', perm.pengNone && perm.pengView && perm.pengRequire === false && perm.ownerAlways, perm);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
