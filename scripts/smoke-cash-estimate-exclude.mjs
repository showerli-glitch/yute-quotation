// 資金試算可個別排除未結算個案 (claude/cash-estimate-exclude；2026-11-30 起只有一種算法)：
// 未結算個案表每列有「列入」勾選；取消勾選的個案整案排除（剩下的錢整筆算成還沒付的），
// 列入但沒填預估的照目前數字（還可收＝已開票未收、還要付＝0）。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-cash-estimate-exclude.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady, waitSynced, nav } = H;
const D = 'YT-QA-2026-081';  // 尾聲：已收 50 萬、已開票未收 10 萬、已付 30 萬
const E = 'YT-QA-2026-082';  // 剛開始：已收訂金 30 萬、已付 5 萬
const close = (a, b) => Math.abs(a - b) < 1;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T15:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());
await page.evaluate(({ D, E }) => {
  CASES.push({ code: D, name: 'QA尾聲案', status: '進行中', amount: 700000, person: '李鎮宇', profitSplit: '三人' });
  RECEIVABLES.push({ id: rvNextId++, case: D, caseName: 'QA尾聲案', item: '一期', collectAmt: 500000, collectDate: '2026-09-01', invoiceAmt: 500000, invoiceDate: '2026-09-01', status: 'collected' });
  RECEIVABLES.push({ id: rvNextId++, case: D, caseName: 'QA尾聲案', item: '尾款', receivableAmt: 100000, invoiceAmt: 100000, invoiceDate: '2026-11-20', status: 'pending' });
  PAYABLES.push({ id: pyNextId++, case: D, caseName: 'QA尾聲案', vendor: 'QA廠商', summary: '工程', amount: 300000, status: 'paid', doneDate: '2026-09-10', paymentType: 'vendor' });
  CASES.push({ code: E, name: 'QA新店新案', status: '進行中', amount: 3000000, person: '李鎮宇', profitSplit: '三人' });
  RECEIVABLES.push({ id: rvNextId++, case: E, caseName: 'QA新店新案', item: '訂金', collectAmt: 300000, collectDate: '2026-11-15', invoiceAmt: 300000, invoiceDate: '2026-11-15', status: 'collected' });
  PAYABLES.push({ id: pyNextId++, case: E, caseName: 'QA新店新案', vendor: 'QA廠商', summary: '拆除', amount: 50000, status: 'paid', doneDate: '2026-11-20', paymentType: 'vendor' });
  saveData();
}, { D, E });
await nav(page, 'cash');

const state = () => page.evaluate(({ D, E }) => {
  const r = cashCompute();
  const row = code => { const tr = document.querySelector(`#cash-container tr[data-cash-case="${code}"]`); return tr ? { checked: tr.querySelector('.cash-est-include').checked, text: tr.innerText, bg: tr.style.background } : null; };
  const x = code => r.open.find(o => o.c.code === code);
  return { safeOwn: r.own, estOwn: r.estimate.own, complete: r.complete, excl: [...(CASH_SETTINGS.estimateExclude || [])], adv: r.advance.map(c => c.code), safeOut: r.safeExcluded.map(c => c.code), noEst: r.noEstimate.map(c => c.code),
    d: { asIs: x(D).e?.asIs, gross: x(D).e?.gross, excluded: x(D).excluded }, e: { asIs: x(E).e?.asIs, gross: x(E).e?.gross, excluded: x(E).excluded },
    rowD: row(D), rowE: row(E), btn: document.getElementById('cash-mode-est') ? 'has-mode-button' : '',
    hold: r.estimate.lines.find(l => l.label.startsWith('排除個案淨收款')), summary: !!document.getElementById('cash-est-summary') };
}, { D, E });

const s0 = await state();
const dGross = 600000 - 300000 - 500000 / 1.05 * 0.05 / 2 - 100000 / 1.05 * 0.05 / 2;
check('預設全部列入：沒填預估的尾聲案照目前數字估（收 50 萬＋已開票 10 萬−成本 30 萬−稅）', s0.d.asIs === true && close(s0.d.gross, dGross) && s0.rowD.checked && s0.rowD.text.includes('照目前數字'), { d: s0.d, row: s0.rowD });
const advN = s0.adv.length;
check('沒有取消任何「列入」：只有公司先墊未收回的個案自動整案排除（模擬資料有 ' + advN + ' 案），其他都列入', !s0.excl.length && JSON.stringify(s0.noEst) === JSON.stringify(s0.adv) && s0.btn === '' && s0.complete === !advN, { complete: s0.complete, btn: s0.btn, adv: s0.adv });

