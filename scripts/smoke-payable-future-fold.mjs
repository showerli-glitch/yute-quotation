// 應付列表：下個月（含）以後的帳預設收折成一行合計，點了才展開 (claude/payable-future-fold)。
// 股東往來的期票、ACH 一建就是二、三十期，日期新到舊時全擠在最上面。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-payable-future-fold.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp } = H;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-01T10:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());

await page.evaluate(() => {
  for (let n = 1; n <= 26; n++) {
    const d = new Date(2026, 11 + n - 1, 7);
    const ticket = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-07`;
    PAYABLES.push({ id: pyNextId++, case: '', vendor: 'QA賓士', summary: `QA租金（期票 ${n}/26）`, amount: 69100, status: 'paid', paymentType: 'private_loan', ticket, doneDate: ticket, transferDate: '2026-12-01', wantDate: '2026-12-01', person: '李鎮宇', invoice: '有', receipt: '有' });
  }
  PAYABLES.push({ id: pyNextId++, case: '', vendor: 'QA本月', summary: 'QA', amount: 1000, status: 'approved', paymentType: 'vendor', wantDate: '2026-12-28', person: '李鎮宇', invoice: '有', receipt: '有' });
  navTo('payable', document.getElementById('nav-payable'));
  document.getElementById('py-search').value = 'QA';
  document.getElementById('py-filter-year').value = '';
  document.getElementById('py-sort').value = 'date-desc';
  renderPayable();
});

const view = () => page.evaluate(() => {
  const trs = [...document.querySelectorAll('#py-tbody tr')];
  return { first: trs[0]?.innerText || '', last: trs[trs.length - 1]?.innerText || '', fold: document.getElementById('py-future-fold')?.innerText || '',
    benz: trs.filter(t => t.innerText.includes('QA賓士')).length, month: trs.filter(t => t.innerText.includes('QA本月')).length };
});

const v1 = await view();
check('預設收折：2027-01 以後的 25 期只剩最上面一行合計（12/07 那期跟本月的帳照常顯示）',
  v1.benz === 1 && v1.month === 1 && v1.first.includes('2027-01 以後的帳 25 筆') && v1.fold.includes('$1,727,500') && v1.fold.includes('2027-01-07 ～ 2029-01-07') && v1.fold.includes('點這裡展開'), v1);

await page.click('#py-future-fold');
const v2 = await view();
check('點合計那行：展開 26 期，合計行改成「點這裡收折」', v2.benz === 26 && v2.fold.includes('點這裡收折'), v2);

await page.click('#py-future-fold');
const v3 = await view();
check('再點一次收回去', v3.benz === 1 && v3.fold.includes('點這裡展開'), v3);

const v4 = await page.evaluate(() => { document.getElementById('py-sort').value = 'date-asc'; renderPayable(); const trs = [...document.querySelectorAll('#py-tbody tr')]; return { last: trs[trs.length - 1].id, first: trs[0].innerText }; });
check('日期舊到新：合計行放最下面', v4.last === 'py-future-fold' && !v4.first.includes('以後的帳'), v4);

const v5 = await page.evaluate(() => { document.getElementById('py-sort').value = 'date-desc'; document.getElementById('py-search').value = 'QA賓士'; document.getElementById('py-date-from').value = '2028-01-01'; document.getElementById('py-date-to').value = '2028-12-31'; renderPayable(); const trs = [...document.querySelectorAll('#py-tbody tr')]; return { n: trs.length, text: trs.map(t => t.innerText).join('|') }; });
check('只剩未來的帳時（日期區間 2028 年）：只顯示合計行，不顯示「無資料」', v5.n === 1 && v5.text.includes('以後的帳 12 筆') && !v5.text.includes('無資料'), v5);

const v6 = await page.evaluate(() => ({ s: pyFutureStart('2026-12-01'), n: pyFutureStart('2026-11-30') }));
check('下個月第一天：12 月 → 2027-01-01，11 月 → 2026-12-01', v6.s === '2027-01-01' && v6.n === '2026-12-01', v6);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
