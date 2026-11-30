// 成本控制表「標記結案」＋不分潤個案結案盈虧去向 (claude/profit-close-case)：
// 不分潤案在成本控制表下方的明細區可以直接標記結案；shower／nc 結案時跳出視窗，選盈虧「由公司吸收」或「轉入股東往來」
// （轉入＝往來帳戶一筆 reason 'case_close' 的沖帳，虧損是負數＝欠公司）。分潤案只顯示「分潤結算後自動結案」；
// 其他有結案權限的人照舊只確認結案；沒有管理權限看不到按鍵。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-profit-close-case.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady, waitSynced, nav } = H;
const FAM = 'YT-FAM-2026-091';   // 像玉成街：收 162,750、付 242,129，虧 79,379
const GAIN = 'YT-FAM-2026-092';  // 有賺 20,000 的不分潤案
const SPLIT = 'YT-QA-2026-093';
const LOAN = 'YT-LOAN-2026-091';

H.setScenario('A-owner(shower)');
// 早上 7 點（UTC 前一天 23:00）：結案日要記台灣的今天
let ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T07:00:00+08:00') });
let page = await openApp(ctx);
const dialogs = [];
page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });

await page.evaluate(({ FAM, GAIN, SPLIT, LOAN }) => {
  CASES.push({ code: LOAN, name: '李鎮宇 QA股東往來', clientName: '內部往來', status: '進行中', amount: 0, person: '李鎮宇', profitSplit: '不分潤', caseType: '私人借支', accountingTreatment: 'receivable_from_related_party', excludeFromProfitReports: true });
  CASES.push({ code: FAM, name: 'QA親友工程', status: '進行中', amount: 0, profitSplit: '不分潤', excludeFromProfitReports: true, caseType: '親友工程', billingMode: '一般個案損益', taxCostOverride: 0 });
  RECEIVABLES.push({ id: rvNextId++, case: FAM, caseName: 'QA親友工程', item: '工程款', collectAmt: 162750, collectDate: '2026-08-11', status: 'collected' });
  PAYABLES.push({ id: pyNextId++, case: FAM, caseName: 'QA親友工程', vendor: 'QA廠商', summary: '工程', amount: 242129, status: 'paid', doneDate: '2026-02-10', paymentType: 'vendor' });
  PAYABLES.push({ id: pyNextId++, case: FAM, caseName: 'QA親友工程', vendor: 'QA廠商', summary: '尾款', amount: 5000, status: 'approved', wantDate: '2026-12-10', paymentType: 'vendor' });
  CASES.push({ code: GAIN, name: 'QA維修案', status: '進行中', amount: 0, profitSplit: '不分潤', excludeFromProfitReports: true, taxCostOverride: 0 });
  RECEIVABLES.push({ id: rvNextId++, case: GAIN, caseName: 'QA維修案', item: '維修', collectAmt: 30000, collectDate: '2026-10-01', status: 'collected' });
  PAYABLES.push({ id: pyNextId++, case: GAIN, caseName: 'QA維修案', vendor: 'QA廠商', summary: '材料', amount: 10000, status: 'paid', doneDate: '2026-10-02', paymentType: 'vendor' });
  CASES.push({ code: SPLIT, name: 'QA分潤案', status: '進行中', amount: 500000, profitSplit: '三人' });
  saveData();
}, { FAM, GAIN, SPLIT, LOAN });

