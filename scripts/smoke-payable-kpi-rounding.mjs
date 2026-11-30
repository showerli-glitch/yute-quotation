// 應付帳款 KPI 卡片只顯示到元 (claude/payable-kpi-rounding)：少數舊應付金額有小數（63,409.5、4,257.75…），
// 合計時四捨五入；資料本身不改，列表那一筆仍顯示原值。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-payable-kpi-rounding.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, nav } = H;
H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T15:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());
const Q = 'YT-QA-2026-097';
await page.evaluate(Q => {
  CASES.push({ code: Q, name: 'QA小數', status: '進行中', amount: 100000, profitSplit: '三人' });
  [63409.5, 4257.75, 9586.5, 79369.5].forEach((amount, i) => PAYABLES.push({ id: pyNextId++, case: Q, caseName: 'QA小數', vendor: 'QA廠商', summary: `小數${i}`, amount, status: 'paid', doneDate: '2026-03-10', paymentType: 'vendor' }));
  PAYABLES.push({ id: pyNextId++, case: Q, caseName: 'QA小數', vendor: 'QA廠商', summary: '待付小數', amount: 100.5, status: 'approved', wantDate: '2026-12-10', paymentType: 'vendor' });
  saveData();
}, Q);
await nav(page, 'payable');
const all = await page.evaluate(() => ['py-stat-pending-amt', 'py-stat-approved-amt', 'py-stat-paid-amt', 'py-stat-total-amt'].map(id => document.getElementById(id).textContent));
check('全部個案：四張卡片都沒有小數點', all.every(t => /^\$[\d,]+$/.test(t)), all);
const one = await page.evaluate(Q => { const sel = document.getElementById('py-filter-case'); sel.value = Q; sel.dispatchEvent(new Event('change')); renderPayable(); return { paid: document.getElementById('py-stat-paid-amt').textContent, total: document.getElementById('py-stat-total-amt').textContent, approved: document.getElementById('py-stat-approved-amt').textContent }; }, Q);
check('只看這案：已付 156,623.25 顯示 $156,623，待付 100.5 顯示 $101', one.paid === '$156,623' && one.total === '$156,623' && one.approved === '$101', one);
const data = await page.evaluate(Q => PAYABLES.filter(p => p.case === Q).map(p => p.amount), Q);
check('資料不改：每筆金額仍是原本的小數', JSON.stringify(data) === JSON.stringify([63409.5, 4257.75, 9586.5, 79369.5, 100.5]), data);
await ctx.close();
const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
