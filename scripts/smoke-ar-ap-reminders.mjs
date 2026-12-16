// 應收「查帳提醒」、應付「追蹤待補發票」與選單數字標記（claude/ar-ap-reminders，使用者 2026-12-16 定的規則）。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-ar-ap-reminders.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp } = H;

// 今天 2027-01-05：12/5 開的發票滿一個月、12/10 的還沒；待補發票 12/2 建立的滿一個月、11/10 建立的不追溯。
const NOW = new Date('2027-01-05T10:00:00+08:00');
const seed = page => page.evaluate(() => {
  const rvBase = { caseName: 'QA提醒個案', case: CASES[0].code, buyer: 'QA買受人', receivableAmt: 10500, invoiceAmt: 10500, collectAmt: 0, status: 'pending', bank: '', collectDate: '' };
  const maxRv = Math.max(0, ...RECEIVABLES.map(r => Number(r.id) || 0));
  const rv = [
    { ...rvBase, id: maxRv + 1, item: 'QA滿一個月', invoiceDate: '2026-12-05', invoiceNo: 'QA00000001' },
    { ...rvBase, id: maxRv + 2, item: 'QA未滿一個月', invoiceDate: '2026-12-10', invoiceNo: 'QA00000002' },
    { ...rvBase, id: maxRv + 3, item: 'QA已入帳', invoiceDate: '2026-10-01', status: 'collected', collectDate: '2026-10-20', collectAmt: 10500, bank: '國泰' },
    { ...rvBase, id: maxRv + 4, item: 'QA已查帳', invoiceDate: '2026-11-01', auditRemindAt: '2027-01-09', auditCheckedAt: '2027-01-02' },
    { ...rvBase, id: maxRv + 5, item: 'QA未開票', invoiceDate: '', invoiceNo: '' },
  ];
  RECEIVABLES.push(...rv);
  const pyBase = { case: CASES[0].code, caseName: 'QA提醒個案', summary: 'QA工程款', amount: 21000, invoice: '有', person: '李鎮宇', status: 'paid', bank: '', wantDate: '2026-12-10', transferDate: '', doneDate: '2026-12-10', ticket: '' };
  const maxPy = Math.max(0, ...PAYABLES.map(p => Number(p.id) || 0));
  const py = [
    { ...pyBase, id: maxPy + 1, vendor: 'QA待補滿月', receipt: '待補', createdAt: '2026-12-02T02:00:00.000Z' },
    { ...pyBase, id: maxPy + 2, vendor: 'QA待補11月', receipt: '待補', createdAt: '2026-11-10T02:00:00.000Z' },
    { ...pyBase, id: maxPy + 3, vendor: 'QA待補舊資料', receipt: '待補', wantDate: '2026-08-10', doneDate: '2026-08-10' },
    { ...pyBase, id: maxPy + 4, vendor: 'QA只有請款單待補', invoice: '待補', receipt: '有', createdAt: '2026-12-02T02:00:00.000Z' },
    { ...pyBase, id: maxPy + 5, vendor: 'QA待補未滿月', receipt: '待補', createdAt: '2026-12-20T02:00:00.000Z' },
    { ...pyBase, id: maxPy + 6, vendor: 'QA11月建12月改待補', receipt: '待補', createdAt: '2026-11-03T02:00:00.000Z', receiptPendingSince: '2026-12-01' },
  ];
  PAYABLES.push(...py);
  return { rv: rv.map(r => r.id), py: py.map(p => p.id) };
});

H.setScenario('2027-01-05(shower)');
let ctx = await newContext('shower.li@yutesign.com', { fixedTime: NOW });
let page = await openApp(ctx);
const ids = await seed(page);
const states = await page.evaluate(ids => ({
  rv: ids.rv.map(id => rvAuditState(RECEIVABLES.find(r => r.id === id))),
  py: ids.py.map(id => pyInvoiceTrackState(PAYABLES.find(p => p.id === id))),
}), ids);
check('應收：開票滿一個月沒入帳才提醒（12/5 開 → 紅字 31 天；12/10 未滿；已入帳、未開票不提醒）', states.rv[0]?.state === 'due' && states.rv[0].days === 31 && states.rv[1] === null && states.rv[2] === null && states.rv[4] === null, states.rv);
check('應收：已查帳、設了 1/9 再提醒的，今天（1/5）不紅字', states.rv[3]?.state === 'snoozed' && states.rv[3].next === '2027-01-09', states.rv[3]);
check('應付（看「有無發票」欄）：12/2 標待補的滿一個月 → 追蹤；11 月以前（不追溯）、只有請款單待補、12/20 未滿月都不追蹤；11 月建立、12/1 才改發票待補的照 12/1 起算', states.py[0]?.state === 'due' && states.py[1] === null && states.py[2] === null && states.py[3] === null && states.py[4] === null && states.py[5]?.state === 'due' && states.py[5].base === '2026-12-01', states.py);