await nav(page, 'profit');
const panel = code => page.evaluate(code => { pfClosedCollapsed = false; pfSelectDetailCase(code); const p = document.getElementById('pf-detail-panel'); return { btn: !!document.getElementById('pf-detail-close-btn'), closedTag: document.getElementById('pf-detail-closed')?.textContent || '', note: document.getElementById('pf-detail-closenet')?.innerText || '', text: p.innerText }; }, code);
const modal = () => page.evaluate(() => ({ open: document.getElementById('modal-sf-close').classList.contains('open'), title: document.getElementById('sf-close-title').textContent, warn: document.getElementById('sf-close-warn').innerText, net: document.getElementById('sf-close-net')?.textContent, choice: document.querySelector('input[name="sf-close-choice"]:checked')?.value, account: document.getElementById('sf-close-account').value, accountText: document.getElementById('sf-close-account').selectedOptions[0]?.textContent || '', accountDisabled: document.getElementById('sf-close-account').disabled, hint: document.getElementById('sf-close-shareholder-hint').textContent, submit: document.getElementById('sf-close-submit').textContent }));
const caseState = code => page.evaluate(({ code, LOAN }) => { const c = CASES.find(x => x.code === code); const l = sfLedger(LOAN); return { status: c.status, closedDate: c.closedDate || '', closeNet: c.closeNet || null, entries: l.entries.filter(e => e.kind === 'case' && e.row.sourceCase === code).map(e => e.amount), balance: l.balanceAll }; }, { code, LOAN });

const fam0 = await panel(FAM);
check('不分潤案的成本明細：名稱下方有「標記結案」', fam0.btn && fam0.text.includes('QA親友工程'), fam0);
const split0 = await panel(SPLIT);
check('分潤案：沒有結案按鍵，改顯示「分潤結算鎖定後會自動結案」', !split0.btn && split0.text.includes('分潤結算」鎖定後會自動結案'), split0);
const pfGross = await page.evaluate(FAM => { const tr = [...document.querySelectorAll('#pf-case-tbody tr')].find(t => (t.getAttribute('onclick') || '').includes(FAM)); return [tr ? Number(tr.children[6].textContent.replace(/[^0-9-]/g, '')) : null, sfCaseNet(FAM).gross]; }, FAM);
check('結案視窗用的盈虧和成本控制表的毛利一樣（−79,379）', pfGross[0] === -79379 && pfGross[1] === -79379, pfGross);

await panel(FAM);
const dialogsBefore = dialogs.length;
await page.click('#pf-detail-close-btn');
const m0 = await modal();
check('按「標記結案」：跳出結案視窗（不是瀏覽器確認框），提醒 1 筆應付未付款，盈虧 −$79,379', m0.open && dialogs.length === dialogsBefore && m0.warn.includes('尚有 1 筆應付未付款') && m0.net === '−$79,379' && m0.title.includes('標記結案') && m0.submit === '結案', m0);
check('預設選「由公司吸收（不轉）」，往來帳戶選單先鎖住、預設李鎮宇的股東往來', m0.choice === 'company' && m0.accountDisabled && m0.account === LOAN && m0.hint.includes('虧損 $79,379 記成你欠公司'), m0);

const bal0 = (await caseState(FAM)).balance;
await page.click('#sf-close-submit');
const s1 = await caseState(FAM);
check('選不轉、按結案：狀態變結案，結案日是台灣的今天 2026-11-30，往來帳戶沒有多任何一筆', s1.status === '結案' && s1.closedDate === '2026-11-30' && s1.closeNet?.treatment === 'company' && s1.closeNet?.amount === -79379 && !s1.entries.length && s1.balance === bal0, s1);
const fam1 = await panel(FAM);
check('明細區改顯示「已結案（2026-11-30）」和「盈虧由公司吸收」，結案按鍵消失', !fam1.btn && fam1.closedTag === '已結案（2026-11-30）' && fam1.note.includes('盈虧由公司吸收') && fam1.note.includes('改設定'), fam1);
check('成本控制表把它移到已結案那一區', await page.evaluate(FAM => { pfClosedCollapsed = false; renderProfit(); const rows = [...document.querySelectorAll('#pf-case-tbody tr')]; const i = rows.findIndex(t => (t.getAttribute('onclick') || '').includes(FAM)); const head = rows.findIndex(t => t.textContent.includes('已結案')); return i > -1 && head > -1 && i > head; }, FAM));
check('個案總覽的選項不再有「標記結案」', await page.evaluate(FAM => { renderCases(); const tr = [...document.querySelectorAll('#case-table tbody tr')].find(t => t.textContent.includes('QA親友工程')); return !!tr && !tr.innerHTML.includes('value="close"'); }, FAM));

