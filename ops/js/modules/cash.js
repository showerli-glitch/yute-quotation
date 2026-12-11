// 資金試算（Cash position）。New module, not part of the verbatim split.
//
// 自有資金 = 銀行餘額 ＋ 還沒收的（已開發票未收、財務填的預估還可收）− 還沒付的（借款、支票、應付、稅金、
// 財務填的預估還要付、取消「列入」個案剩下的錢、彭連分潤的總餘額）。使用者 2026-11-30 定的單一算法。
// 可動用金額 = 自有資金 − 安全水位（N 個月公司開銷＋老闆每月領款）。
// Data: CASH_ITEMS (帳戶／借款／租賃／預估未收／其他預留) and CASH_SNAPSHOTS (每期凍結的明細), plus
// CASH_SETTINGS. They join the snapshot and the cloud row merge by wrapping createDataSnapshot /
// applyDataSnapshot at load time (same pattern as invoicerequest.js), so data.js is unchanged.
// Only 李鎮宇 and 鄭詩褣 (shower, nc) can open the page; the data still lives in the shared snapshot.

let CASH_ITEMS = [];
let CASH_SNAPSHOTS = [];
let cashItemNextId = 1;
let cashSnapNextId = 1;
const CASH_DEFAULT_SETTINGS = { reserveMonths: 3, ownerMonthlyDraw: 200000 };
let CASH_SETTINGS = { ...CASH_DEFAULT_SETTINGS };
let cashEditingItemId = null;
// 「登錄本期金額」打了但還沒按「存成本期」的值（項目 id → 文字；date／note 是登錄日與備註）。
// 畫面重畫（按項目設定、新增項目、雲端同步）時用它把已打的數字放回去，存成本期後清空。
let cashDrafts = {};

function cashSetDraft(key, el) {
  cashDrafts[key] = el.value;
  if (el.dataset.saved !== undefined) el.style.borderColor = cashParse(el.value) === Number(el.dataset.saved) ? '' : 'var(--warning)';
}
let cashViewSnapshotId = null;
// 未結算個案的預估（財務填「還可收／還要付」；存成最終總收款／總成本，之後記收付款會自動遞減）。
let CASH_ESTIMATES = [];
let cashEstNextId = 1;
// 舊版有「保守／含預估利潤」兩種明細；2026-11-30 起只剩一種算法，保留變數給舊的呼叫。
let cashLineMode = 'est';

(function cashHookSnapshot() {
  const originalCreate = window.createDataSnapshot;
  window.createDataSnapshot = function () {
    tagCompany(CASH_ITEMS);
    tagCompany(CASH_SNAPSHOTS);
    tagCompany(CASH_ESTIMATES);
    const snapshot = originalCreate.apply(this, arguments);
    snapshot.CASH_ITEMS = CASH_ITEMS;
    snapshot.CASH_SNAPSHOTS = CASH_SNAPSHOTS;
    snapshot.CASH_SETTINGS = CASH_SETTINGS;
    snapshot.cashItemNextId = cashItemNextId;
    snapshot.cashSnapNextId = cashSnapNextId;
    snapshot.CASH_ESTIMATES = CASH_ESTIMATES;
    snapshot.cashEstNextId = cashEstNextId;
    return snapshot;
  };
  const originalApply = window.applyDataSnapshot;
  window.applyDataSnapshot = function (d) {
    const result = originalApply.apply(this, arguments);
    cashEnsurePermKeys();
    if (d && typeof d === 'object') {
      CASH_ITEMS.length = 0;
      if (Array.isArray(d.CASH_ITEMS)) CASH_ITEMS.push(...d.CASH_ITEMS.filter(Boolean));
      CASH_SNAPSHOTS.length = 0;
      if (Array.isArray(d.CASH_SNAPSHOTS)) CASH_SNAPSHOTS.push(...d.CASH_SNAPSHOTS.filter(Boolean));
      CASH_SETTINGS = { ...CASH_DEFAULT_SETTINGS, ...(d.CASH_SETTINGS && typeof d.CASH_SETTINGS === 'object' ? d.CASH_SETTINGS : {}) };
      cashItemNextId = Math.max(Number(d.cashItemNextId) || 1, ...CASH_ITEMS.map(r => (Number(r.id) || 0) + 1), 1);
      cashSnapNextId = Math.max(Number(d.cashSnapNextId) || 1, ...CASH_SNAPSHOTS.map(r => (Number(r.id) || 0) + 1), 1);
      CASH_ESTIMATES.length = 0;
      if (Array.isArray(d.CASH_ESTIMATES)) CASH_ESTIMATES.push(...d.CASH_ESTIMATES.filter(Boolean));
      cashEstNextId = Math.max(Number(d.cashEstNextId) || 1, ...CASH_ESTIMATES.map(r => (Number(r.id) || 0) + 1), 1);
    }
    return result;
  };
  OPS_CLOUD_ROW_MERGE_CONFIGS.push({ collection: 'CASH_ITEMS', nextIdField: 'cashItemNextId', label: '資金試算項目', reassignIdOnNewCollision: true });
  OPS_CLOUD_ROW_MERGE_CONFIGS.push({ collection: 'CASH_SNAPSHOTS', nextIdField: 'cashSnapNextId', label: '資金試算期別', reassignIdOnNewCollision: true });
  OPS_CLOUD_ROW_MERGE_CONFIGS.push({ collection: 'CASH_ESTIMATES', nextIdField: 'cashEstNextId', label: '資金試算個案預估', reassignIdOnNewCollision: true });
})();

// ── 頁面接進既有的導覽（不改 index.html 的骨架函式） ──
(function cashHookShell() {
  const originalNavTo = window.navTo;
  window.navTo = function (page, el) {
    if (page !== 'cash') return originalNavTo.call(this, page, el);
    if (!cashCanAccess()) { showToast('您沒有此功能的權限', 'error'); return; }
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    (el || document.getElementById('nav-cash'))?.classList.add('active');
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById('page-cash')?.classList.add('active');
    const main = document.querySelector('.main'); if (main) main.scrollTop = 0;
    document.getElementById('topbar-title').textContent = '資金試算';
    document.getElementById('topbar-sub').textContent = 'Cash Position';
    currentPage = 'cash';
    cashRender();
    closeMobileSidebar();
  };
  const originalRender = window.renderCurrentPage;
  window.renderCurrentPage = function () {
    originalRender.apply(this, arguments);
    if (currentPage === 'cash') cashRender();
  };
  const originalRole = window.applyRole;
  window.applyRole = function () {
    const result = originalRole.apply(this, arguments);
    const nav = document.getElementById('nav-cash');
    if (nav) nav.style.display = cashCanAccess() ? '' : 'none';
    return result;
  };
})();

// ── 成本控制表：老闆／財務多看到一欄「預估毛利」（資金試算填的預估；不改 renderProfit 本身） ──
(function cashHookCostControl() {
  if (typeof window.renderProfit !== 'function') return;
  const original = window.renderProfit;
  window.renderProfit = function () {
    const result = original.apply(this, arguments);
    try { cashDecorateCostControl(); } catch (err) { console.warn('cashDecorateCostControl', err); }
    return result;
  };
})();

function cashDecorateCostControl() {
  const tbody = document.getElementById('pf-case-tbody');
  const table = tbody?.closest('table');
  if (!table) return;
  table.querySelectorAll('.cash-est-col').forEach(el => el.remove());
  if (!cashCanAccess()) return;
  const headRow = table.querySelector('thead tr');
  if (headRow) headRow.insertAdjacentHTML('beforeend', '<th class="cash-est-col" style="padding:10px 10px;text-align:right;white-space:nowrap" title="資金試算填的預估：（已收＋還可收）−（已記成本＋還要付）− 稅務成本">預估毛利</th>');
  const open = new Set(cashOpenCases().map(c => c.code));
  tbody.querySelectorAll('tr').forEach(tr => {
    const m = (tr.getAttribute('onclick') || '').match(/pfSelectDetailCase\('([^']+)'\)/);
    if (!m) {
      const last = tr.lastElementChild;
      if (last && last.hasAttribute('colspan')) {
        last.dataset.cashColspan = last.dataset.cashColspan || last.getAttribute('colspan');
        last.setAttribute('colspan', String(Number(last.dataset.cashColspan) + 1));
      } else tr.insertAdjacentHTML('beforeend', '<td class="cash-est-col"></td>');
      return;
    }
    const c = CASES.find(x => x.code === m[1]);
    const e = c && open.has(c.code) ? cashCaseEstimate(c) : null;
    const cell = e
      ? `<span style="font-weight:700;color:${e.gross < 0 ? 'var(--error)' : 'var(--accent)'}" title="還可收 ${cashMoney(e.remainingRevenue)}、還要付 ${cashMoney(e.remainingCost)}（${cashEsc(e.row.date || '')}）">${e.gross < 0 ? '-' : ''}${cashMoney(Math.abs(e.gross))}</span>`
      : '<span style="color:var(--text3)">—</span>';
    tr.insertAdjacentHTML('beforeend', `<td class="cash-est-col" style="padding:10px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px">${cell}</td>`);
  });
  const foot = document.getElementById('pf-case-tfoot')?.querySelector('tr');
  if (foot) foot.insertAdjacentHTML('beforeend', '<td class="cash-est-col"></td>');
}

const CASH_KINDS = {
  account: { label: '銀行帳戶', side: 'asset' },
  asset:   { label: '預估未收', side: 'asset' },
  loan:    { label: '借款', side: 'liability' },
  lease:   { label: '租賃', side: 'liability' },
  reserve: { label: '其他預留', side: 'liability' },
};

const CASH_DEFAULT_ITEMS = [
  { kind: 'account', name: '玉山銀行 活存' },
  { kind: 'account', name: '瑞興銀行 活存' },
  { kind: 'account', name: '瑞興銀行 支存' },
  { kind: 'account', name: '國泰世華 活存' },
  { kind: 'account', name: '國泰世華 支存' },
  { kind: 'loan',    name: '玉山借款' },
  // M340i／GOLF R 租金已改用應付「期票分期」記每張支票，資金試算從應付帶入「已開支票未兌現」，不再預設租賃項目以免重複扣。
];

// ── 權限：資金試算（cash）、股東資金往來（shareholder）放進員工權限設定（2026-11-30）──
// 還沒設定過的人照原本的規則：李鎮宇、鄭詩褣完整管理，其他人無權限。李鎮宇本人永遠完整管理（不會把自己鎖在外面）。
// 「完整管理」可以修改；其他等級只能看。
const CASH_PERM_DEFAULTS = { shower: 'manage', nc: 'manage' };
const CASH_PERM_MODULES = [{ key: 'cash', label: '資金試算' }, { key: 'shareholder', label: '股東資金往來' }];
function cashModuleLevel(key) {
  if (!currentUser) return 'none';
  if (currentUser.id === 'shower') return 'manage';
  const explicit = USER_PERMISSIONS[currentUser.id];
  if (explicit && Object.prototype.hasOwnProperty.call(explicit, key)) return explicit[key] || 'none';
  return CASH_PERM_DEFAULTS[currentUser.id] || 'none';
}
// 員工權限設定的模組清單加上這兩項；已經有個別權限、但還沒有這兩項的預設人員補上原本的等級，
// 打開「編輯員工」再存檔時才不會被當成「無權限」。
function cashEnsurePermKeys() {
  if (typeof EMP_PERM_MODULES !== 'undefined') CASH_PERM_MODULES.forEach(m => { if (!EMP_PERM_MODULES.some(x => x.key === m.key)) EMP_PERM_MODULES.push({ ...m }); });
  Object.entries(CASH_PERM_DEFAULTS).forEach(([id, level]) => {
    const perms = USER_PERMISSIONS[id];
    if (!perms) return;
    const missing = CASH_PERM_MODULES.filter(m => !Object.prototype.hasOwnProperty.call(perms, m.key));
    if (missing.length) USER_PERMISSIONS[id] = { ...perms, ...Object.fromEntries(missing.map(m => [m.key, level])) };
  });
}
cashEnsurePermKeys();

function cashCanAccess() {
  return cashModuleLevel('cash') !== 'none';
}

function cashCanManage() {
  return cashModuleLevel('cash') === 'manage';
}

function cashEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function cashMoney(value) {
  const n = Math.round(Number(value) || 0);
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('zh-TW')}`;
}

// 存檔用的嚴格解析：只接受數字（可有千分位、小數、$、前面的負號），全形數字轉半形。
// 「30萬」這種看不懂的、空白的都不接受（以前「30萬」會存成 30、空白會存成 0）。
function cashParseStrict(value) {
  const raw = String(value ?? '').trim();
  const text = raw.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/[,，\s$＄]/g, '').replace(/^－/, '-');
  if (!text) return { ok: false, blank: true, raw };
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, blank: false, raw };
  return { ok: true, value: Math.round(Number(text)), raw };
}

function cashParse(value) {
  const n = Number(String(value ?? '').replace(/,/g, '').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function cashToday() {
  return localDateKey();
}

// 租賃：從登錄日之後，每過一個扣款日就少一期，最多扣到最後一期。
function cashLeaseRemaining(item, today = cashToday()) {
  const base = Number(item.amount) || 0;
  const monthly = Number(item.monthlyPayment) || 0;
  const day = Math.min(Math.max(Number(item.payDay) || 1, 1), 28);
  if (!monthly || !item.asOfDate) return Math.max(0, base);
  let paid = 0;
  const start = new Date(item.asOfDate + 'T00:00:00');
  const end = new Date(today + 'T00:00:00');
  const cursor = new Date(start.getFullYear(), start.getMonth(), day);
  if (cursor <= start) cursor.setMonth(cursor.getMonth() + 1);
  while (cursor <= end) {
    const ym = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
    if (item.lastPayMonth && ym > item.lastPayMonth) break;
    paid += monthly;
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return Math.max(0, base - paid);
}

// 已付款、完成匯款日在該銀行帳戶餘額登錄日之後的應付（錢還在登錄的餘額裡）。付款帳戶對得到登錄的銀行帳戶就用那個帳戶的登錄日；
// 沒填或對不到（matched: false）用最早的登錄日：保守起見照樣扣，不會因為另一家銀行更新了餘額就提早消失。
// 都沒登錄過用今天。轉入股東往來（沒有真的付出去）、歷史分潤佐證不算。
function cashReservedPayables(items = CASH_ITEMS, today = cashToday()) {
  const accounts = items.filter(i => i.kind === 'account' && i.include !== false && !i.coop && i.asOfDate);
  const earliest = accounts.reduce((m, i) => (!m || i.asOfDate < m ? i.asOfDate : m), '') || today;
  const match = p => {
    const b = String(p.bank || '').trim();
    return (b && accounts.find(i => b.includes(i.name) || String(i.name).includes(b))) || null;
  };
  return PAYABLES.filter(p => p.status === 'paid' && p.doneDate && !p.transferToLoanCase && p.paymentType !== 'historical_profit_evidence' && !String(p.id).startsWith('cash-est') && !cashIsCoop(p.case))
    .map(p => { const hit = match(p); return { p, bankDate: hit ? hit.asOfDate : earliest, matched: !!hit }; })
    .filter(x => String(x.p.doneDate) > x.bankDate)
    .sort((a, b) => String(a.p.doneDate).localeCompare(String(b.p.doneDate)) || (a.p.id - b.p.id));
}

// 應收的到期日（只有保固款有）：這筆自己填的保固到期日，沒填再看個案的保固到期日。
function cashReceivableDue(r) {
  if (!r) return '';
  if (r.retentionDue) return String(r.retentionDue);
  const isRetention = r.receivableType === 'retention' || /保固|保留款/.test(r.item || '');
  return isRetention ? String(CASES.find(c => c.code === r.case)?.retentionDue || '') : '';
}

// ── 今日可動用（90 天內）：每一行除了金額，另外記 90 天內會收（in90）／要付（due90）多少 ──
const CASH_WINDOW_DAYS = 90;
function cashWindowEnd(today = cashToday()) {
  const d = new Date(today + 'T00:00:00');
  d.setDate(d.getDate() + CASH_WINDOW_DAYS);
  return localDateKey(d);
}

// 有每月扣款（租賃；借款填了「每月還款」）的項目，在 today 之後到 end（含）會扣多少；沒填每月金額回傳 null。
function cashScheduledWithin(item, today, end) {
  const monthly = Number(item.monthlyPayment) || 0;
  if (!monthly) return null;
  const day = Math.min(Math.max(Number(item.payDay) || 1, 1), 28);
  const start = new Date(today + 'T00:00:00');
  const stop = new Date(end + 'T00:00:00');
  const cursor = new Date(start.getFullYear(), start.getMonth(), day);
  if (cursor <= start) cursor.setMonth(cursor.getMonth() + 1);
  let total = 0;
  while (cursor <= stop) {
    const ym = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
    if (item.lastPayMonth && ym > item.lastPayMonth) break;
    total += monthly;
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return Math.min(total, Math.max(0, cashItemValue(item)));
}

// 今日可動用：銀行餘額 ＋ 90 天內會收的（已開發票未收、勾了「90 天內收」的預估還可收）− 90 天內要付的 − 安全水位。
// 要付的：支票看票期、營業稅看申報期限、營所稅看隔年 5/31、租賃和填了每月還款的借款看扣款日；
// 其他不知道確切時間的（應付、薪資、墊支、取消列入個案剩下的錢、預估還要付、彭連分潤…）保守起見全部算。
function cashWithin90(r) {
  const assets = r.lines.filter(l => l.side === 'asset');
  const liabilities = r.lines.filter(l => l.side === 'liability');
  const bank = assets.filter(l => l.group === '銀行帳戶').reduce((t, l) => t + l.amount, 0);
  const incoming = assets.filter(l => l.group !== '銀行帳戶').reduce((t, l) => t + (Number(l.in90) || 0), 0);
  const outgoing = liabilities.reduce((t, l) => t + (l.due90 == null ? l.amount : Number(l.due90) || 0), 0);
  return { end: cashWindowEnd(r.today), bank, incoming, outgoing, available: bank + incoming - outgoing - r.safety,
    later: liabilities.reduce((t, l) => t + (l.due90 == null ? 0 : l.amount - (Number(l.due90) || 0)), 0) };
}

function cashItemValue(item) {
  return item.kind === 'lease' ? cashLeaseRemaining(item) : (Number(item.amount) || 0);
}

// ── 合作案（coop.js）：合作案專戶的餘額、合作案的收付款和稅都不是宇德自己的錢，不算進自有資金、今日可動用 ──
function cashIsCoop(code) {
  return typeof coopIsCaseCode === 'function' && coopIsCaseCode(code);
}

// ── 進行中個案：依預估毛利率算超前收款（已收 − 已賺營收），只扣不加 ──
// ── 未結算個案：已收、已記成本都從系統即時抓（跟淨利潤儀表同一套條件），預估由財務填 ──
// 名單＝淨利潤儀表還沒結算的個案（psIsProfitSettlementCase）；結算過又有保固款等增量的，只算結算基準日之後。
function cashOpenCases() {
  return CASES.filter(c => c && psIsProfitSettlementCase(c));
}

// 已開發票、還沒收款：要有發票金額和發票日期（只填金額沒有日期的，是先記好、還沒開票的保固款或尾款）。
function cashIsBilledOpen(r) {
  return !!r && !receivableIsCollected(r) && Number(r.invoiceAmt || 0) > 0 && !!r.invoiceDate;
}

function cashCaseActuals(c) {
  const cutoff = c.psSettled ? psCaseSettlementCutoff(c) : '';
  const after = d => !cutoff || String(d || '') > cutoff;
  const sum = (rows, f) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
  const rv = RECEIVABLES.filter(r => r && r.case === c.code);
  const rvIn = rv.filter(r => receivableIsCollected(r) && after(r.collectDate));
  const collected = sum(rvIn, r => r.collectAmt);
  const billedOpen = sum(rv.filter(cashIsBilledOpen), r => receivableExpectedAmount(r));
  const py = PAYABLES.filter(p => p && p.case === c.code && isProjectCostPayment(p));
  const paidCost = sum(py.filter(p => p.status === 'paid' && after(p.doneDate)), p => p.amount);
  const unpaidCost = sum(py.filter(p => ['approved', 'pending'].includes(p.status)), p => p.amount);
  const expCost = sum(EXPENSES.filter(e => e && e.caseKey === c.code && e.status === 'approved' && e.postCloseTreatment !== 'company_absorb' && after(e.date || (e.month ? e.month + '-01' : ''))), e => e.amount);
  const taxCost = sum(rvIn, r => (Number(r.invoiceAmt) || 0) / 1.05 * 0.05 / 2);
  const recordedCost = paidCost + unpaidCost + expCost;
  // held：這個案子現在算在公司身上的錢（已收＋已開票未收 − 已記成本），保守法整筆排除。
  return { collected, billedOpen, paidCost, unpaidCost, expCost, recordedCost, taxCost, held: collected + billedOpen - recordedCost };
}

function cashEstimateRow(code) {
  return CASH_ESTIMATES.find(e => e && e.caseCode === code) || null;
}

function cashCaseEstimate(c, a = cashCaseActuals(c)) {
  const row = cashEstimateRow(c.code);
  if (!row) return null;
  const finalRevenue = Number(row.finalRevenue) || 0;
  const finalCost = Number(row.finalCost) || 0;
  const remainingRevenue = Math.max(0, finalRevenue - a.collected);
  const remainingCost = Math.max(0, finalCost - a.recordedCost);
  const revenue = a.collected + remainingRevenue;
  const cost = a.recordedCost + remainingCost;
  const tax = a.taxCost + remainingRevenue / 1.05 * 0.05 / 2;
  const staleDate = localDateKey(new Date(Date.now() - 30 * 86400000));
  return {
    row, remainingRevenue, remainingCost, revenue, cost, tax, gross: revenue - cost - tax,
    futureUninvoiced: Math.max(0, remainingRevenue - a.billedOpen),
    overCost: a.recordedCost > finalCost + 0.5, stale: !row.date || row.date < staleDate,
  };
}

// 取消「列入」的個案（剛開始、還很難估的）。存在 CASH_SETTINGS.estimateExclude（個案代碼）；
// 沒排除、也沒填預估的個案照目前數字估：最終總收款＝已收＋已開票未收，最終總成本＝已記成本（等於現在就結算）。
function cashEstimateExcluded(code) {
  return Array.isArray(CASH_SETTINGS.estimateExclude) && CASH_SETTINGS.estimateExclude.includes(code);
}

function cashCaseAsIs(c, a = cashCaseActuals(c)) {
  const revenue = a.collected + a.billedOpen;
  const tax = a.taxCost + a.billedOpen / 1.05 * 0.05 / 2;
  return { row: null, asIs: true, remainingRevenue: a.billedOpen, remainingCost: 0, revenue, cost: a.recordedCost, tax,
    gross: revenue - a.recordedCost - tax, futureUninvoiced: 0, overCost: false, stale: false };
}

function cashToggleEstimate(code, include) {
  if (!cashRequire()) return;
  const c = CASES.find(x => x.code === code);
  if (!c || !cashOpenCases().includes(c)) { showToast('這個個案已經結算，不需要預估', 'error'); return; }
  const before = { ...CASH_SETTINGS, estimateExclude: [...(CASH_SETTINGS.estimateExclude || [])] };
  const list = (CASH_SETTINGS.estimateExclude || []).filter(x => x !== code);
  if (!include) list.push(code);
  CASH_SETTINGS = { ...CASH_SETTINGS, estimateExclude: list };
  recordAuditLog('update', 'cashSettings', 'settings', before, { ...CASH_SETTINGS }, { targetLabel: `資金試算${include ? '列入' : '排除'}預估：${c.name}`, riskLevel: 'low' });
  saveData();
  cashRender();
  showToast(include ? `${c.name} 列入` : `${c.name} 不列入（剩下的錢整筆算成還沒付的）`, 'success');
}

// 用淨利潤儀表的同一套規則（公司開銷分攤、預留營所稅、扣已付薪資與分潤款）算「預估最終」的分潤：
// 全部未結算個案一起算（公司開銷照毛利比例分攤，跟實際結算一樣）；有預估的個案暫時把「還可收」當成已收、
// 「還要付＋已記未付」當成已付放進去，沒預估的照目前已發生的數字。算完立刻拿掉，不存、不顯示。
function cashEstimateRun(items) {
  if (!items.some(x => x.e)) return null;
  const saved = { sel: PS_SELECTED_CASES, start: PS_OH_START, end: PS_OH_END };
  const today = cashToday();
  const fakeRv = items.filter(x => x.e && x.e.remainingRevenue > 0).map(x => ({ id: `cash-est-r-${x.c.code}`, case: x.c.code, item: '資金試算預估', collectAmt: x.e.remainingRevenue, invoiceAmt: x.e.remainingRevenue, receivableAmt: x.e.remainingRevenue, collectDate: today, status: 'collected' }));
  const fakePy = items.filter(x => x.e && x.e.remainingCost + x.a.unpaidCost > 0).map(x => ({ id: `cash-est-p-${x.c.code}`, case: x.c.code, vendor: '資金試算預估', amount: x.e.remainingCost + x.a.unpaidCost, status: 'paid', doneDate: today }));
  RECEIVABLES.push(...fakeRv);
  PAYABLES.push(...fakePy);
  PS_SELECTED_CASES = items.map(x => x.c.code);
  // 公司開銷只算到這個月（淨利潤儀表預設會含之後才攤提的月份）。
  const pastMonths = psAvailableOverheadMonths().filter(m => m <= today.slice(0, 7));
  PS_OH_START = null;
  PS_OH_END = pastMonths.length ? pastMonths[pastMonths.length - 1] : null;
  try {
    return psComputeData();
  } finally {
    fakeRv.forEach(r => { const i = RECEIVABLES.indexOf(r); if (i >= 0) RECEIVABLES.splice(i, 1); });
    fakePy.forEach(p => { const i = PAYABLES.indexOf(p); if (i >= 0) PAYABLES.splice(i, 1); });
    PS_SELECTED_CASES = saved.sel; PS_OH_START = saved.start; PS_OH_END = saved.end;
  }
}

// ── 稅金（使用者 2026-11-30 定的規則）──
// 營業稅：只預留還沒到申報期限（下下個月 15 日）的期別。登錄過繳納的期別算已繳清；已過期限又沒有繳納紀錄的，
// 是進項比銷項多、不用繳，算 0。
// 營所稅：今年全部發票（含稅）× 分潤儀表的營所稅率（預設 3%）− 今年已繳（暫繳）；1–5 月結算申報前，前一年也照同樣算。
// 各個案結算時預留的營所稅已經留在公司，不再另外扣；分潤結算的「正式預留」多出來的部分是賺的，不算要繳。
function cashVatRows(today = cashToday()) {
  const thisYear = Number(today.slice(0, 4));
  const paidRows = TAX_LIABILITIES.filter(r => r.taxType === '營業稅' && r.status === 'paid');
  // 去年的期別也要看：11–12 月那期要到今年 1/15 才申報，跨年後不能提早消失。
  return [thisYear - 1, thisYear].flatMap(year => [1, 3, 5, 7, 9, 11].map(m => {
    const period = `${year}-${String(m).padStart(2, '0')}~${String(m + 1).padStart(2, '0')}`;
    const invoices = RECEIVABLES.filter(r => Number(r.invoiceAmt || 0) !== 0 && taxVatPeriodKey(r.invoiceDate) === period && !cashIsCoop(r.case));
    const reserve = invoices.reduce((s, r) => s + taxVatReserve(r.invoiceAmt), 0);
    const paid = paidRows.filter(r => String(r.period || '') === period).reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const due = `${m === 11 ? Number(year) + 1 : year}-${String(m === 11 ? 1 : m + 2).padStart(2, '0')}-15`;
    // 登錄過繳納的期別已經申報完（實繳＝銷項−進項）；已過申報期限沒有繳納紀錄的，是進項比銷項多不用繳。
    const filed = paid > 0.5 || due < today;
    return { period, reserve, paid, due, owed: filed ? 0 : reserve, overdueUnrecorded: false };
  })).filter(r => r.owed > 0.5);
}

function cashIncomeTax(today = cashToday()) {
  const year = today.slice(0, 4);
  const years = Number(today.slice(5, 7)) <= 5 ? [String(Number(year) - 1), year] : [year];
  const rate = typeof PS_TAX_RATE === 'number' ? PS_TAX_RATE : 0.03;
  const rows = years.map(y => {
    const invoice = RECEIVABLES.filter(r => Number(r.invoiceAmt || 0) !== 0 && String(r.invoiceDate || '').startsWith(`${y}-`) && !cashIsCoop(r.case))
      .reduce((s2, r) => s2 + (Number(r.invoiceAmt) || 0), 0);
    const paid = TAX_LIABILITIES.filter(r => r.taxType === '營所稅' && r.status === 'paid' && String(r.period || '').startsWith(y))
      .reduce((s2, r) => s2 + (Number(r.amount) || 0), 0);
    const estimate = invoice * rate;
    return { year: y, invoice, rate, estimate, paid, owed: Math.max(0, estimate - paid) };
  });
  return { rows, rate, formal: rows.reduce((s2, r) => s2 + r.owed, 0) };
}

// ── 薪資、費用墊支（使用者 2026-11-30：每月 5 號付上個月薪水、每月 10 號付上個月的費用墊支）──
// 薪資單和費用申請都沒有「已付」狀態，照日期判斷：付款日還沒到的就是還沒付。
function cashMonthAdd(month, n) {
  const [y, m] = String(month).split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// 還沒發的薪資：本月和上個月裡，發薪日（下個月 5 號）還沒到的月份。有薪資單的照實領；還沒建的用這個人
// 最近一個月的實領（扣掉年終）預估。只算一般員工（彭、連的薪資會從分潤扣，付了現金也少，兩邊抵銷；李鎮宇不領薪資）。
function cashPayrollDue(today = cashToday()) {
  const cur = today.slice(0, 7);
  const months = [cashMonthAdd(cur, -1), cur].filter(m => `${cashMonthAdd(m, 1)}-05` > today);
  const rows = [];
  months.forEach(m => {
    const people = new Set(PAYROLL.filter(r => r && r.month <= m && r.month >= cashMonthAdd(m, -2) && isOperatingPayrollPerson(r.person)).map(r => r.person));
    people.forEach(person => {
      const emp = EMPLOYEES.find(e => e.id === person);
      if (emp && typeof empEffectiveStatus === 'function' && empEffectiveStatus(emp) === '已離職') return;
      const rec = PAYROLL.find(r => r.person === person && r.month === m);
      const base = rec || PAYROLL.filter(r => r.person === person && prIsValidMonth(r.month) && r.month < m).sort((a, b) => a.month.localeCompare(b.month)).pop();
      if (!base) return;
      const amount = Math.round(payrollNetAmount(base) - (rec ? 0 : (Number(base.yearEndBonus) || 0)));
      if (amount > 0.5) rows.push({ month: m, person, name: emp?.name || (typeof psPersonName === 'function' ? psPersonName(person) : person), amount, estimated: !rec, payday: `${cashMonthAdd(m, 1)}-05` });
    });
  });
  return rows;
}

// 還沒付的費用墊支：已核准、付款日（下個月 10 號）還沒到的，加上待審核的（保守起見一併算）。
// 李鎮宇自己的墊支是付給自己，跟他自己的分潤款一樣不算要付出去的錢。
function cashExpenseDue(today = cashToday()) {
  const due = e => e && (e.status === 'pending' || (e.status === 'approved' && prIsValidMonth(e.month) && `${cashMonthAdd(e.month, 1)}-10` > today));
  const all = EXPENSES.filter(e => due(e) && !cashIsCoop(e.caseKey));
  return { rows: all.filter(e => e.person !== 'shower'), own: all.filter(e => e.person === 'shower') };
}

// ── 安全水位：最近 3 個完整月份的公司開銷平均（含員工薪資）＋老闆每月領款 ──
function cashMonthlyOverhead(today = cashToday()) {
  const current = today.slice(0, 7);
  const salaryIdx = OH_FIXED_CONFIG.indexOf('員工薪資');
  const months = Object.keys(OVERHEAD || {}).filter(m => prIsValidMonth(m) && m < current).sort().slice(-3);
  if (!months.length) return { months, average: 0 };
  const total = months.reduce((s, m) => {
    const d = OVERHEAD[m] || {};
    const fixed = (d.fixed || []).reduce((x, v, i) => x + (i === salaryIdx ? 0 : (parseInt(v) || 0)), 0);
    const variable = (d.variable || []).reduce((x, v) => x + (Number(v.amount) || 0), 0);
    return s + fixed + variable + psPayrollSum(m);
  }, 0);
  return { months, average: total / months.length };
}

function cashCompute() {
  const today = cashToday();
  const items = CASH_ITEMS.filter(Boolean);
  const base = [];
  const end90 = cashWindowEnd(today);
  const mk = (side, group, label, amount, detail = '', source = 'manual', extra = {}) => ({ side, group, label, amount: Math.round(Number(amount) || 0), detail, source,
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, Math.round(Number(v) || 0)])) });
  const add = (...args) => base.push(mk(...args));

  items.filter(i => i.kind === 'account').forEach(i => {
    if (i.include === false || i.coop) return;
    add('asset', '銀行帳戶', i.name, cashItemValue(i), i.asOfDate ? `登錄日 ${i.asOfDate}` : '尚未登錄', 'manual', { in90: cashItemValue(i) });
  });
  const billed = RECEIVABLES.filter(r => cashIsBilledOpen(r) && !cashIsCoop(r.case));
  const billedLate = r => { const due = cashReceivableDue(r); return due && due > end90 ? due : ''; };
  add('asset', '已開發票未收', `已開發票未收款（${billed.length} 筆）`, billed.reduce((s, r) => s + receivableExpectedAmount(r), 0),
    billed.map(r => `${r.caseName || r.case || ''} ${r.item || ''} ${cashMoney(receivableExpectedAmount(r))}${billedLate(r) ? `（${billedLate(r)} 到期，90 天後才收）` : ''}`).join('；'), 'auto',
    { in90: billed.filter(r => !billedLate(r)).reduce((s, r) => s + receivableExpectedAmount(r), 0) });
  // 填了發票金額、但沒有發票日期的（例如保固款先記好金額、到期才開票）：還沒開票，不算。只列出來提醒。
  const unbilled = RECEIVABLES.filter(r => !receivableIsCollected(r) && Number(r.invoiceAmt || 0) > 0 && !r.invoiceDate && !cashIsCoop(r.case));
  if (unbilled.length) add('asset', '已開發票未收', `未開票（未計入，${unbilled.length} 筆）`, 0,
    `${unbilled.map(r => `${r.caseName || r.case || ''} ${r.item || ''} ${cashMoney(receivableExpectedAmount(r))}`).join('；')}。沒有發票日期，當作還沒開票；開票後在應收帳款填發票日期就會計入`, 'auto');
  items.filter(i => i.kind === 'asset' && i.include !== false).forEach(i => add('asset', '預估未收', i.name, cashItemValue(i), i.note || ''));

  items.filter(i => i.kind === 'loan' && i.include !== false).forEach(i => {
    const due = cashScheduledWithin(i, today, end90);
    add('liability', '借款', i.name, cashItemValue(i), `${i.asOfDate ? `登錄日 ${i.asOfDate}` : '尚未登錄'}${i.monthlyPayment ? `；每月 ${i.payDay || '-'} 號還 ${cashMoney(i.monthlyPayment)}` : '；沒填每月還款，今日可動用整筆扣'}`, 'manual',
      { due90: due == null ? cashItemValue(i) : due });
  });
  items.filter(i => i.kind === 'lease' && i.include !== false).forEach(i => {
    const due = cashScheduledWithin(i, today, end90);
    add('liability', '租賃', i.name, cashItemValue(i),
      `${i.monthlyPayment ? `每月 ${i.payDay || '-'} 號 ${cashMoney(i.monthlyPayment)}` : '未填每期金額'}${i.lastPayMonth ? `，最後一期 ${i.lastPayMonth}` : ''}`, i.monthlyPayment ? 'auto' : 'manual',
      { due90: due == null ? cashItemValue(i) : due });
  });
  // 已開出、還沒兌現的支票（應付有票期、待付款）另列一行，依票期列出接下來的到期日；其他已核准未付照舊。
  const checks = PAYABLES.filter(p => p.status === 'approved' && p.ticket && !cashIsCoop(p.case)).sort((a, b) => String(a.ticket).localeCompare(String(b.ticket)) || (a.id - b.id));
  const approved = PAYABLES.filter(p => p.status === 'approved' && !p.ticket && !cashIsCoop(p.case));
  const pending = PAYABLES.filter(p => p.status === 'pending' && !cashIsCoop(p.case));
  if (checks.length) {
    const shown = checks.slice(0, 6).map(p => `${p.ticket} ${p.vendor || ''} ${cashMoney(p.amount)}`);
    add('liability', '應付', `已開支票未兌現（${checks.length} 張）`, checks.reduce((s, p) => s + (Number(p.amount) || 0), 0),
      shown.join('；') + (checks.length > 6 ? `；…最後一張 ${checks[checks.length - 1].ticket}` : ''), 'auto',
      { due90: checks.filter(p => String(p.ticket) <= end90).reduce((s, p) => s + (Number(p.amount) || 0), 0) });
  }
  // 李鎮宇自己的分潤款（已結算未領、預支）是自己的錢，跟未結算個案裡他那一份一樣算在自有資金裡，不當成要付出去的錢。
  const ownProfit = p => p.profitPerson === 'shower' && ['profit_settlement', 'profit_advance', 'engineering_bonus', 'shareholder_distribution'].includes(p.paymentType);
  const ownApproved = [...approved, ...pending].filter(ownProfit);
  const approvedOut = approved.filter(p => !ownProfit(p));
  const pendingOut = pending.filter(p => !ownProfit(p));
  add('liability', '應付', `已核准未付（${approvedOut.length} 筆）`, approvedOut.reduce((s, p) => s + (Number(p.amount) || 0), 0),
    `含已結算未付的分潤結清款${ownApproved.length ? `；李鎮宇自己的分潤未領 ${cashMoney(ownApproved.reduce((s, p) => s + (Number(p.amount) || 0), 0))} 不扣（是自己的錢）` : ''}`, 'auto');
  add('liability', '應付', `待審核請款（${pendingOut.length} 筆）`, pendingOut.reduce((s, p) => s + (Number(p.amount) || 0), 0), '保守起見一併扣除', 'auto');
  // 已付款、但完成匯款日在銀行餘額登錄日之後：已跟銀行預約（期票、ACH、10／20／30 號批次匯款），錢還在登錄的餘額裡，照樣扣。
  // 銀行餘額登錄日過了完成日，這筆就已經反映在餘額裡，自動不再扣（不用每期回來按已付款）。
  const reserved = cashReservedPayables(items).filter(x => !ownProfit(x.p));
  if (reserved.length) {
    const shown = reserved.slice(0, 6).map(x => `${x.p.doneDate} ${x.p.vendor || ''} ${cashMoney(x.p.amount)}${x.matched ? '' : '（扣款帳戶待確認）'}`);
    add('liability', '應付', `已預約、還沒從銀行扣款（${reserved.length} 筆）`, reserved.reduce((s, x) => s + (Number(x.p.amount) || 0), 0),
      shown.join('；') + (reserved.length > 6 ? `；…最後一筆 ${reserved[reserved.length - 1].p.doneDate}` : '') + '。已標已付款，但完成匯款日在銀行餘額登錄日之後，錢還在帳上；登錄的餘額日期過了完成日就不再扣', 'auto',
      { due90: reserved.filter(x => String(x.p.doneDate) <= end90).reduce((s, x) => s + (Number(x.p.amount) || 0), 0) });
  }
  const wages = cashPayrollDue(today);
  add('liability', '應付', `還沒發的薪資（${wages.length} 筆）`, wages.reduce((s, w) => s + w.amount, 0),
    (wages.map(w => `${w.name} ${w.month} ${cashMoney(w.amount)}${w.estimated ? '（還沒建薪資單，照上個月預估）' : ''}`).join('；') || '沒有') + `。每月 5 號發上個月薪水；彭、連的薪資從分潤扣，不在這裡`, 'auto');
  const reimb = cashExpenseDue(today);
  const reimbSum = list => list.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const reimbBy = {};
  reimb.rows.forEach(e => { const k = `${e.personName || e.person}${e.status === 'pending' ? '（待審核）' : ''}`; reimbBy[k] = (reimbBy[k] || 0) + (Number(e.amount) || 0); });
  add('liability', '應付', `還沒付的費用墊支（${reimb.rows.length} 筆）`, reimbSum(reimb.rows),
    (Object.entries(reimbBy).map(([k, v]) => `${k} ${cashMoney(v)}`).join('；') || '沒有') + `。每月 10 號付上個月的墊支，待審核的一併算${reimb.own.length ? `；李鎮宇自己的 ${cashMoney(reimbSum(reimb.own))} 不扣（是自己的錢）` : ''}`, 'auto');
  const vat = cashVatRows(today);
  add('liability', '稅金', '預留營業稅', vat.reduce((s, r) => s + r.owed, 0),
    (vat.map(r => `${r.period} ${cashMoney(r.owed)}（${r.due} 申報）`).join('；') || '沒有還沒申報的期別') + '。已登錄繳納或已過申報期限的期別不再預留', 'auto',
    { due90: vat.filter(r => r.due <= end90).reduce((s, r) => s + r.owed, 0) });
  // 合作案專戶轉到國泰的營業稅、營所稅：錢已經在國泰的餘額裡，但要替合作案繳出去。
  const coopHeld = typeof coopTaxHeldByCompany === 'function' ? coopTaxHeldByCompany(today) : [];
  if (coopHeld.length) add('liability', '稅金', `合作案稅款（已轉進國泰、還沒繳，${coopHeld.length} 筆）`, coopHeld.reduce((s, x) => s + (Number(x.t.amount) || 0), 0),
    coopHeld.map(x => `${x.label} ${cashMoney(x.t.amount)}（${x.due} 前繳）`).join('；') + '。合作案自己的稅，由國泰代繳；繳了（或過了申報期限）就不再扣', 'auto',
    { due90: coopHeld.filter(x => x.due <= end90).reduce((s, x) => s + (Number(x.t.amount) || 0), 0) });
  items.filter(i => i.kind === 'reserve' && i.include !== false).forEach(i => add('liability', '其他預留', i.name, cashItemValue(i), i.note || ''));

  // 未結算個案用淨利潤儀表的規則（公司開銷分攤、預留營所稅）算出每個人應分多少，再扣已領薪資和已領分潤款。
  // 未結算個案只看兩樣：財務填的預估，和有沒有勾「列入」（使用者 2026-11-30 定的規則）。
  // 沒填預估的＝已經收完付完，照目前數字算，只用來算還有多少分潤沒分出去；取消勾選的才整案排除
  // （剩下的淨收款整筆當成不是自己的錢）。系統不自己判斷要排除哪些個案。
  const open = cashOpenCases().map(c => {
    const a = cashCaseActuals(c);
    const excluded = cashEstimateExcluded(c.code);
    const filled = excluded ? null : cashCaseEstimate(c, a);
    return { c, a, excluded, advance: false, e: excluded ? null : (filled || cashCaseAsIs(c, a)) };
  });
  const income = cashIncomeTax(today);
  const holdLine = (list, label) => {
    const pos = list.filter(x => x.a.held > 0.5);
    const neg = list.filter(x => x.a.held < -0.5);
    const detail = [pos.map(x => `${x.c.name} ${cashMoney(x.a.held)}`).join('；'),
      neg.length ? `公司先墊（未加回）：${neg.map(x => `${x.c.name} ${cashMoney(-x.a.held)}`).join('；')}` : ''].filter(Boolean).join('。');
    return mk('liability', '未結算個案', `${label}（${pos.length} 案）`, pos.reduce((s, x) => s + x.a.held, 0), detail || '沒有', 'auto');
  };
  const caseLines = (list, withFuture) => {
        const inc = list.filter(x => x.e);
    const out = list.filter(x => !x.e);
    // 公司開銷只分攤到列入的個案：整案排除的個案已經當成沒有利潤（剩下的錢整筆扣掉），不能再讓它分走開銷，
    // 不然列入個案的開銷變少、彭連的分潤算多。
    const run = cashEstimateRun(inc);
    const assetLines = [];
    const lines = [];
    const futureIn = inc.filter(x => x.e.futureUninvoiced > 0.5);
    const soonIn = futureIn.filter(x => x.e.row && x.e.row.soon);
    if (withFuture && inc.length) assetLines.push(mk('asset', '個案預估', `預估還可收（未開票，${futureIn.length} 案）`,
      futureIn.reduce((s, x) => s + x.e.futureUninvoiced, 0), (futureIn.map(x => `${x.c.name} ${cashMoney(x.e.futureUninvoiced)}${x.e.row?.soon ? '（90 天內收）' : ''}`).join('；') || '沒有'), 'auto',
      { in90: soonIn.reduce((s, x) => s + x.e.futureUninvoiced, 0) }));
    if (out.length) lines.push(holdLine(out, '排除個案淨收款'));
    const futureOut = inc.filter(x => x.e.remainingCost > 0.5);
    if (withFuture && inc.length) lines.push(mk('liability', '個案預估', `預估還要付（${futureOut.length} 案）`, futureOut.reduce((s, x) => s + x.e.remainingCost, 0),
      futureOut.map(x => `${x.c.name} ${cashMoney(x.e.remainingCost)}`).join('；') || '沒有', 'auto'));
    // 沒有排除任何個案：照結算規則。有排除的：只算列入個案的分潤，一樣扣已付薪資、已付分潤款和結案後抵扣
    // （排除的個案已整案當成不是自己的錢，夠蓋它們那份分潤）。
    const codes = new Set(inc.map(x => x.c.code));
    const caseRows = run ? run.caseRows.filter(x => codes.has(x.code)) : [];
    const complete = !!run && !out.length;
    const people = !run ? [] : run.rows.filter(r => r.person !== 'shower').map(r => {
      const fromCases = caseRows.reduce((t, x) => t + x.caseNet * (Number(x.ratios?.[r.person]) || 0), 0);
      // 每個人只算一個總數：應分 − 已領薪資 − 已領分潤款（所有還沒結算的預支，不管對應哪個個案）。
      // 正數＝還沒付給他；負數＝已領超過（之後的分潤先扣），照實列出。
      const net = complete ? r.net : fromCases;
      const bonus = typeof psUnsettledProfitPayables === 'function'
        ? psUnsettledProfitPayables(r.person, null).reduce((t, p) => t + (Number(p.amount) || 0), 0) : (Number(r.bonus) || 0);
      const available = net - (Number(r.salary) || 0) - bonus;
      const adjustment = Math.min(Math.max(0, available), Number(r.outstandingAdjustment) || 0);
      const owed = available - adjustment;
      return { person: r.person, name: r.name, owed, net, bonus,
        detail: `應分 ${cashMoney(net)} − 已領薪資 ${cashMoney(r.salary)} − 已領分潤款 ${cashMoney(bonus)}${adjustment ? ` − 結案後抵扣 ${cashMoney(adjustment)}` : ''} ＝ ${owed < -0.5 ? `已領超過 ${cashMoney(-owed)}（之後的分潤先扣）` : `還沒付 ${cashMoney(owed)}`}` };
    }).filter(r => Math.abs(r.net) > 0.5 || Math.abs(r.owed) > 0.5);
    // 已領超過（負數）照實列出，但 90 天內不會有錢收回來（只從之後的分潤扣），今日可動用不加。
    people.forEach(r => lines.push(mk('liability', '未領分潤', `${r.name} 分潤${r.owed < -0.5 ? '已領超過' : '還沒付'}`, r.owed, r.detail, 'auto',
      r.owed < 0 ? { due90: 0 } : {})));
    const taxDue90 = income.rows.filter(t => `${Number(t.year) + 1}-05-31` <= end90).reduce((s2, t) => s2 + t.owed, 0);
    lines.push(mk('liability', '稅金', '預留營所稅', income.formal,
      income.rows.map(t => `${t.year} 年發票（含稅）${cashMoney(t.invoice)} × ${(t.rate * 100).toFixed(1).replace(/\.0$/, '')}% ＝ ${cashMoney(t.estimate)}，已繳 ${cashMoney(t.paid)}，還要繳 ${cashMoney(t.owed)}`).join('；')
        + '（各個案結算預留的營所稅已留在公司，不另外扣）', 'auto', { due90: taxDue90 }));
    const shower = run ? run.rows.find(r => r.person === 'shower') : null;
    const myShare = complete ? shower.net + (Number(run.companyRetained) || 0)
      : caseRows.reduce((t, x) => t + x.caseNet * (Number(x.ratios?.shower) || 0), 0);
    return { assetLines, lines, run, people, complete, caseRows, inc, out, myShare };
  };
  const withAssets = (extraAssets, extraLiabilities) => {
    const lines = [...base];
    lines.splice(lines.filter(l => l.side === 'asset').length, 0, ...extraAssets);
    return [...lines, ...extraLiabilities];
  };
  const E = caseLines(open, true);
  const estLines = withAssets(E.assetLines, E.lines);
  const withEst = E.inc;
  const noEst = E.out;
  const run = E.run;
  const people = E.people;
  const complete = E.complete;
  const estCaseRows = E.caseRows;

  const months = Math.max(0, Number(CASH_SETTINGS.reserveMonths) || 0);
  const ownerDraw = Math.max(0, Number(CASH_SETTINGS.ownerMonthlyDraw) || 0);
  const overhead = cashMonthlyOverhead(today);
  const safety = Math.round(months * (overhead.average + ownerDraw));
  const totals = lines => {
    const assets = lines.filter(l => l.side === 'asset').reduce((s, l) => s + l.amount, 0);
    const liabilities = lines.filter(l => l.side === 'liability').reduce((s, l) => s + l.amount, 0);
    return { lines, assets, liabilities, own: assets - liabilities, safety, available: assets - liabilities - safety };
  };
  const caseNet = Object.fromEntries(estCaseRows.map(x => [x.code, x]));
  const myShare = E.myShare;
  // 主畫面和 estimate（給舊的結算紀錄欄位）各一份明細陣列，股東往來等外掛加行時才不會加兩次。
  return { today, ...totals([...estLines]), estimate: totals(estLines), months, ownerDraw, overhead, safePeople: E.people, safeMyShare: E.myShare,
    open: open.map(x => ({ ...x, mine: caseNet[x.c.code] ? caseNet[x.c.code].caseNet * (Number(caseNet[x.c.code].ratios?.shower) || 0) : null })),
    run, people, complete, myShare, noEstimate: noEst.map(x => x.c), advance: open.filter(x => x.advance).map(x => x.c), safeExcluded: noEst.map(x => x.c), asIs: withEst.filter(x => x.e.asIs).map(x => x.c), staleEstimates: withEst.filter(x => x.e.stale).map(x => x.c), overEstimates: withEst.filter(x => x.e.overCost).map(x => x.c),
    vatOverdue: vat.filter(r => r.overdueUnrecorded) };
}

// ── 寫入：項目、登錄本期、設定（只有 shower／nc） ──
function cashRequire() {
  if (cashCanManage()) return true;
  showToast(cashCanAccess() ? '您只有查看權限，不能修改資金試算' : '您沒有此功能的權限', 'error');
  return false;
}

function cashCreateDefaults() {
  if (!cashRequire() || CASH_ITEMS.length) return;
  CASH_DEFAULT_ITEMS.forEach(d => {
    const row = { id: cashItemNextId++, amount: 0, asOfDate: '', include: true, monthlyPayment: 0, note: '', ...d };
    touchRowMeta(row, true);
    CASH_ITEMS.push(row);
  });
  recordAuditLog('create', 'cashItem', 'defaults', null, auditClone(CASH_ITEMS), { targetLabel: '資金試算預設項目', riskLevel: 'medium' });
  saveData();
  cashRender();
  showToast('已建立預設項目，請填入金額', 'success');
}

function cashStartEditItem(id) {
  if (!cashRequire()) return;
  cashEditingItemId = id;
  cashRender();
}

function cashSaveItem() {
  if (!cashRequire()) return;
  const v = id => document.getElementById(id)?.value ?? '';
  const kind = v('cash-item-kind');
  const name = v('cash-item-name').trim();
  if (!CASH_KINDS[kind]) { showToast('請選擇項目類型', 'error'); return; }
  if (!name) { showToast('請填寫項目名稱', 'error'); return; }
  const fields = {
    kind, name, note: v('cash-item-note').trim(),
    include: document.getElementById('cash-item-include')?.checked !== false,
    coop: kind === 'account' && !!document.getElementById('cash-item-coop')?.checked,
    monthlyPayment: ['lease', 'loan'].includes(kind) ? (cashParseStrict(v('cash-item-monthly')).ok ? cashParseStrict(v('cash-item-monthly')).value : (kind === 'loan' && cashParseStrict(v('cash-item-monthly')).blank ? 0 : NaN)) : 0,
    payDay: ['lease', 'loan'].includes(kind) ? Math.min(Math.max(parseInt(v('cash-item-payday')) || 1, 1), 28) : undefined,
    lastPayMonth: ['lease', 'loan'].includes(kind) ? v('cash-item-last') : undefined,
  };
  if (kind === 'loan' && !(fields.monthlyPayment >= 0)) { showToast('借款每月還款只填數字（例：80,000），不知道可以空白', 'error'); return; }
  if (kind === 'lease' && !(fields.monthlyPayment > 0)) { showToast('租賃請填每期金額（只填數字，例：63,760）', 'error'); return; }
  const existing = cashEditingItemId !== 'new' ? CASH_ITEMS.find(i => String(i.id) === String(cashEditingItemId)) : null;
  if (existing) {
    const before = auditClone(existing);
    Object.assign(existing, fields);
    touchRowMeta(existing);
    recordAuditLog('update', 'cashItem', existing.id, before, auditClone(existing), { targetLabel: existing.name, riskLevel: 'medium' });
  } else {
    const row = { id: cashItemNextId++, amount: 0, asOfDate: '', ...fields };
    touchRowMeta(row, true);
    CASH_ITEMS.push(row);
    recordAuditLog('create', 'cashItem', row.id, null, auditClone(row), { targetLabel: row.name, riskLevel: 'medium' });
  }
  cashEditingItemId = null;
  saveData();
  cashRender();
  showToast('項目已儲存 ✓', 'success');
}

function cashDeleteItem(id) {
  if (!cashRequire()) return;
  const row = CASH_ITEMS.find(i => String(i.id) === String(id));
  if (!row || !confirm(`確定刪除「${row.name}」？已存的各期紀錄不受影響。`)) return;
  CASH_ITEMS.splice(CASH_ITEMS.indexOf(row), 1);
  auditDeletedRow('cashItem', row, row.name);
  cashEditingItemId = null;
  saveData();
  cashRender();
}

function cashSaveSettings() {
  if (!cashRequire()) return;
  const draw = cashParseStrict(document.getElementById('cash-set-draw')?.value);
  if (!draw.ok || draw.value < 0) { showToast(draw.blank ? '請填老闆每月領款（沒有就填 0）' : `老闆每月領款「${draw.raw}」看不懂，請只填數字（例：200,000）`, 'error'); return; }
  const before = { ...CASH_SETTINGS };
  CASH_SETTINGS = {
    ...CASH_SETTINGS,
    reserveMonths: Math.min(Math.max(parseInt(document.getElementById('cash-set-months')?.value) || 0, 0), 24),
    ownerMonthlyDraw: draw.value,
  };
  recordAuditLog('update', 'cashSettings', 'settings', before, { ...CASH_SETTINGS }, { targetLabel: '資金試算安全水位', riskLevel: 'medium' });
  saveData();
  cashRender();
  showToast('安全水位設定已儲存 ✓', 'success');
}

// 儲存銀行餘額：只更新手動項目的金額與餘額日期，不存成一期。
function cashSaveBalances() {
  if (!cashRequire()) return;
  const date = document.getElementById('cash-snap-date')?.value || cashToday();
  if (date > cashToday()) { showToast('餘額日期不能是未來日期', 'error'); return; }
  const parsed = {};
  const errors = [];
  CASH_ITEMS.forEach(i => {
    const el = document.getElementById(`cash-val-${i.id}`);
    if (!el) return;
    const p = cashParseStrict(el.value);
    const bad = msg => { errors.push(msg); el.style.borderColor = 'var(--error)'; };
    if (p.blank) return bad(`「${i.name}」沒填金額（沒有就填 0）`);
    if (!p.ok) return bad(`「${i.name}」的「${p.raw}」看不懂，請只填數字（例：300,000）`);
    if (p.value < 0 && i.kind !== 'account') return bad(`「${i.name}」不能是負數`);
    parsed[i.id] = p.value;
  });
  if (errors.length) { showToast(errors[0] + (errors.length > 1 ? `（還有 ${errors.length - 1} 項）` : ''), 'error'); return; }
  const before = auditClone(CASH_ITEMS);
  const savedAt = new Date().toISOString();
  CASH_ITEMS.forEach(i => {
    if (!Object.prototype.hasOwnProperty.call(parsed, i.id)) return;
    const value = parsed[i.id];
    if (i.kind === 'lease') {
      if (value !== cashLeaseRemaining(i)) { i.amount = value; i.asOfDate = date; }
    } else {
      i.amount = value;
      i.asOfDate = date;
    }
    i.balanceSavedAt = savedAt;
    touchRowMeta(i);
  });
  Object.keys(cashDrafts).forEach(k => { if (k !== 'note') delete cashDrafts[k]; });
  recordAuditLog('update', 'cashItem', 'balances', before, auditClone(CASH_ITEMS), { targetLabel: `資金試算 銀行餘額 ${date}`, riskLevel: 'medium' });
  saveData();
  cashRender();
  showToast(`銀行餘額已儲存（${date}）✓`, 'success');
}

// 最近一次儲存銀行餘額的時間（舊資料沒有 balanceSavedAt 就用項目的更新時間）。
function cashBalanceSavedAt() {
  return CASH_ITEMS.filter(i => ['account', 'loan'].includes(i.kind) && i.include !== false)
    .map(i => i.balanceSavedAt || i.updatedAt || i.createdAt || '').filter(Boolean).sort().pop() || '';
}

// 儲存銀行餘額之後才記的收款／付款（可能還沒反映在銀行餘額裡）。
function cashMovesSince(since = cashBalanceSavedAt()) {
  if (!since) return [];
  const caseName = code => (typeof CASES !== 'undefined' ? CASES.find(c => c.code === code)?.name : '') || code || '';
  const moves = [];
  (typeof RECEIVABLES !== 'undefined' ? RECEIVABLES : []).forEach(x => {
    const amount = Math.round(Number(x.collectAmt) || 0);
    if (!(amount > 0) || String(x.updatedAt || x.createdAt || '') <= since || cashIsCoop(x.case)) return;
    moves.push({ kind: 'in', id: x.id, date: x.collectDate || '', amount, label: [x.caseName || caseName(x.case), x.item].filter(Boolean).join(' '), at: x.updatedAt || x.createdAt });
  });
  (typeof PAYABLES !== 'undefined' ? PAYABLES : []).forEach(x => {
    if (x.status !== 'paid' || x.transferToLoanCase || String(x.updatedAt || x.createdAt || '') <= since || cashIsCoop(x.case)) return;
    moves.push({ kind: 'out', id: x.id, date: x.doneDate || x.transferDate || '', amount: Math.round(Number(x.amount) || 0), label: [x.vendor, x.summary].filter(Boolean).join(' '), at: x.updatedAt || x.createdAt });
  });
  return moves.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

function cashPendingDrafts() {
  return CASH_ITEMS.filter(i => Object.prototype.hasOwnProperty.call(cashDrafts, i.id) && cashParse(cashDrafts[i.id]) !== Math.round(cashItemValue(i))).length;
}

function cashFmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${localDateKey(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// 本期結算：全部帳確認過後，把當下整份試算凍結成一期。
function cashOpenSettle() {
  if (!cashRequire()) return;
  if (!CASH_ITEMS.length) { showToast('還沒有資金項目', 'error'); return; }
  const pending = cashPendingDrafts();
  if (pending) { showToast(`有 ${pending} 項金額還沒儲存，請先按「儲存銀行餘額」`, 'error'); return; }
  const pendingEst = cashPendingEstDrafts();
  if (pendingEst) { showToast(`有 ${pendingEst} 個個案預估還沒存，請先按該列的「存」`, 'error'); return; }
  const r = cashCompute();
  const savedAt = cashBalanceSavedAt();
  const moves = cashMovesSince(savedAt);
  const asOf = CASH_ITEMS.filter(i => ['account', 'loan'].includes(i.kind) && i.include !== false).map(i => i.asOfDate || '').filter(Boolean).sort();
  const inSum = moves.filter(m => m.kind === 'in').reduce((t, m) => t + m.amount, 0);
  const outSum = moves.filter(m => m.kind === 'out').reduce((t, m) => t + m.amount, 0);
  const row = (label, value, color = 'var(--text)') => `<div style="display:flex;justify-content:space-between;gap:12px;padding:3px 0"><span>${label}</span><b style="font-family:'DM Mono',monospace;color:${color}">${value}</b></div>`;
  const checks = [];
  checks.push(`銀行餘額：${asOf.length ? (asOf[0] === asOf[asOf.length - 1] ? `餘額日期 ${cashEsc(asOf[0])}` : `餘額日期 ${cashEsc(asOf[0])}～${cashEsc(asOf[asOf.length - 1])}`) : '還沒登錄'}，${savedAt ? `${cashEsc(cashFmtTime(savedAt))} 儲存` : '還沒儲存'}`);
  if (r.noEstimate.length) checks.push(`${r.noEstimate.length} 個未結算個案取消「列入」、整案排除（${r.noEstimate.map(c => cashEsc(c.name)).join('、')}）`);
  if (r.asIs.length) checks.push(`${r.asIs.length} 個未結算個案沒填預估，照目前已收、已付的數字算（當作已經收完付完）`);
  if (r.overEstimates.length) checks.push(`${r.overEstimates.map(c => cashEsc(c.name)).join('、')} 已記成本超過預估`);
  if (r.staleEstimates.length) checks.push(`${r.staleEstimates.map(c => cashEsc(c.name)).join('、')} 的預估超過 30 天沒更新`);
  if (r.vatOverdue.length) checks.push(`營業稅 ${r.vatOverdue.map(v => cashEsc(v.period)).join('、')} 已過申報期但沒登錄繳納，先當作未繳`);
  const moveList = moves.length ? `<div style="margin-top:10px;border:1px solid var(--warning);border-radius:8px;padding:10px 12px;background:var(--warning-bg,rgba(200,150,0,.08))">
      <div style="font-weight:600;margin-bottom:6px">⚠ 儲存銀行餘額之後又記了 ${moves.length} 筆收付款（收 ${cashMoney(inSum)}／付 ${cashMoney(outSum)}）</div>
      <div style="max-height:160px;overflow:auto;font-size:11px;line-height:1.7">${moves.map(m => `<div style="display:flex;justify-content:space-between;gap:10px"><span>${m.kind === 'in' ? '收款' : '付款'} #${cashEsc(m.id)} ${cashEsc(m.date)} ${cashEsc(m.label)}</span><span style="font-family:'DM Mono',monospace;color:${m.kind === 'in' ? 'var(--success)' : 'var(--error)'}">${m.kind === 'in' ? '+' : '−'}${cashMoney(m.amount)}</span></div>`).join('')}</div>
      <div style="font-size:11px;color:var(--text2);margin-top:6px">如果這些錢還沒算進銀行餘額，請先取消，更新銀行餘額後按「儲存銀行餘額」。</div>
      <label style="display:flex;gap:6px;align-items:center;margin-top:8px;font-size:12px"><input type="checkbox" id="cash-settle-moves-ok">這些收付款都已經反映在銀行餘額裡</label>
    </div>` : '<div style="margin-top:10px;font-size:11px;color:var(--text3)">儲存銀行餘額之後沒有新的收付款。</div>';
  document.getElementById('cash-settle-body').innerHTML = `
    <div style="font-size:12px;line-height:1.7;margin-bottom:10px">${checks.map(c => '・' + c).join('<br>')}</div>
    <div style="border:1px solid var(--border);border-radius:8px;padding:8px 12px;background:var(--surface2);font-size:12px">
      ${row('銀行餘額＋還沒收的', cashMoney(r.assets), 'var(--success)')}${row('還沒付的', cashMoney(r.liabilities), 'var(--error)')}
      ${row('自有資金', cashMoney(r.own), r.own < 0 ? 'var(--error)' : 'var(--success)')}${row('可動用金額', cashMoney(r.available), r.available < 0 ? 'var(--error)' : 'var(--accent)')}
    </div>
    ${moveList}
    <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap">
      <label style="font-size:11px;color:var(--text3)">結算日（固定當天）<br><input class="form-input" id="cash-settle-date" type="date" value="${r.today}" min="${r.today}" max="${r.today}" readonly disabled></label>
      <label style="font-size:11px;color:var(--text3);flex:1;min-width:200px">備註<br><input class="form-input" id="cash-settle-note" placeholder="例：11 月底結算，帳已核對"></label>
    </div>`;
  document.getElementById('cash-settle-body').dataset.moves = String(moves.length);
  openModal('modal-cash-settle');
}

function cashConfirmSettle() {
  if (!cashRequire()) return;
  const pending = cashPendingDrafts() + cashPendingEstDrafts();
  if (pending) { showToast(`有 ${pending} 項金額還沒儲存，請先儲存`, 'error'); return; }
  // 結算存的是現在算出來的數字，日期一律用當天（不能補登過去的期別，免得把今天的數字標成過去的日期）。
  const date = cashToday();
  const savedAt = cashBalanceSavedAt();
  const moves = cashMovesSince(savedAt);
  if (moves.length && !document.getElementById('cash-settle-moves-ok')?.checked) { showToast('請確認餘額儲存後的收付款都已反映在銀行餘額，或先更新銀行餘額', 'error'); return; }
  const result = cashCompute();
  const snap = {
    id: cashSnapNextId++, date, note: (document.getElementById('cash-settle-note')?.value || '').trim(),
    lines: result.lines, assets: result.assets, liabilities: result.liabilities, own: result.own,
    safety: result.safety, available: result.available, reserveMonths: result.months, ownerMonthlyDraw: result.ownerDraw,
    overheadAverage: Math.round(result.overhead.average), balanceSavedAt: savedAt, movesAfterBalance: moves.length,
    estimate: { lines: result.estimate.lines, assets: result.estimate.assets, liabilities: result.estimate.liabilities, own: result.estimate.own, available: result.estimate.available, myShare: Math.round(result.myShare), cases: result.open.filter(x => x.e).length },
  };
  touchRowMeta(snap, true);
  CASH_SNAPSHOTS.push(snap);
  recordAuditLog('create', 'cashSnapshot', snap.id, null, auditClone(snap), { targetLabel: `資金試算結算 ${date}`, riskLevel: 'high' });
  closeModal('modal-cash-settle');
  saveData();
  cashRender();
  showToast(`已完成 ${date} 結算 ✓`, 'success');
}

// ── 個案預估：輸入「還可收／還要付」，存成最終總收款／總成本，之後記收付款會自動遞減 ──
function cashPendingEstDrafts() {
  return Object.keys(cashDrafts).filter(k => /^est[RC]:/.test(k)).map(k => k.slice(5)).filter((v, i, a) => a.indexOf(v) === i).filter(code => {
    const c = CASES.find(x => x.code === code);
    if (!c) return false;
    const e = cashCaseEstimate(c);
    const cur = { R: e ? Math.round(e.remainingRevenue) : null, C: e ? Math.round(e.remainingCost) : null };
    return ['R', 'C'].some(k => {
      const key = `est${k}:${code}`;
      if (!Object.prototype.hasOwnProperty.call(cashDrafts, key)) return false;
      const raw = String(cashDrafts[key]).trim();
      return cur[k] == null ? raw !== '' : (raw === '' || cashParse(raw) !== cur[k]);
    });
  }).length;
}

function cashSaveEstimate(code) {
  if (!cashRequire()) return;
  const c = CASES.find(x => x.code === code);
  if (!c || !cashOpenCases().includes(c)) { showToast('這個個案已經結算，不需要預估', 'error'); return; }
  const rEl = document.getElementById(`cash-est-r-${code}`);
  const cEl = document.getElementById(`cash-est-c-${code}`);
  const rRaw = String(rEl?.value ?? '').trim();
  const cRaw = String(cEl?.value ?? '').trim();
  if (rRaw === '' || cRaw === '') { showToast('請填「預估還可收」和「預估還要付」（沒有就填 0）', 'error'); return; }
  const pR = cashParseStrict(rRaw), pC = cashParseStrict(cRaw);
  if (!pR.ok || !pC.ok) { showToast(`預估金額「${!pR.ok ? rRaw : cRaw}」看不懂，請只填數字（例：300,000）`, 'error'); return; }
  const remR = pR.value;
  const remC = pC.value;
  if (remR < 0 || remC < 0) { showToast('預估金額不能是負數', 'error'); return; }
  const a = cashCaseActuals(c);
  const existing = cashEstimateRow(code);
  const before = existing ? auditClone(existing) : null;
  const fields = { caseCode: code, caseName: c.name, finalRevenue: Math.round(a.collected + remR), finalCost: Math.round(a.recordedCost + remC),
    baseCollected: Math.round(a.collected), baseCost: Math.round(a.recordedCost), date: cashToday() };
  if (existing) {
    Object.assign(existing, fields);
    touchRowMeta(existing);
    recordAuditLog('update', 'cashEstimate', existing.id, before, auditClone(existing), { targetLabel: `${c.name} 預估：還可收 ${cashMoney(remR)}、還要付 ${cashMoney(remC)}`, riskLevel: 'medium' });
  } else {
    const row = { id: cashEstNextId++, ...fields };
    touchRowMeta(row, true);
    CASH_ESTIMATES.push(row);
    recordAuditLog('create', 'cashEstimate', row.id, null, auditClone(row), { targetLabel: `${c.name} 預估：還可收 ${cashMoney(remR)}、還要付 ${cashMoney(remC)}`, riskLevel: 'medium' });
  }
  delete cashDrafts[`estR:${code}`];
  delete cashDrafts[`estC:${code}`];
  saveData();
  cashRender();
  showToast(`${c.name} 預估已儲存 ✓`, 'success');
}

function cashSetEstimateSoon(code, on) {
  if (!cashRequire()) { cashRender(); return; }
  const row = cashEstimateRow(code);
  if (!row) { showToast('先存預估才能勾「90 天內收」', 'error'); cashRender(); return; }
  const before = auditClone(row);
  row.soon = !!on;
  touchRowMeta(row);
  recordAuditLog('update', 'cashEstimate', row.id, before, auditClone(row), { targetLabel: `${row.caseName || code} 預估還可收${on ? '' : '不'}在 90 天內收`, riskLevel: 'low' });
  saveData();
  cashRender();
}

function cashClearEstimate(code) {
  if (!cashRequire()) return;
  const row = cashEstimateRow(code);
  if (!row || !confirm(`清除「${row.caseName || code}」的預估？清除後${cashEstimateExcluded(code) ? '這個案仍整案排除' : '這個案照目前已收、已付的數字算'}。`)) return;
  CASH_ESTIMATES.splice(CASH_ESTIMATES.indexOf(row), 1);
  auditDeletedRow('cashEstimate', row, `${row.caseName || code} 預估`);
  delete cashDrafts[`estR:${code}`];
  delete cashDrafts[`estC:${code}`];
  saveData();
  cashRender();
  showToast('已清除預估', 'success');
}

function cashSetLineMode(mode) {
  cashLineMode = mode === 'est' ? 'est' : 'safe';
  cashRender();
}

function cashDeleteSnapshot(id) {
  if (!cashRequire()) return;
  const row = CASH_SNAPSHOTS.find(s => String(s.id) === String(id));
  if (!row || !confirm(`確定刪除 ${row.date} 這次結算的紀錄？`)) return;
  CASH_SNAPSHOTS.splice(CASH_SNAPSHOTS.indexOf(row), 1);
  auditDeletedRow('cashSnapshot', row, `資金試算 ${row.date}`);
  if (String(cashViewSnapshotId) === String(id)) cashViewSnapshotId = null;
  saveData();
  cashRender();
}

function cashViewSnapshot(id) {
  cashViewSnapshotId = String(cashViewSnapshotId) === String(id) ? null : id;
  cashRender();
}

function cashSortedSnapshots() {
  return CASH_SNAPSHOTS.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || (Number(b.id) - Number(a.id)));
}

// ── 畫面 ──
function cashLinesTable(lines, title, total, color) {
  const rows = lines.map(l => `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:7px 12px;font-size:12px">${cashEsc(l.label)}${l.source === 'auto' ? ' <span style="font-size:10px;color:var(--accent)">自動</span>' : ''}
        ${l.detail ? `<div style="font-size:10px;color:var(--text3);margin-top:2px;line-height:1.5">${cashEsc(l.detail)}</div>` : ''}</td>
      <td style="padding:7px 12px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;white-space:nowrap">${cashMoney(l.amount)}</td>
    </tr>`).join('') || '<tr><td colspan="2" style="padding:12px;color:var(--text3);font-size:12px;text-align:center">沒有項目</td></tr>';
  return `<div style="flex:1;min-width:300px;border:1px solid var(--border);border-radius:8px;overflow:hidden">
    <div style="padding:10px 12px;background:var(--surface2);font-size:13px;font-weight:600">${title}</div>
    <table style="width:100%;border-collapse:collapse"><tbody>${rows}</tbody>
      <tfoot><tr style="border-top:2px solid var(--border2);font-weight:700"><td style="padding:8px 12px">小計</td>
      <td style="padding:8px 12px;text-align:right;font-family:'DM Mono',monospace;color:${color}">${cashMoney(total)}</td></tr></tfoot></table>
  </div>`;
}

// 合作案專戶：餘額、合作案還沒收、還要付、還要轉國泰的稅、還沒分配（都不算宇德的錢，只列出來看）。
function cashCoopSectionHtml() {
  if (typeof coopLedger !== 'function') return '';
  const accounts = CASH_ITEMS.filter(i => i && i.kind === 'account' && i.coop);
  const cases = CASES.filter(c => coopIsCase(c));
  if (!accounts.length && !cases.length) return '';
  const rows = cases.map(c => ({ c, l: coopLedger(c) }));
  const sum = f => rows.reduce((t, x) => t + (Number(f(x.l)) || 0), 0);
  const tax = l => l.vatRows.reduce((t, r) => t + r.remaining, 0) + l.itRemaining;
  const share = l => l.partners.reduce((t, p) => t + p.remaining + p.scheduled, 0);
  const cell = (label, value, sub = '') => `<div style="min-width:130px"><div style="font-size:11px;color:var(--text3)">${label}</div><div style="font-size:15px;font-weight:700;font-family:'DM Mono',monospace">${value}</div>${sub ? `<div style="font-size:10px;color:var(--text3)">${sub}</div>` : ''}</div>`;
  return `<div class="card" style="padding:12px 14px;margin-bottom:14px;border-left:3px solid #d4a373">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap"><b style="font-size:13px">合作案專戶</b>
      <span style="font-size:11px;color:var(--text3);flex:1">合作案的錢，不算進上面宇德的自有資金和今日可動用。已轉進國泰、還沒繳的合作案稅款，在下面「稅金」扣。</span>
      ${typeof coopLevel === 'function' && coopLevel() !== 'none' ? '<button class="btn btn-ghost btn-sm" onclick="navTo(\'coop\')">合作案 →</button>' : ''}</div>
    <div style="display:flex;gap:18px;flex-wrap:wrap">
      ${cell('專戶餘額', cashMoney(accounts.reduce((t, i) => t + cashItemValue(i), 0)), accounts.map(i => `${cashEsc(i.name)}${i.asOfDate ? ` ${i.asOfDate}` : '（尚未登錄）'}`).join('、') || '還沒勾合作案專戶')}
      ${cell('還沒收', cashMoney(sum(l => l.uncollected)), `${rows.length} 案`)}
      ${cell('還要付成本', cashMoney(sum(l => l.costOpen)))}
      ${cell('還要轉國泰的稅', cashMoney(sum(tax)))}
      ${cell('還沒分配', cashMoney(sum(share)), '含宇德那份')}
    </div></div>`;
}

// 「未領分潤」跟淨利潤儀表為什麼不同：逐個案對照。淨利潤儀表＝到今天實際已收、已付；資金試算＝收完付完後的預估。
function cashShareCompare() {
  if (typeof psComputeData !== 'function') return null;
  const ps = psComputeData();
  const open = cashOpenCases().map(c => {
    const a = cashCaseActuals(c);
    const excluded = cashEstimateExcluded(c.code);
    const filled = excluded ? null : cashCaseEstimate(c, a);
    return { c, a, excluded, filled, e: excluded ? null : (filled || cashCaseAsIs(c, a)) };
  });
  const run = cashEstimateRun(open.filter(x => x.e));
  if (!run) return null;
  const people = ps.rows.filter(r => r.person !== 'shower' && ps.caseRows.some(c => Number(c.ratios?.[r.person]) > 0)).map(r => ({ person: r.person, name: r.name }));
  if (!people.length) return null;
  const P = Object.fromEntries(ps.caseRows.map(c => [c.code, c]));
  const C = Object.fromEntries(run.caseRows.map(c => [c.code, c]));
  const share = (row, person) => row ? (Number(row.caseNet) || 0) * (Number(row.ratios?.[person]) || 0) : 0;
  const cases = open.map(x => {
    const p = P[x.c.code];
    const c = x.excluded ? null : C[x.c.code];
    const diffs = people.map(m => share(c, m.person) - share(p, m.person));
    // 跟 cashEstimateRun 一樣：還可收當成已收；還要付＋已記未付當成已付。
    const rev = Number(x.e?.remainingRevenue) || 0, cost = Number(x.e?.remainingCost) || 0, unpaid = x.excluded ? 0 : Number(x.a?.unpaidCost) || 0;
    const parts = [];
    if (rev > 0.5) parts.push(x.filled ? `還可收 ${cashMoney(rev)}` : `已開發票未收 ${cashMoney(rev)} 算成收入`);
    if (cost > 0.5) parts.push(`還要付 ${cashMoney(cost)}`);
    if (unpaid > 0.5) parts.push(`已記還沒付的成本 ${cashMoney(unpaid)} 算成已付`);
    let reason, kind;
    if (x.excluded) { reason = '取消「列入」，資金試算不算這案的分潤'; kind = 'main'; }
    else if (parts.length) { reason = (x.filled ? '有填預估：' : '沒填預估：') + parts.join('、'); kind = 'main'; }
    else { reason = '公司開銷照毛利分攤，其他個案毛利變動，這案分到的開銷跟著變'; kind = 'oh'; }
    return { name: x.c.name, code: x.c.code, reason, kind, psNet: p ? p.caseNet : 0, cashNet: c ? c.caseNet : 0, diffs };
  }).filter(x => x.diffs.some(d => Math.abs(d) > 0.5));
  const size = x => x.diffs.reduce((t, d) => t + Math.abs(d), 0);
  const main = cases.filter(x => x.kind === 'main').sort((a, b) => size(b) - size(a));
  const oh = cases.filter(x => x.kind === 'oh');
  // 合計跟兩邊實際顯示的數字一致：淨利潤儀表用每人分潤（含沒分攤到個案的公司開銷）；資金試算跟「未領分潤」一樣，
  // 沒有排除個案時用每人分潤，有排除時只加列入個案的分潤。對不上個案的差額另列一行。
  const complete = !open.some(x => x.excluded);
  const totals = people.map((m, i) => {
    const psNet = Number(ps.rows.find(r => r.person === m.person)?.net) || 0;
    const cashNet = complete ? Number(run.rows.find(r => r.person === m.person)?.net) || 0
      : open.filter(x => !x.excluded).reduce((t, x) => t + share(C[x.c.code], m.person), 0);
    const caseDiff = cases.reduce((t, x) => t + x.diffs[i], 0);
    return { ...m, psNet, cashNet, otherDiff: cashNet - psNet - caseDiff };
  });
  return { people, totals, main, oh, ohDiffs: people.map((m, i) => oh.reduce((t, x) => t + x.diffs[i], 0)) };
}

function cashShareCompareHtml() {
  const note = `<div style="padding:8px 12px;font-size:12px;color:var(--text2);line-height:1.6">下面「未領分潤」的應分＝<b>個案全部收完、付完之後</b>的預估分潤：有填預估的個案算入還可收、還要付；沒填的把已開發票未收算成收入；取消「列入」的個案不算。淨利潤儀表的分潤只算到<b>今天實際已收、已付</b>，所以兩邊數字會不同。</div>`;
  let d = null;
  try { d = cashShareCompare(); } catch (e) { console.warn('cashShareCompare failed', e); }
  const wrap = inner => `<div id="cash-share-compare" style="border:1px solid var(--border);border-radius:8px;background:var(--surface2);margin-bottom:16px">${inner}</div>`;
  if (!d) return wrap(note);
  const td = 'padding:6px 10px;border-top:1px solid var(--border);font-size:12px';
  const num = v => `<td style="${td};text-align:right;white-space:nowrap;font-family:'DM Mono',monospace;color:${v < -0.5 ? 'var(--error)' : v > 0.5 ? 'var(--success)' : 'var(--text3)'}">${v > 0.5 ? '+' : ''}${cashMoney(v)}</td>`;
  const plain = v => `<td style="${td};text-align:right;white-space:nowrap;font-family:'DM Mono',monospace">${cashMoney(v)}</td>`;
  const head = `<tr>${['個案', '差在哪裡', ...d.people.map(m => cashEsc(m.name))].map((h, i) => `<th style="padding:6px 10px;font-size:11px;color:var(--text3);text-align:${i > 1 ? 'right' : 'left'};white-space:nowrap">${h}</th>`).join('')}</tr>`;
  const rows = d.main.map(x => `<tr><td style="${td};font-weight:600">${cashEsc(x.name)}</td><td style="${td};color:var(--text2)">${cashEsc(x.reason)}<div style="color:var(--text3);font-size:11px">個案淨利：淨利潤儀表 ${cashMoney(x.psNet)} → 資金試算 ${cashMoney(x.cashNet)}</div></td>${x.diffs.map(num).join('')}</tr>`).join('')
    + (d.oh.length ? `<tr><td style="${td};font-weight:600">其他 ${d.oh.length} 案</td><td style="${td};color:var(--text2)">公司開銷照毛利分攤，上面幾案毛利變動，這些案分到的開銷跟著變</td>${d.ohDiffs.map(num).join('')}</tr>` : '')
    + (d.totals.some(t => Math.abs(t.otherDiff) > 0.5) ? `<tr><td style="${td};font-weight:600">沒分攤到個案的開銷</td><td style="${td};color:var(--text2)">個案都沒有毛利可分攤時，公司開銷直接從每個人的分潤扣，兩邊扣的不一樣</td>${d.totals.map(t => num(t.otherDiff)).join('')}</tr>` : '');
  const foot = `<tr style="background:var(--surface)"><td style="${td};font-weight:700" colspan="2">淨利潤儀表的分潤（到今天）</td>${d.totals.map(t => plain(t.psNet)).join('')}</tr>`
    + `<tr style="background:var(--surface)"><td style="${td};font-weight:700" colspan="2">差額合計</td>${d.totals.map(t => num(t.cashNet - t.psNet)).join('')}</tr>`
    + `<tr style="background:var(--surface)"><td style="${td};font-weight:700" colspan="2">資金試算的應分（收完付完）</td>${d.totals.map(t => plain(t.cashNet)).join('')}</tr>`;
  return wrap(`${note}<details style="border-top:1px solid var(--border)"><summary style="padding:8px 12px;font-size:12px;font-weight:600;cursor:pointer">逐個案對照：為什麼跟淨利潤儀表不同</summary><div style="overflow-x:auto;background:var(--surface)"><table style="width:100%;border-collapse:collapse">${head}${rows}${foot}</table></div></details>`);
}

function cashRender() {
  const container = document.getElementById('cash-container');
  if (!container) return;
  if (!cashCanAccess()) { container.innerHTML = ''; return; }
  const r = cashCompute();
  const snaps = cashSortedSnapshots();
  const last = snaps[0];
  const diff = last ? r.own - (Number(last.own) || 0) : null;
  // 今日可動用：只用已登錄的銀行餘額，扣掉所有還沒付的和安全水位；已開發票未收、預估還可收都不算。
  const w90 = cashWithin90(r);
  const todayBank = w90.bank;
  const todayAvailable = w90.available;
  const kpi = (label, value, sub, color = 'var(--text)') => `<div class="kpi-card"><div class="kpi-label">${label}</div><div class="kpi-val" style="font-size:20px;color:${color}">${value}</div><div class="kpi-sub">${sub}</div></div>`;
  const warnings = [];
  if (!CASH_ITEMS.length) warnings.push(`還沒有資金項目。<button class="btn btn-primary btn-sm" onclick="cashCreateDefaults()">建立預設項目</button>（5 個公司帳戶、玉山借款；車租期票由應付帳款「期票分期」自動帶入）`);
  if (r.overEstimates.length) warnings.push(`${r.overEstimates.map(c => cashEsc(c.name)).join('、')} 已記的成本超過預估，「還要付」先算 0，請更新預估。`);
  if (r.staleEstimates.length) warnings.push(`${r.staleEstimates.map(c => cashEsc(c.name)).join('、')} 的預估超過 30 天沒更新。`);
  if (r.vatOverdue.length) warnings.push(`營業稅 ${r.vatOverdue.map(v => v.period).join('、')} 已過申報期但沒有登錄繳納，先當作未繳扣除；如果已經繳了，請到稅務管理登錄。`);
  const stale = CASH_ITEMS.filter(i => ['account', 'loan'].includes(i.kind) && i.include !== false && (!i.asOfDate || i.asOfDate < localDateKey(new Date(Date.now() - 35 * 86400000))));
  const movesAfter = CASH_ITEMS.length ? cashMovesSince() : [];
  if (movesAfter.length) warnings.push(`銀行餘額 ${cashEsc(cashFmtTime(cashBalanceSavedAt()))} 儲存後，又記了 ${movesAfter.length} 筆收付款（收 ${cashMoney(movesAfter.filter(m => m.kind === 'in').reduce((t, m) => t + m.amount, 0))}／付 ${cashMoney(movesAfter.filter(m => m.kind === 'out').reduce((t, m) => t + m.amount, 0))}），銀行餘額可能要重新登錄。`);
  if (CASH_ITEMS.length && stale.length) warnings.push(`${stale.map(i => cashEsc(i.name)).join('、')} 超過 35 天沒有登錄，數字可能已經不準。`);

  const kindOrder = Object.keys(CASH_KINDS);
  const draftOf = i => {
    const saved = Math.round(cashItemValue(i));
    const has = Object.prototype.hasOwnProperty.call(cashDrafts, i.id);
    return { saved, text: has ? cashDrafts[i.id] : saved.toLocaleString('zh-TW'), changed: has && cashParse(cashDrafts[i.id]) !== saved };
  };
  const pending = CASH_ITEMS.filter(i => draftOf(i).changed).length;
  const entryRows = CASH_ITEMS.slice().sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind)).map(i => { const d = draftOf(i); return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:6px 10px;font-size:12px">${cashEsc(i.name)}<div style="font-size:10px;color:var(--text3)">${CASH_KINDS[i.kind]?.label || ''}${i.coop ? '・合作案專戶（不算宇德的錢）' : ''}${i.include === false ? '・不計入' : ''}${i.asOfDate ? `・上次 ${i.asOfDate}` : ''}</div></td>
      <td style="padding:6px 10px;width:170px"><input class="form-input" id="cash-val-${i.id}" type="text" inputmode="numeric" value="${cashEsc(d.text)}" data-saved="${d.saved}" oninput="cashSetDraft(${i.id},this)" style="text-align:right${d.changed ? ';border-color:var(--warning)' : ''}"></td>
      <td style="padding:6px 10px;white-space:nowrap"><button class="btn btn-ghost btn-sm" onclick="cashStartEditItem(${i.id})" title="改名稱、類型、是否計入；不會儲存金額">項目設定</button></td>
    </tr>`; }).join('');
  const editing = cashEditingItemId === 'new' ? {} : (cashEditingItemId != null ? CASH_ITEMS.find(i => String(i.id) === String(cashEditingItemId)) : null);
  const itemForm = editing ? `<div style="border:1px solid var(--accent);border-radius:8px;padding:12px;margin-top:10px;background:var(--surface2)">
      <div style="font-weight:600;font-size:13px;margin-bottom:8px">${cashEditingItemId === 'new' ? '新增項目' : '項目設定：' + cashEsc(editing.name)}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
        <label style="font-size:11px;color:var(--text3)">類型<br><select class="form-select" id="cash-item-kind" onchange="this.closest('div').querySelectorAll('.cash-lease-only').forEach(e=>e.style.display=['lease','loan'].includes(this.value)?'':'none');this.closest('div').querySelectorAll('.cash-account-only').forEach(e=>e.style.display=this.value==='account'?'flex':'none')">${Object.entries(CASH_KINDS).map(([k, v]) => `<option value="${k}" ${editing.kind === k ? 'selected' : ''}>${v.label}（${v.side === 'asset' ? '＋' : '－'}）</option>`).join('')}</select></label>
        <label style="font-size:11px;color:var(--text3)">名稱<br><input class="form-input" id="cash-item-name" value="${cashEsc(editing.name || '')}" style="width:180px"></label>
        <label class="cash-lease-only" style="font-size:11px;color:var(--text3);${['lease', 'loan'].includes(editing.kind) ? '' : 'display:none'}">每期金額（借款：每月還款，可不填）<br><input class="form-input" id="cash-item-monthly" value="${editing.monthlyPayment ? Number(editing.monthlyPayment).toLocaleString('zh-TW') : ''}" style="width:110px"></label>
        <label class="cash-lease-only" style="font-size:11px;color:var(--text3);${['lease', 'loan'].includes(editing.kind) ? '' : 'display:none'}">每月扣款日<br><input class="form-input" id="cash-item-payday" type="number" min="1" max="28" value="${editing.payDay || ''}" style="width:70px"></label>
        <label class="cash-lease-only" style="font-size:11px;color:var(--text3);${['lease', 'loan'].includes(editing.kind) ? '' : 'display:none'}">最後一期<br><input class="form-input" id="cash-item-last" type="month" value="${cashEsc(editing.lastPayMonth || '')}"></label>
        <label style="font-size:11px;color:var(--text3)">備註<br><input class="form-input" id="cash-item-note" value="${cashEsc(editing.note || '')}" style="width:180px"></label>
        <label style="font-size:12px;display:flex;align-items:center;gap:4px"><input type="checkbox" id="cash-item-include" ${editing.include === false ? '' : 'checked'}>計入試算</label>
        <label class="cash-account-only" style="font-size:12px;display:${!editing.kind || editing.kind === 'account' ? 'flex' : 'none'};align-items:center;gap:4px" title="合作案的錢放在這個帳戶：餘額不算宇德自己的錢，另外列在「合作案專戶」"><input type="checkbox" id="cash-item-coop" ${editing.coop ? 'checked' : ''}>合作案專戶</label>
        <button class="btn btn-primary btn-sm" onclick="cashSaveItem()">儲存</button>
        <button class="btn btn-ghost btn-sm" onclick="cashEditingItemId=null;cashRender()">取消</button>
        ${cashEditingItemId !== 'new' ? `<button class="btn btn-ghost btn-sm" style="color:var(--error)" onclick="cashDeleteItem(${editing.id})">刪除項目</button>` : ''}
      </div>
      <div style="font-size:11px;color:var(--text3);margin-top:6px">租賃：在左邊登錄目前剩餘金額，之後每過一個扣款日自動少一期，扣到最後一期為止。私人帳戶可以加成「銀行帳戶」並取消「計入試算」。</div>
    </div>` : '';

  const estInput = (kind, code, value, hint = '') => {
    const key = `est${kind}:${code}`;
    const has = Object.prototype.hasOwnProperty.call(cashDrafts, key);
    const text = has ? cashDrafts[key] : (value == null ? '' : Math.round(value).toLocaleString('zh-TW'));
    const changed = has && (value == null ? String(cashDrafts[key]).trim() !== '' : cashParse(cashDrafts[key]) !== Math.round(value));
    return `<input class="form-input" id="cash-est-${kind === 'R' ? 'r' : 'c'}-${cashEsc(code)}" type="text" inputmode="numeric" placeholder="${hint ? cashEsc(hint) : '未填'}" title="${hint ? cashEsc('未填；' + hint + '（合約總額−已收，只是參考）') : ''}" value="${cashEsc(text)}" oninput="cashSetDraft('${key}',this)" style="width:110px;text-align:right;padding:4px 8px;height:auto${changed ? ';border-color:var(--warning)' : ''}">`;
  };
  const num = v => `<td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px">${v}</td>`;
  const wipRows = r.open.map(x => {
    const { c, a, e, excluded, advance } = x;
    const filled = e && !e.asIs;
    const saved = excluded ? cashCaseEstimate(c, a) : null;
    const tag = (t, color) => `<span style="font-size:10px;color:${color}">${t}</span>`;
    const flag = excluded ? tag(saved ? '不列入（預估保留）' : '不列入', 'var(--text3)')
      : e.asIs ? tag('照目前數字', 'var(--text3)') : [e.overCost ? '<span style="color:var(--error)">成本已超過預估</span>' : '', e.stale ? '<span style="color:var(--warning)">超過 30 天</span>' : ''].filter(Boolean).join('<br>');
    return `<tr style="border-bottom:1px solid var(--border)${excluded ? ';background:var(--surface2)' : ''}" data-cash-case="${cashEsc(c.code)}">
      <td style="padding:6px 10px;text-align:center"><input type="checkbox" class="cash-est-include" ${excluded ? '' : 'checked'} title="列入試算；剛開始、還很難估的個案取消勾選" onchange="cashToggleEstimate('${cashEsc(c.code)}',this.checked)"></td>
      <td style="padding:6px 10px;font-size:12px;${excluded ? 'color:var(--text3)' : ''}">${cashEsc(c.name)}<div style="font-size:10px;color:var(--text3);font-family:'DM Mono',monospace">${cashEsc(c.code)}</div></td>
      ${num(cashMoney(a.collected))}
      ${num(cashMoney(a.recordedCost))}
      <td style="padding:6px 10px;text-align:right">${estInput('R', c.code, filled ? e.remainingRevenue : saved ? saved.remainingRevenue : null, !filled && !saved && typeof caseContractTotal === 'function' && caseContractTotal(c) > 0 ? `參考 ${Math.max(0, Math.round(caseContractTotal(c) - a.collected)).toLocaleString('zh-TW')}` : '')}${filled || saved ? `<label style="display:flex;justify-content:flex-end;align-items:center;gap:4px;font-size:10px;color:var(--text3);margin-top:3px;white-space:nowrap" title="勾了才算進「今日可動用」（90 天內會收進來）"><input type="checkbox" class="cash-est-soon" ${(filled ? e.row : saved.row)?.soon ? 'checked' : ''} onchange="cashSetEstimateSoon('${cashEsc(c.code)}',this.checked)">90 天內收</label>` : ''}</td>
      <td style="padding:6px 10px;text-align:right">${estInput('C', c.code, filled ? e.remainingCost : saved ? saved.remainingCost : null)}</td>
      <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;font-weight:700;color:${!e ? 'var(--text3)' : e.gross < 0 ? 'var(--error)' : 'var(--success)'}">${e ? cashMoney(e.gross) : '排除'}</td>
      ${num(x.mine == null ? '—' : cashMoney(x.mine))}
      <td style="padding:6px 10px;font-size:11px;color:var(--text3);white-space:nowrap">${filled ? cashEsc(e.row.date || '') : saved ? cashEsc(saved.row.date || '') : ''}${flag ? (filled || saved ? '<br>' : '') + flag : ''}</td>
      <td style="padding:6px 10px;white-space:nowrap"><button class="btn btn-primary btn-sm" onclick="cashSaveEstimate('${cashEsc(c.code)}')">存</button>${filled || saved ? `<button class="btn btn-ghost btn-sm" onclick="cashClearEstimate('${cashEsc(c.code)}')">清除</button>` : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="10" style="padding:12px;text-align:center;color:var(--text3);font-size:12px">沒有未結算個案</td></tr>';

  const viewing = cashViewSnapshotId != null ? CASH_SNAPSHOTS.find(s => String(s.id) === String(cashViewSnapshotId)) : null;
  const historyRows = snaps.map((s, idx) => {
    const prev = snaps[idx + 1];
    const d = prev ? (Number(s.own) || 0) - (Number(prev.own) || 0) : null;
    return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:6px 10px;font-size:12px;font-family:'DM Mono',monospace">${cashEsc(s.date)}</td>
      <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px">${cashMoney(s.assets)}</td>
      <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px">${cashMoney(s.liabilities)}</td>
      <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;font-weight:700">${cashMoney(s.own)}</td>
      <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:${d == null ? 'var(--text3)' : d < 0 ? 'var(--error)' : 'var(--success)'}">${d == null ? '—' : cashMoney(d)}</td>
      <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:${s.available < 0 ? 'var(--error)' : 'var(--text)'}">${cashMoney(s.available)}</td>
      <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:var(--text2)">${s.estimate ? cashMoney(s.estimate.own) : '—'}</td>
      <td style="padding:6px 10px;font-size:11px;color:var(--text3)">${cashEsc(s.createdBy || '')}${s.note ? '・' + cashEsc(s.note) : ''}</td>
      <td style="padding:6px 10px;white-space:nowrap"><button class="btn btn-ghost btn-sm" onclick="cashViewSnapshot(${s.id})">${String(cashViewSnapshotId) === String(s.id) ? '收合' : '明細'}</button><button class="btn btn-ghost btn-sm" style="color:var(--error)" onclick="cashDeleteSnapshot(${s.id})">刪除</button></td>
    </tr>${viewing && String(viewing.id) === String(s.id) ? `<tr><td colspan="9" style="padding:10px;background:var(--surface2)"><div style="display:flex;gap:12px;flex-wrap:wrap">
      ${cashLinesTable((s.lines || []).filter(l => l.side === 'asset'), `${cashEsc(s.date)} 銀行＋還沒收的`, s.assets, 'var(--success)')}
      ${cashLinesTable((s.lines || []).filter(l => l.side === 'liability'), `${cashEsc(s.date)} 還沒付的`, s.liabilities, 'var(--error)')}</div></td></tr>` : ''}`;
  }).join('') || '<tr><td colspan="9" style="padding:12px;text-align:center;color:var(--text3);font-size:12px">還沒有結算過</td></tr>';

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px">
      <div><div style="font-size:16px;font-weight:800">資金試算</div><div style="font-size:12px;color:var(--text3);margin-top:4px">自有資金＝銀行餘額 − 還沒付的 ＋ 還沒收的。下面數字即時計算：銀行餘額用最近儲存的，自動項目即時取自應收、應付、淨利潤儀表與稅務管理；只顯示，不回寫任何帳務資料。帳都確認過後按「本期結算」存成一期。</div></div>
      <div><button class="btn btn-primary btn-sm" onclick="cashOpenSettle()" ${CASH_ITEMS.length ? '' : 'disabled'}>本期結算</button></div>
    </div>
    ${warnings.length ? `<div style="border:1px solid var(--warning);background:var(--warning-bg,rgba(200,150,0,.08));border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:12px;line-height:1.7">${warnings.map(w => '⚠ ' + w).join('<br>')}</div>` : ''}
    <div class="profit-kpi-grid" style="margin-bottom:14px">
      ${kpi('自有資金', cashMoney(r.own), `銀行餘額 − 還沒付的 ＋ 還沒收的`, r.own < 0 ? 'var(--error)' : 'var(--success)')}
      ${kpi('安全水位', cashMoney(r.safety), `${r.months} 個月 ×（公司開銷月均 ${cashMoney(r.overhead.average)} ＋ 老闆每月 ${cashMoney(r.ownerDraw)}）`)}
      ${kpi('可動用金額', cashMoney(r.available), `${r.available < 0 ? '低於安全水位，先不要動用' : '自有資金扣掉安全水位後'}；含還沒收的 ${cashMoney(r.assets - todayBank)}`, r.available < 0 ? 'var(--error)' : 'var(--accent)')}
      ${kpi('今日可動用', cashMoney(todayAvailable), `90 天內（到 ${w90.end}）：銀行 ${cashMoney(w90.bank)} ＋ 會收的 ${cashMoney(w90.incoming)} − 要付的 ${cashMoney(w90.outgoing)} − 安全水位 ${cashMoney(r.safety)}；90 天後才付的 ${cashMoney(w90.later)} 不扣`, todayAvailable < 0 ? 'var(--error)' : 'var(--accent)')}
      ${kpi('與上次結算差額', diff == null ? '—' : cashMoney(diff), last ? `上次結算 ${cashEsc(last.date)} 自有資金 ${cashMoney(last.own)}（2026-11-30 前的結算是舊算法）` : '結算過一次後才有比較', diff == null ? 'var(--text3)' : diff < 0 ? 'var(--error)' : 'var(--success)')}
    </div>
    ${cashCoopSectionHtml()}
    ${cashShareCompareHtml()}
    <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start;margin-bottom:16px">
      ${(() => { const v = r; return cashLinesTable(v.lines.filter(l => l.side === 'asset'), '銀行餘額＋還沒收的（＋）', v.assets, 'var(--success)') + cashLinesTable(v.lines.filter(l => l.side === 'liability'), '還沒付的（－）', v.liabilities, 'var(--error)'); })()}
    </div>
    <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start;margin-bottom:16px">
      <div style="flex:1;min-width:340px;border:1px solid var(--border);border-radius:8px;overflow:hidden">
        <div style="padding:10px 12px;background:var(--surface2);font-size:13px;font-weight:600;display:flex;justify-content:space-between;align-items:center;gap:8px">
          <span>登錄銀行餘額</span><button class="btn btn-ghost btn-sm" onclick="cashStartEditItem('new')">＋ 新增項目</button></div>
        <table style="width:100%;border-collapse:collapse"><tbody>${entryRows || '<tr><td style="padding:12px;color:var(--text3);font-size:12px">沒有項目</td></tr>'}</tbody></table>
        <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;padding:10px 12px;border-top:1px solid var(--border)">
          <label style="font-size:11px;color:var(--text3)">餘額日期<br><input class="form-input" id="cash-snap-date" type="date" value="${cashEsc(cashDrafts.date || r.today)}" max="${r.today}" oninput="cashSetDraft('date',this)"></label>
          <div style="flex:1;font-size:11px;color:var(--text3);padding-bottom:6px">${cashBalanceSavedAt() ? `上次儲存 ${cashEsc(cashFmtTime(cashBalanceSavedAt()))}` : ''}</div>
          <button class="btn btn-primary btn-sm" onclick="cashSaveBalances()" ${CASH_ITEMS.length ? '' : 'disabled'}>儲存銀行餘額</button>
        </div>
        <div id="cash-draft-hint" style="padding:0 12px 8px;font-size:11px;color:${pending ? 'var(--warning)' : 'var(--text3)'}">${pending ? `有 ${pending} 項金額還沒存（黃框），` : ''}金額填完按「儲存銀行餘額」才會儲存，不會存成一期；帳都確認過後再按上方「本期結算」。「項目設定」只改名稱、類型和是否計入，不會存金額。</div>
        <div style="padding:0 12px 10px">${itemForm}</div>
      </div>
      <div style="width:300px;border:1px solid var(--border);border-radius:8px;overflow:hidden">
        <div style="padding:10px 12px;background:var(--surface2);font-size:13px;font-weight:600">安全水位設定</div>
        <div style="padding:10px 12px;display:flex;flex-direction:column;gap:8px;font-size:12px">
          <label>保留幾個月<br><input class="form-input" id="cash-set-months" type="number" min="0" max="24" value="${r.months}"></label>
          <label>老闆每月領款<br><input class="form-input" id="cash-set-draw" value="${r.ownerDraw.toLocaleString('zh-TW')}"></label>
          <div style="font-size:11px;color:var(--text3)">公司開銷月均取 ${r.overhead.months.join('、') || '（沒有資料）'}，含員工薪資。</div>
          <button class="btn btn-ghost btn-sm" onclick="cashSaveSettings()">儲存設定</button>
        </div>
      </div>
    </div>
    <div style="border:1px solid var(--border);border-radius:8px;overflow:hidden;margin-bottom:16px">
      <div style="padding:10px 12px;background:var(--surface2);font-size:13px;font-weight:600">未結算個案（只看填的「還可收」「還要付」和有沒有勾「列入」；沒填的當作已經收完付完；已收、已記成本從應收、應付、費用即時抓）</div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="border-bottom:1px solid var(--border2)">${['列入', '個案', '已收', '已記成本', '預估還可收', '預估還要付', '預估毛利', '李鎮宇可分', '預估日', ''].map((h, i) => `<th style="padding:6px 10px;font-size:11px;color:var(--text3);text-align:${i === 0 ? 'center' : i > 1 && i < 8 ? 'right' : 'left'}">${h}</th>`).join('')}</tr></thead>
        <tbody>${wipRows}</tbody></table></div>
      <div style="padding:8px 12px;font-size:11px;color:var(--text3);line-height:1.6">沒填預估的個案當作已經收完付完（還可收＝已開票未收，還要付＝0），只用來算彭、連還有多少分潤沒分。剛開始、還很難估的個案取消「列入」，剩下的錢整筆算成還沒付的；只有取消勾選的會排除，系統不自己判斷。還可收＝追加減後、扣掉已收，還能收多少（含已開票未收、尾款、保固款）；還要付＝還沒進系統的廠商成本和當案費用。存的是最終總收款／總成本，之後每記一筆收款或付款，「還可收」「還要付」會自動減少。已記成本含已付、已核准、待審核的工程款和已核准費用。預估毛利已扣稅務成本（跟成本控制表同算法）。</div>
    </div>
    <div style="border:1px solid var(--border);border-radius:8px;overflow:hidden">
      <div style="padding:10px 12px;background:var(--surface2);font-size:13px;font-weight:600">歷史結算</div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="border-bottom:1px solid var(--border2)">${['結算日', '銀行＋還沒收的', '還沒付的', '自有資金', '與上次差額', '可動用金額', '舊版含預估', '結算人', ''].map((h, i) => `<th style="padding:6px 10px;font-size:11px;color:var(--text3);text-align:${i && i < 7 ? 'right' : 'left'}">${h}</th>`).join('')}</tr></thead>
        <tbody>${historyRows}</tbody></table></div>
    </div>`;
}