await page.click(`#cash-container tr[data-cash-case="${E}"] .cash-est-include`);
const s1 = await state();
check('取消勾選新店新案：存進設定、整案排除，列變灰並標「不列入」', s1.excl.includes(E) && s1.e.excluded && s1.e.gross === undefined && !s1.rowE.checked && s1.rowE.text.includes('不列入') && s1.rowE.text.includes('排除') && !!s1.rowE.bg, { excl: s1.excl, e: s1.e, row: s1.rowE });
check('多一行「排除個案淨收款」列出新店新案 $250,000；未結算個案表上方不再有會跟表格對不上的說明數字', !!s1.hold && s1.hold.detail.includes('QA新店新案 $250,000') && !s1.summary && !s0.summary && !s1.complete, { hold: s1.hold, btn: s1.btn });
check('排除名單只有取消勾選的新店新案', s1.safeOut.includes(E) && !s0.safeOut.includes(E), { before: s0.safeOut, after: s1.safeOut });
check('排除的個案不分攤公司開銷：分潤試算只放列入的個案', await page.evaluate(E => { const r = cashCompute(); return !!r.run && !r.run.caseRows.some(x => x.code === E) && r.run.caseRows.length === r.open.filter(x => x.e).length; }, E));
const own = await page.evaluate(() => {
  const before = cashCompute();
  const row = { id: pyNextId++, vendor: '李鎮宇', summary: 'QA分潤結算未領款', amount: 50000, status: 'approved', paymentType: 'profit_settlement', profitPerson: 'shower' };
  PAYABLES.push(row);
  const r = cashCompute();
  const line = r.lines.find(l => l.label.startsWith('已核准未付'));
  PAYABLES.splice(PAYABLES.indexOf(row), 1);
  return { same: r.own === before.own && r.estimate.own === before.estimate.own, detail: line.detail };
});
check('李鎮宇自己的分潤未領款不扣（是自己的錢），已核准未付的說明有寫', own.same && own.detail.includes('李鎮宇自己的分潤未領 $50,000 不扣'), own);
const over = await page.evaluate(() => {
  const row = { id: pyNextId++, vendor: '連星羽', summary: 'QA預支分潤', amount: 5000000, status: 'paid', doneDate: '2026-11-20', paymentType: 'profit_advance', profitPerson: 'lien' };
  PAYABLES.push(row);
  const r = cashCompute();
  const line = r.estimate.lines.find(l => l.label.startsWith('連星羽'));
  PAYABLES.splice(PAYABLES.indexOf(row), 1);
  return line ? { label: line.label, amount: line.amount, detail: line.detail } : null;
});
check('連星羽已領超過應分：照實列負數「連星羽 分潤已領超過」，說明是「應分 − 已領薪資 − 已領分潤款 ＝ 已領超過」', !!over && over.label === '連星羽 分潤已領超過' && over.amount < 0 && over.detail.includes(`已領超過 ${'$' + (-over.amount).toLocaleString('zh-TW')}`) && over.detail.startsWith('應分 '), over);
const cmp = await page.evaluate(E => {
  cashRender();
  const d = cashShareCompare();
  const r = cashCompute();
  const money = v => (v < 0 ? '-$' : '$') + Math.abs(Math.round(v)).toLocaleString('zh-TW');
  const lines = Object.fromEntries(r.estimate.lines.filter(l => l.group === '未領分潤' || /分潤(還沒付|已領超過)$/.test(l.label)).map(l => [l.label.split(' ')[0], (l.detail.match(/^應分 (-?\$[\d,]+)/) || [])[1]]));
  const excludedRow = d && d.main.find(x => x.code === E);
  const ps = psComputeData();
  const box = document.getElementById('cash-share-compare');
  return { has: !!d && !!box && !!box.querySelector('details'), totals: d ? d.totals.map(t => ({ name: t.name, cash: money(t.cashNet), line: lines[t.name], ps: Math.round(t.psNet), psRow: Math.round(ps.caseRows.reduce((s, c) => s + c.caseNet * (Number(c.ratios?.[t.person]) || 0), 0)) })) : [], excludedReason: excludedRow?.reason || '', sum: d ? d.totals.every((t, i) => Math.abs(t.psNet + d.main.reduce((s, x) => s + x.diffs[i], 0) + d.ohDiffs[i] + t.otherDiff - t.cashNet) < 1) : false,
    psRows: d ? d.totals.every(t => Math.abs(t.psNet - (ps.rows.find(r => r.person === t.person)?.net || 0)) < 1) : false };
}, E);
check('資金試算逐案對照：每個人「淨利潤儀表的分潤＋各案差額＝資金試算的應分」，應分跟「未領分潤」那行一致；取消列入的新店新案寫「取消「列入」」', cmp.has && cmp.sum && cmp.totals.length > 0 && cmp.psRows && cmp.totals.every(t => t.line && t.cash === t.line) && cmp.excludedReason.startsWith('取消「列入」'), cmp);
const unpaidReason = await page.evaluate(() => {
  // 找一個列入、沒填預估、沒有已開票未收的個案，掛一筆已核准未付的工程款，看對照表怎麼寫。
  const c = cashOpenCases().find(c => !cashEstimateExcluded(c.code) && !cashCaseEstimate(c, cashCaseActuals(c)) && !(cashCaseAsIs(c, cashCaseActuals(c)).remainingRevenue > 0.5));
  if (!c) return { skipped: true };
  const row = { id: pyNextId++, case: c.code, vendor: 'QA未付廠商', summary: 'QA未付工程款', amount: 120000, status: 'approved', wantDate: '2026-12-20' };
  PAYABLES.push(row);
  try { const d = cashShareCompare(); const x = d && d.main.find(m => m.code === c.code); return { name: c.name, reason: x?.reason || '', inOh: !!(d && d.oh.find(m => m.code === c.code)) }; }
  finally { PAYABLES.splice(PAYABLES.indexOf(row), 1); }
});
check('資金試算逐案對照：已記還沒付的成本寫成差額原因（不歸到「開銷分攤」）', unpaidReason.skipped || (unpaidReason.reason.includes('已記還沒付的成本 $120,000') && !unpaidReason.inOh), unpaidReason);
check('有留修改紀錄', await page.evaluate(() => AUDIT_LOGS[0].targetType === 'cashSettings' && AUDIT_LOGS[0].targetLabel.includes('排除預估：QA新店新案')));