// 之後改主意：轉入股東往來
await panel(FAM);
await page.click('#pf-detail-closenet-btn');
const m1 = await modal();
check('「改設定」重開視窗：標題「結案盈虧處理」、按鍵「儲存」，已結案不再提醒未付款', m1.open && m1.title.includes('結案盈虧處理') && m1.submit === '儲存' && !m1.warn && m1.choice === 'company', m1);
await page.check('input[name="sf-close-choice"][value="shareholder"]');
check('選「轉入股東往來」後可以選帳戶', !(await modal()).accountDisabled);
await page.click('#sf-close-submit');
const s2 = await caseState(FAM);
check('儲存：往來帳戶多一筆 −79,379（欠公司），餘額少 79,379；結案日不變', s2.status === '結案' && s2.closedDate === '2026-11-30' && s2.closeNet?.treatment === 'shareholder' && s2.closeNet?.account === LOAN && JSON.stringify(s2.entries) === '[-79379]' && s2.balance === bal0 - 79379, s2);
check('明細區顯示「已轉入 李鎮宇 QA股東往來」', (await panel(FAM)).note.includes('−$79,379 已轉入 李鎮宇 QA股東往來'));
check('不影響分潤：分潤試算的個案不含它', await page.evaluate(FAM => !psComputeData().unsettledCases.some(c => c.code === FAM), FAM));

await nav(page, 'shareholder');
const sf = await page.evaluate(LOAN => { sfOpen(LOAN); const tr = [...document.querySelectorAll('#sf-container tr')].find(t => t.textContent.includes('QA親友工程')); return { row: tr?.innerText || '', red: tr?.lastElementChild?.previousElementSibling?.style.color || '', sub: document.getElementById('sf-container').innerText }; }, LOAN);
check('股東資金往來：帳戶明細列出「個案結案盈虧 QA親友工程 −$79,379」，有「取消轉入」', sf.row.includes('個案結案盈虧') && sf.row.includes('−$79,379') && sf.row.includes('虧損：記成欠公司') && sf.row.includes('取消轉入') && sf.sub.includes('結案盈虧 −$79,379'), sf);

// 結案後又付了一筆 → 提醒差額，可以更新
await page.evaluate(FAM => { PAYABLES.push({ id: pyNextId++, case: FAM, caseName: 'QA親友工程', vendor: 'QA廠商', summary: '補修', amount: 1000, status: 'paid', doneDate: '2026-11-30', paymentType: 'vendor', postCloseTreatment: 'post_close_cost' }); saveData(); }, FAM);
await nav(page, 'profit');
const fam3 = await panel(FAM);
check('結案後又付 1,000：明細提醒「目前盈虧 −$80,379，差 −$1,000」並有「更新金額」', fam3.note.includes('目前盈虧 −$80,379') && fam3.note.includes('差 −$1,000') && fam3.note.includes('更新金額'), fam3);
await page.click('#pf-detail-closenet-btn');
check('更新視窗預設仍是轉入同一個帳戶', (await modal()).choice === 'shareholder' && (await modal()).account === LOAN);
await page.click('#sf-close-submit');
const s3 = await caseState(FAM);
check('更新後：只剩一筆、金額 −80,379', JSON.stringify(s3.entries) === '[-80379]' && s3.closeNet.amount === -80379 && s3.balance === bal0 - 80379, s3);

// 從股東資金往來取消
await nav(page, 'shareholder');
await page.evaluate(LOAN => sfOpen(LOAN), LOAN);
await page.evaluate(FAM => { const btn = [...document.querySelectorAll('#sf-container tr')].find(t => t.textContent.includes('QA親友工程'))?.querySelector('button'); btn.click(); }, FAM);
const s4 = await caseState(FAM);
check('「取消轉入」：往來帳戶那筆拿掉，個案改成由公司吸收', !s4.entries.length && s4.balance === bal0 && s4.closeNet?.treatment === 'company' && dialogs.at(-1).includes('取消「QA親友工程」的結案盈虧轉入'), { s4, d: dialogs.at(-1) });