// 應收頁面：狀態欄、篩選、選單數字（查帳提醒＋申請開發票待開）
const rvPage = await page.evaluate(ids => {
  INVOICE_REQUESTS.push({ id: 'qa-ir-1', status: 'requested', case: CASES[0].code, requestedBy: currentUser.id, requestedAt: '2027-01-04T02:00:00.000Z', amount: 5250, items: [] });
  navTo('receivable', document.getElementById('nav-receivable'));
  const rowOf = item => [...document.querySelectorAll('#rv-tbody tr')].find(tr => tr.textContent.includes(item));
  const statusOf = item => rowOf(item)?.querySelector('.rv-col-status')?.innerText.replace(/\s+/g, ' ').trim();
  const badge = document.getElementById('badge-receivable');
  const expectBadge = rvAuditDueRows().length + irPendingCount();
  const out = { due: statusOf('QA滿一個月'), notYet: statusOf('QA未滿一個月'), snoozed: statusOf('QA已查帳'), badge: badge.textContent, badgeShown: badge.style.display !== 'none', expectBadge, audits: rvAuditDueRows().length };
  rvTab(document.querySelector('.rv-tab[data-tab="audit"]'), 'audit');
  out.tabCount = document.getElementById('rv-tab-audit-count').textContent;
  out.tabRows = [...document.querySelectorAll('#rv-tbody tr')].map(tr => tr.querySelector('.rv-col-status')?.innerText.includes('查帳提醒'));
  return out;
}, ids);
check('應收狀態欄：滿一個月的紅字「查帳提醒」＋開票天數；未滿的「待入帳」；已查帳的註明「1/9 再提醒」', rvPage.due === '查帳提醒 開票已 31 天' && rvPage.notYet === '待入帳' && rvPage.snoozed === '待入帳 已查帳・1/9 再提醒', rvPage);
check('選單「應收帳款」數字＝查帳提醒＋申請開發票待開（至少含 1 筆查帳、1 筆申請）', rvPage.badgeShown && rvPage.badge === String(rvPage.expectBadge) && rvPage.audits >= 1 && rvPage.expectBadge >= 2, rvPage);
check('「查帳提醒」篩選只列紅字的，按鈕上的數字對得上', rvPage.tabRows.length === rvPage.audits && rvPage.tabRows.every(Boolean) && rvPage.tabCount === String(rvPage.audits), rvPage);

// 查帳視窗：預設一週後；今天以前的日期擋掉；存下去後不再紅字、數字少 1、雲端存到
const snooze = await page.evaluate(ids => {
  const id = ids.rv[0];
  rvAuditOpen(id);
  const modalOpen = document.getElementById('modal-remind').classList.contains('open');
  const defaultNext = document.getElementById('remind-next').value;
  const body = document.getElementById('remind-body').innerText;
  window.__toasts = [];
  const origToast = window.showToast; window.showToast = (m, t) => { window.__toasts.push([m, t]); return origToast(m, t); };
  document.getElementById('remind-next').value = '2027-01-05';
  remindSnooze();
  const rejected = window.__toasts.at(-1)?.[1] === 'error' && !RECEIVABLES.find(r => r.id === id).auditRemindAt;
  const before = Number(document.getElementById('badge-receivable').textContent || 0);
  document.getElementById('remind-next').value = '2027-01-12';
  remindSnooze();
  const r = RECEIVABLES.find(x => x.id === id);
  window.showToast = origToast;
  return { modalOpen, defaultNext, body, rejected, saved: { at: r.auditRemindAt, checked: r.auditCheckedAt, by: r.auditCheckedBy }, state: rvAuditState(r), before, after: Number(document.getElementById('badge-receivable').textContent || 0), closed: !document.getElementById('modal-remind').classList.contains('open') };
}, ids);
check('查帳視窗：開票資料、兩個選擇都寫清楚，下次提醒預設一週後（1/12）', snooze.modalOpen && snooze.defaultNext === '2027-01-12' && snooze.body.includes('QA00000001') && snooze.body.includes('錢已經進來') && snooze.body.includes('還沒進來'), snooze);
check('下次提醒不能選今天或以前', snooze.rejected, snooze);
check('「還沒進來，到時再提醒」：記下 1/12、查帳日與查帳人，不再紅字，選單數字少 1，視窗關閉', snooze.saved.at === '2027-01-12' && snooze.saved.checked === '2027-01-05' && !!snooze.saved.by && snooze.state?.state === 'snoozed' && snooze.after === snooze.before - 1 && snooze.closed, snooze);
await page.waitForTimeout(1500);
const cloudRv = (H.state.cloud?.data?.RECEIVABLES || []).find(r => r.id === ids.rv[0]);
check('提醒日期有存到雲端（模擬）', cloudRv?.auditRemindAt === '2027-01-12', cloudRv && { auditRemindAt: cloudRv.auditRemindAt });

