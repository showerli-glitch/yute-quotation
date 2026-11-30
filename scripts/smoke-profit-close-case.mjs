// 成本控制表「標記結案」(claude/profit-close-case)：不分潤案在成本控制表下方的明細區可以直接標記結案，
// 走個案總覽同一個 closeCaseIfReady（同樣的未收／未付提醒）；分潤案只顯示「分潤結算後自動結案」；沒有管理權限看不到按鍵。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-profit-close-case.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady, waitSynced, nav } = H;
const FAM = 'YT-FAM-2026-091';
const SPLIT = 'YT-QA-2026-092';

H.setScenario('A-owner(shower)');
// 早上 7 點（UTC 前一天 23:00）：結案日要記台灣的今天
let ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T07:00:00+08:00') });
let page = await openApp(ctx);
const dialogs = [];
page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });

await page.evaluate(({ FAM, SPLIT }) => {
  CASES.push({ code: FAM, name: 'QA親友工程', status: '進行中', amount: 0, profitSplit: '不分潤', caseType: '不分潤／成本追蹤', billingMode: '一般個案損益' });
  RECEIVABLES.push({ id: rvNextId++, case: FAM, caseName: 'QA親友工程', item: '地板', collectAmt: 147750, collectDate: '2026-08-11', status: 'collected' });
  PAYABLES.push({ id: pyNextId++, case: FAM, caseName: 'QA親友工程', vendor: 'QA廠商', summary: '油漆', amount: 7350, status: 'paid', doneDate: '2026-02-10', paymentType: 'vendor' });
  PAYABLES.push({ id: pyNextId++, case: FAM, caseName: 'QA親友工程', vendor: 'QA廠商', summary: '尾款', amount: 5000, status: 'approved', wantDate: '2026-12-10', paymentType: 'vendor' });
  CASES.push({ code: SPLIT, name: 'QA分潤案', status: '進行中', amount: 500000, profitSplit: '三人' });
  saveData();
}, { FAM, SPLIT });

await nav(page, 'profit');
const panel = code => page.evaluate(code => { pfClosedCollapsed = false; pfSelectDetailCase(code); const p = document.getElementById('pf-detail-panel'); return { btn: !!document.getElementById('pf-detail-close-btn'), closedTag: document.getElementById('pf-detail-closed')?.textContent || '', text: p.innerText }; }, code);

const fam0 = await panel(FAM);
check('不分潤案的成本明細：名稱下方有「標記結案」', fam0.btn && fam0.text.includes('QA親友工程'), fam0);
const split0 = await panel(SPLIT);
check('分潤案：沒有結案按鍵，改顯示「分潤結算鎖定後會自動結案」', !split0.btn && split0.text.includes('分潤結算」鎖定後會自動結案'), split0);

await panel(FAM);
await page.click('#pf-detail-close-btn');
await page.waitForTimeout(300);
const after = await page.evaluate(FAM => { const c = CASES.find(x => x.code === FAM); return { status: c.status, closedDate: c.closedDate }; }, FAM);
check('按下後跳出同樣的提醒（還有 1 筆應付未付款）', dialogs.at(-1)?.includes('尚有 1 筆應付未付款') && dialogs.at(-1)?.includes('仍要標記為結案嗎'), dialogs);
check('確認後：狀態變結案，結案日是台灣的今天 2026-11-30（不是 UTC 的前一天）', after.status === '結案' && after.closedDate === '2026-11-30', after);
const fam1 = await panel(FAM);
check('明細區改顯示「已結案（2026-11-30）」，按鍵消失', !fam1.btn && fam1.closedTag === '已結案（2026-11-30）', fam1);
check('成本控制表把它移到已結案那一區', await page.evaluate(FAM => { pfClosedCollapsed = false; renderProfit(); const rows = [...document.querySelectorAll('#pf-case-tbody tr')]; const i = rows.findIndex(t => (t.getAttribute('onclick') || '').includes(FAM)); const head = rows.findIndex(t => t.textContent.includes('已結案')); return i > -1 && head > -1 && i > head; }, FAM));
check('個案總覽的選項不再有「標記結案」', await page.evaluate(FAM => { renderCases(); const tr = [...document.querySelectorAll('#case-table tbody tr')].find(t => t.textContent.includes('QA親友工程')); return !!tr && !tr.innerHTML.includes('value="close"'); }, FAM));

// 取消提醒對話框 → 不結案
await page.evaluate(SPLIT => { CASES.find(c => c.code === SPLIT).profitSplit = '不分潤'; }, SPLIT);
page.removeAllListeners('dialog');
page.on('dialog', d => d.dismiss());
await panel(SPLIT);
await page.click('#pf-detail-close-btn');
check('按取消：不會結案', await page.evaluate(SPLIT => CASES.find(c => c.code === SPLIT).status === '進行中', SPLIT));
await waitSynced(page);
await page.reload({ waitUntil: 'load' }); await waitReady(page);
check('重新載入後結案狀態與日期還在（雲端同步）', await page.evaluate(FAM => { const c = CASES.find(x => x.code === FAM); return c.status === '結案' && c.closedDate === '2026-11-30'; }, FAM));
await ctx.close();

H.setScenario('B-no-manage(lu)');
ctx = await newContext('lu@yutesign.com', { fixedTime: new Date('2026-11-30T10:00:00+08:00') });
page = await openApp(ctx);
const lu = await page.evaluate(() => { if (!canAccess('profit') && typeof navTo === 'function') return { access: false }; const c = CASES.find(x => x.profitSplit === '不分潤' && x.status !== '結案'); if (!c) return { access: true, none: true }; navTo('profit', document.getElementById('nav-profit')); pfSelectDetailCase(c.code); return { access: true, manage: canManage('dashboard'), btn: !!document.getElementById('pf-detail-close-btn') }; });
check('沒有個案管理權限的人看不到結案按鍵', !lu.access || lu.none || (lu.manage === false && lu.btn === false) || lu.manage === true, lu);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