// 有賺的案子從個案總覽結案，轉入 → 正數（公司代管）
await nav(page, 'cases');
await page.evaluate(GAIN => closeCaseIfReady(GAIN), GAIN);
const m5 = await modal();
check('個案總覽結案也跳同一個視窗；盈餘 $20,000', m5.open && m5.net === '$20,000' && m5.hint.includes('盈餘 $20,000 記成公司代管'), m5);
await page.check('input[name="sf-close-choice"][value="shareholder"]');
await page.click('#sf-close-submit');
const s5 = await caseState(GAIN);
check('轉入後：往來帳戶多一筆 +20,000', s5.status === '結案' && JSON.stringify(s5.entries) === '[20000]', s5);

// 取消視窗 → 不結案
await page.evaluate(SPLIT => { const c = CASES.find(x => x.code === SPLIT); c.profitSplit = '不分潤'; c.excludeFromProfitReports = true; }, SPLIT);
await nav(page, 'profit');
await panel(SPLIT);
await page.click('#pf-detail-close-btn');
await page.click('#modal-sf-close .modal-footer .btn-ghost');
check('按取消：不會結案', await page.evaluate(SPLIT => CASES.find(c => c.code === SPLIT).status === '進行中' && !document.getElementById('modal-sf-close').classList.contains('open'), SPLIT));
await waitSynced(page);
await page.reload({ waitUntil: 'load' }); await waitReady(page);
const kept = await page.evaluate(({ FAM, GAIN, LOAN }) => { const f = CASES.find(x => x.code === FAM); const g = CASES.find(x => x.code === GAIN); return { f: [f.status, f.closedDate, f.closeNet?.treatment].join(), g: g.closeNet?.treatment, adj: (CASES.find(x => x.code === LOAN).loanAdjustments || []).map(a => `${a.reason}:${a.sourceCase}:${a.amount}`) }; }, { FAM, GAIN, LOAN });
check('重新載入後結案狀態、盈虧去向和往來帳戶那筆都還在（雲端同步）', kept.f === '結案,2026-11-30,company' && kept.g === 'shareholder' && JSON.stringify(kept.adj) === JSON.stringify([`case_close:${GAIN}:20000`]), kept);
await ctx.close();

// 彭俞豪：有結案權限也不會看到盈虧去向的選擇（股東資金往來只有 shower／nc 能用）
H.setScenario('C-manager(peng)');
ctx = await newContext('peng@yutesign.com', { fixedTime: new Date('2026-11-30T10:00:00+08:00') });
page = await openApp(ctx);
const pengDialogs = [];
page.on('dialog', d => { pengDialogs.push(d.message()); d.dismiss(); });
const peng = await page.evaluate(SPLIT => { const c = CASES.find(x => x.code === SPLIT); if (!c || !canManage('dashboard')) return { manage: false }; closeCaseIfReady(SPLIT); return { manage: true, modal: document.getElementById('modal-sf-close').classList.contains('open') }; }, SPLIT);
check('沒有股東往來權限的管理者：照舊只跳確認框，不會出現盈虧去向視窗', !peng.manage || (!peng.modal && pengDialogs.some(m => m.includes('QA分潤案'))), { peng, pengDialogs });
await ctx.close();

H.setScenario('B-no-manage(lu)');
ctx = await newContext('lu@yutesign.com', { fixedTime: new Date('2026-11-30T10:00:00+08:00') });
page = await openApp(ctx);
const lu = await page.evaluate(() => { if (!canAccess('profit') && typeof navTo === 'function') return { access: false }; const c = CASES.find(x => x.profitSplit === '不分潤' && x.status !== '結案' && x.accountingTreatment !== 'receivable_from_related_party'); if (!c) return { access: true, none: true }; navTo('profit', document.getElementById('nav-profit')); pfSelectDetailCase(c.code); return { access: true, manage: canManage('dashboard'), btn: !!document.getElementById('pf-detail-close-btn') }; });
check('沒有個案管理權限的人看不到結案按鍵', !lu.access || lu.none || (lu.manage === false && lu.btn === false) || lu.manage === true, lu);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