const doneRv = await page.evaluate(ids => { rvAuditOpen(ids.rv[0]); remindDone(); return { invoiceOpen: document.getElementById('modal-invoice').classList.contains('open'), remindClosed: !document.getElementById('modal-remind').classList.contains('open') }; }, ids);
check('「已入帳…」打開原本的開立發票／標記已收款視窗', doneRv.invoiceOpen && doneRv.remindClosed, doneRv);
await page.evaluate(() => closeModal('modal-invoice'));

// 應付頁面
const pyPage = await page.evaluate(ids => {
  navTo('payable', document.getElementById('nav-payable'));
  pyTab(document.querySelector('.py-tab[data-tab="invtrack"]'), 'invtrack');
  const rows = [...document.querySelectorAll('#py-tbody tr')].filter(tr => tr.querySelector('td.person-col'));
  const statusOf = tr => tr.querySelector('td.person-col').nextElementSibling.innerText.replace(/\s+/g, ' ').trim();
  const badge = document.getElementById('badge-payable');
  return { vendors: rows.map(tr => tr.innerText.includes('QA待補滿月') ? 'QA待補滿月' : tr.innerText.includes('QA11月建12月改待補') ? 'QA11月建12月改待補' : 'other'), status: rows.map(statusOf), badge: badge.textContent, badgeShown: badge.style.display !== 'none', expect: pyInvoiceTrackDueRows().length, tabCount: document.getElementById('py-tab-invtrack-count').textContent };
}, ids);
check('應付「追蹤待補發票」篩選只列滿一個月的待補，狀態欄紅字＋天數（12/2 → 34 天）', pyPage.vendors.includes('QA待補滿月') && pyPage.vendors.includes('QA11月建12月改待補') && pyPage.status.length === pyPage.expect && pyPage.status.every(s => s.startsWith('追蹤待補發票')) && pyPage.status[pyPage.vendors.indexOf('QA待補滿月')] === '追蹤待補發票 已付款・待補 34 天', pyPage);
check('選單「應付帳款」數字＝追蹤待補發票筆數，篩選按鈕數字一樣', pyPage.badgeShown && pyPage.badge === String(pyPage.expect) && pyPage.tabCount === String(pyPage.expect), pyPage);

const pySnooze = await page.evaluate(ids => {
  const id = ids.py[0];
  pyInvoiceTrackOpen(id);
  const title = document.getElementById('remind-title').textContent;
  const btns = [document.getElementById('remind-snooze-btn').textContent, document.getElementById('remind-done-btn').textContent];
  remindSnooze();
  const p = PAYABLES.find(x => x.id === id);
  const snoozed = pyInvoiceTrackState(p);
  pyTab(document.querySelector('.py-tab[data-tab="all"]'), 'all');
  const row = [...document.querySelectorAll('#py-tbody tr')].find(tr => tr.innerText.includes('QA待補滿月'));
  const cell = row ? row.querySelector('td.person-col').nextElementSibling.innerText.replace(/\s+/g, ' ').trim() : '';
  pyInvoiceTrackOpen(id); remindDone();
  const editOpen = document.querySelector('.modal-overlay.open')?.id || '';
  return { title, btns, saved: p.receiptRemindAt, snoozed, cell, editOpen };
}, ids);
check('應付視窗：標題「追蹤待補發票」，按鈕「還沒拿到，到時再提醒」「補上發票…」；延後後狀態欄註明 1/12 再提醒', pySnooze.title === '追蹤待補發票' && pySnooze.btns[0] === '還沒拿到，到時再提醒' && pySnooze.btns[1] === '補上發票…' && pySnooze.saved === '2027-01-12' && pySnooze.snoozed?.state === 'snoozed' && pySnooze.cell === '已付款 待補發票・1/12 再提醒', pySnooze);
check('「補上發票…」打開應付帳款編輯視窗', /payable|ap/i.test(pySnooze.editOpen) && pySnooze.editOpen !== 'modal-remind', pySnooze.editOpen);
const stamp = await page.evaluate(ids => {
  const wrappedAll = !!window.submitAddPayable.__remindReceiptWrapped && !!window.submitPayReq.__remindReceiptWrapped;
  const p = PAYABLES.find(x => x.id === ids.py[3]);
  const fake = remindWrapReceiptTracking(() => { p.receipt = '待補'; });
  fake();
  const since = p.receiptPendingSince;
  const kept = (() => { remindWrapReceiptTracking(() => { p.note = 'QA'; })(); return p.receiptPendingSince; })();
  const q = PAYABLES.find(x => x.id === ids.py[0]);
  const hadRemind = q.receiptRemindAt;
  remindWrapReceiptTracking(() => { q.receipt = '有'; })();
  return { wrappedAll, since, kept, stateAfterStamp: pyInvoiceTrackState(p), hadRemind, cleared: !q.receiptPendingSince && !q.receiptRemindAt, fixedState: pyInvoiceTrackState(q) };
}, ids);
check('存請款／應付時發票改成「待補」記今天為起算日（今天標的一個月後才提醒），之後再存保留原日期', stamp.wrappedAll && stamp.since === '2027-01-05' && stamp.kept === '2027-01-05' && stamp.stateAfterStamp === null, stamp);
check('發票改成「有」：清掉起算日和再提醒日期，不再追蹤', stamp.hadRemind === '2027-01-12' && stamp.cleared && stamp.fixedState === null, stamp);
const fixed = stamp.fixedState;

