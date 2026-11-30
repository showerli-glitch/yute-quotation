// 資金試算：Codex 檢查後的修正 (claude/cash-review-fixes)：
// 1. 跨年營業稅：去年 11–12 月那期要到今年 1/15 才申報，1/1 起不能提早消失。
// 2. 本期結算日固定當天（存的是現在算出來的數字）。
// 3. 金額輸入：「30萬」看不懂、空白都擋下來，不再存成 30／0；借款等不能是負數。
// 4. 今日可動用＝銀行餘額 − 還沒付的 − 安全水位（不算還沒收的）。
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

// 4. 今日可動用
const today = await page.evaluate(() => {
  cashRender();
  const r = cashCompute();
  const bank = r.lines.filter(l => l.group === '銀行帳戶').reduce((t, l) => t + l.amount, 0);
  const card = [...document.querySelectorAll('#cash-container .kpi-card')].find(c => c.querySelector('.kpi-label')?.textContent === '今日可動用');
  return { shown: card?.querySelector('.kpi-val')?.textContent, exp: cashMoney(bank - r.liabilities - r.safety), sub: card?.querySelector('.kpi-sub')?.textContent || '', notUsesReceivable: r.assets !== bank };
});
check('多一張「今日可動用」＝銀行餘額 − 還沒付的 − 安全水位（不算還沒收的）', today.shown === today.exp && today.sub.includes('只看銀行') && today.sub.includes('不算還沒收的'), today);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