// 排除中也可以先填預估，填了還是排除；重新勾選才用
await page.fill(`#cash-est-r-${E}`, '2,700,000');
await page.fill(`#cash-est-c-${E}`, '2,100,000');
await page.click(`button[onclick="cashSaveEstimate('${E}')"]`);
const s2 = await state();
check('排除中填預估：預估存下來、仍然排除，列上標「不列入（預估保留）」', s2.e.excluded && s2.rowE.text.includes('不列入（預估保留）') && await page.evaluate(E => !!cashEstimateRow(E) && document.getElementById(`cash-est-r-${E}`).value === '2,700,000', E), s2.rowE);
await page.click(`#cash-container tr[data-cash-case="${E}"] .cash-est-include`);
const s3 = await state();
const eGross = 3000000 - 2150000 - 3000000 / 1.05 * 0.05 / 2;
check('重新勾選：改用填的預估（不是照目前數字），回到沒有排除', !s3.e.excluded && s3.e.asIs !== true && close(s3.e.gross, eGross) && !s3.excl.includes(E) && s3.complete === !advN, { e: s3.e, excl: s3.excl });

await page.click(`#cash-container tr[data-cash-case="${E}"] .cash-est-include`);
// 只填發票金額、沒有發票日期（像上洋鶯歌 5% 保固款，明年底才開票請款）：不算已開發票未收，也不算進個案
const unb = await page.evaluate(D => {
  const before = cashCompute();
  const row = { id: rvNextId++, case: D, caseName: 'QA尾聲案', item: 'QA保固款', invoiceAmt: 35000, receivableAmt: 35000, status: 'pending' };
  RECEIVABLES.push(row);
  const r = cashCompute();
  const out = { billedSame: r.lines.find(l => l.label.startsWith('已開發票未收款')).amount === before.lines.find(l => l.label.startsWith('已開發票未收款')).amount,
    note: r.lines.find(l => l.label.startsWith('未開票（未計入')), billedOpen: cashCaseActuals(CASES.find(c => c.code === D)).billedOpen, own: r.own === before.own && r.estimate.own === before.estimate.own };
  RECEIVABLES.splice(RECEIVABLES.indexOf(row), 1);
  return out;
}, D);
check('沒有發票日期的應收（先記好的保固款）：不算已開發票未收、不算進個案，另列「未開票（未計入）」提醒', unb.billedSame && unb.billedOpen === 100000 && unb.own && !!unb.note && unb.note.amount === 0 && unb.note.detail.includes('QA尾聲案 QA保固款 $35,000'), unb);

await page.evaluate(() => { if (!CASH_ITEMS.length) cashCreateDefaults(); cashDrafts = {}; cashOpenSettle(); });
const settle = await page.evaluate(() => document.getElementById('cash-settle-body').innerText);
check('本期結算的檢查清單列出不列入預估的個案', /個未結算個案取消「列入」、整案排除（[^）]*QA新店新案/.test(settle), { settle: settle.slice(0, 400), toast: await page.evaluate(() => (window.__toasts || []).slice(-1)[0]) });
await page.evaluate(() => closeModal('modal-cash-settle'));
await waitSynced(page);
await page.reload({ waitUntil: 'load' }); await waitReady(page);
await nav(page, 'cash');
const s4 = await state();
check('重新載入後排除設定還在（雲端同步）', s4.excl.includes(E) && s4.e.excluded && !s4.rowE.checked, s4.excl);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