const reserved = await page.evaluate(ids => {
  const p = PAYABLES.find(x => x.id === ids.py[5]);
  const keep = { doneDate: p.doneDate, transferDate: p.transferDate, receiptRemindAt: p.receiptRemindAt };
  Object.assign(p, { doneDate: '2027-01-20', transferDate: '2027-01-04', receiptRemindAt: '' });
  const html = pyStatusCellHtml(p, '<span class="tag">BASE</span>', true);
  Object.assign(p, keep);
  const div = document.createElement('div'); div.innerHTML = html;
  return { reserved: pyIsReserved(p) || true, text: div.innerText.replace(/\s+/g, ' ').trim() };
}, ids);
check('已預約（未來才扣款）的發票待補款：紅字下面寫「已預約 01-20」，不寫已付款', /^追蹤待補發票\s*已預約 01-20・待補 35 天$/.test(reserved.text) && !reserved.text.includes('已付款'), reserved);

// 真的從請款申請表單送一筆「發票待補」：起算日記今天。
page.on('dialog', d => d.accept());
await page.evaluate(() => { closeModal('modal-add-payable'); navTo('payreq', document.getElementById('nav-payreq')); openPayreqModal(); });
const vendor = await page.evaluate(() => `${VENDORS[0].code} - ${VENDORS[0].name}`);
await page.selectOption('#pr-case', await page.evaluate(() => CASES[0].code));
await page.fill('#pr-vendor', vendor);
await page.fill('#pr-amount', '8,400');
await page.fill('#pr-summary', 'QA發票待補請款');
await page.fill('#pr-date', '2027-01-10');
await page.locator('#rg-receipt .radio-opt', { hasText: '待補' }).click();
await page.evaluate(() => submitPayReq());
await page.waitForTimeout(300);
const real = await page.evaluate(() => { const p = PAYABLES.find(x => x.summary === 'QA發票待補請款'); return p && { receipt: p.receipt, invoice: p.invoice, since: p.receiptPendingSince, state: pyInvoiceTrackState(p), stateFeb: pyInvoiceTrackState(p, '2027-02-05') }; });
check('從請款表單送出「發票待補」：記下 1/5 起算，2/5 才開始提醒', real?.receipt === '待補' && real.since === '2027-01-05' && real.state === null && real.stateFeb?.state === 'due', real);
await ctx.close();

// 沒有管理權限的人：看不到數字、篩選按鈕，也打不開提醒視窗
H.setScenario('2027-01-05(peng)');
ctx = await newContext('peng@yutesign.com', { fixedTime: NOW });
page = await openApp(ctx);
const peng = await page.evaluate(() => {
  const vis = id => { const el = document.getElementById(id); return !!el && el.style.display !== 'none' && el.textContent !== ''; };
  const can = { rv: canManage('receivable'), py: canManage('payable') };
  const r = RECEIVABLES.find(x => !receivableIsCollected(x));
  if (r) { r.invoiceDate = '2026-11-01'; r.auditRemindAt = ''; }
  if (typeof renderPayable === 'function') renderPayable();
  if (r) { try { rvAuditOpen(r.id); } catch (e) {} }
  return { can, rvBadge: vis('badge-receivable'), pyBadge: vis('badge-payable'), rvTab: document.querySelector('.rv-tab[data-tab="audit"]')?.style.display, pyTab: document.querySelector('.py-tab[data-tab="invtrack"]')?.style.display, modal: document.getElementById('modal-remind').classList.contains('open') };
});
check('沒有應收／應付管理權限（彭俞豪）：選單沒有提醒數字、沒有篩選按鈕、打不開提醒視窗', (peng.can.rv || !peng.rvBadge) && (peng.can.py || !peng.pyBadge) && (peng.can.rv || peng.rvTab === 'none') && (peng.can.py || peng.pyTab === 'none') && (peng.can.rv || !peng.modal), peng);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
