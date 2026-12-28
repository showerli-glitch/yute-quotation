// 廠商請款申請「已核准／已付款」：跟應付帳款一樣，下個月（含）以後的帳預設收折成一行合計 (claude/payreq-future-fold)。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-payreq-future-fold.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp } = H;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-01T10:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());

await page.evaluate(() => {
  for (let n = 1; n <= 12; n++) {
    const d = new Date(2026, 11 + n - 1, 25);
    const want = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-25`;
    PAYABLES.push({ id: pyNextId++, case: '', vendor: 'QA和運', summary: `QA車租（期票 ${n}/12）`, amount: 44700, status: 'paid', paymentType: 'private_loan', wantDate: want, doneDate: want, person: '鄭詩褣', invoice: '有', receipt: '有' });
  }
  PAYABLES.push({ id: pyNextId++, case: '', vendor: 'QA本月', summary: 'QA', amount: 1000, status: 'approved', wantDate: '2026-12-30', person: '李鎮宇', invoice: '有', receipt: '有' });
  PAYABLES.push({ id: pyNextId++, case: '', vendor: 'QA待審', summary: 'QA未來待審', amount: 500, status: 'pending', wantDate: '2027-03-01', person: '李鎮宇', invoice: '有', receipt: '有' });
  navTo('payreq', document.getElementById('nav-payreq'));
  document.getElementById('payreq-search').value = 'QA';
  document.getElementById('payreq-sort').value = 'date-desc';
  renderPayreq();
});

const view = () => page.evaluate(() => {
  const trs = [...document.querySelectorAll('#payreq-approved-tbody tr')];
  return { first: trs[0]?.innerText || '', lastId: trs[trs.length - 1]?.id || '', fold: document.getElementById('payreq-future-fold')?.innerText || '',
    hoyun: trs.filter(t => t.innerText.includes('QA和運')).length, month: trs.filter(t => t.innerText.includes('QA本月')).length,
    badge: document.getElementById('payreq-approved-badge').textContent,
    pending: document.getElementById('payreq-pending-tbody').innerText };
});

const v1 = await view();
check('預設收折：2027-01 以後的 11 期只剩最上面一行合計（12/25 那期跟本月的帳照常顯示）',
  v1.hoyun === 1 && v1.month === 1 && v1.first.includes('2027-01 以後的帳 11 筆') && v1.fold.includes('$491,700') && v1.fold.includes('2027-01-25 ～ 2027-11-25') && v1.fold.includes('點這裡展開'), v1);
check('「已核准／已付款」筆數仍算全部（13 筆）', v1.badge === '13 筆', v1.badge);
check('待審核的未來請款不收折，照常顯示', v1.pending.includes('QA未來待審'), v1.pending);

await page.click('#payreq-future-fold');
const v2 = await view();
check('點合計那行：展開 12 期，合計行改成「點這裡收折」', v2.hoyun === 12 && v2.fold.includes('點這裡收折'), v2);

await page.click('#payreq-future-fold');
const v3 = await view();
check('再點一次收回去', v3.hoyun === 1 && v3.fold.includes('點這裡展開'), v3);

const v4 = await page.evaluate(() => { document.getElementById('payreq-sort').value = 'date-asc'; renderPayreq(); const trs = [...document.querySelectorAll('#payreq-approved-tbody tr')]; return { last: trs[trs.length - 1].id, first: trs[0].innerText }; });
check('日期舊到新：合計行放最下面', v4.last === 'payreq-future-fold' && !v4.first.includes('以後的帳'), v4);

const v5 = await page.evaluate(() => { document.getElementById('payreq-sort').value = 'date-desc'; document.getElementById('payreq-search').value = 'QA車租（期票 5/12）'; renderPayreq(); const trs = [...document.querySelectorAll('#payreq-approved-tbody tr')]; return { n: trs.length, text: trs.map(t => t.innerText).join('|') }; });
check('只剩未來的帳時：只顯示合計行，不顯示「尚無已核准記錄」', v5.n === 1 && v5.text.includes('以後的帳 1 筆') && !v5.text.includes('尚無已核准記錄'), v5);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
