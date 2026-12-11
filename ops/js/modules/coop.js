// ══════════════════════════════════
// 合作案 (claude/coop-cases)
// 用宇德名義承接、跟合作夥伴照比例分配的案子（使用者 2026-12-03／12-11 定的規則）：
// - 個案上記夥伴和比例（例：周宗緯 35／宇德 15／顏志洋 25／邵陽鼎 25），各人能不能開發票。
// - 錢走專屬銀行帳戶（資金試算勾「合作案專戶」），不算宇德自己的錢；不進李／彭／連分潤、淨利潤、開銷分攤。
// - 每個案子自己算營業稅：銷項＝本案發票；進項＝本案應付、費用勾「有發票」的，加上開發票夥伴的分配款發票。
//   每期算出來的營業稅從專戶轉到國泰，由國泰統一繳。營所稅＝本案發票含稅金額 × 3%，整案先扣。
// - 可分配＝發票（含稅）− 成本（含稅）− 營業稅 − 營所稅，照比例分。開發票的夥伴付「分配額 × 1.05」、開含稅發票，
//   那 5% 回抵本案營業稅；宇德那份轉回國泰時記成公司收入（公司開銷的負數），用來抵開銷。
// - 夥伴可以開宇德帳號（員工管理的角色選「合作夥伴」，再在這裡連結），只看得到自己的合作案、走請款流程。
// ══════════════════════════════════
const COOP_CASE_TYPE = '合作案';
const COOP_COMPANY_NAME = '宇德';
const COOP_DEFAULT_PARTNERS = [
  { name: '周宗緯', ratio: 35, invoice: false },
  { name: COOP_COMPANY_NAME, ratio: 15, company: true },
  { name: '顏志洋', ratio: 25, invoice: true },
  { name: '邵陽鼎', ratio: 25, invoice: true },
];
let coopViewCode = null;

// 分配款付款類型：不是工程成本。
SPECIAL_PAYMENT_TYPES.coop_payout = '合作案分配款';
NON_PROJECT_COST_PAYMENT_TYPES.coop_payout = '合作案分配款';

// 合作夥伴角色：只看自己的合作案、可以送請款、可以新增廠商；其他頁面都沒有。
EMP_ACCESS_ROLES.partner = '合作夥伴';
EMP_ROLE_CODE.partner = 'PARTNER';
EMP_ROLE_COLOR.partner = '#d4a373';
EMP_ACCESS_PERMISSION_TEMPLATES.partner = {
  dashboard: 'none', payreq: 'view_profit_cases_apply_self', payable: 'view_profit_cases', receivable: 'view_profit_cases',
  expense: 'none', overhead: 'none', tax: 'none', payroll: 'none', attendance: 'none', profit: 'none', profitshare: 'none',
  contract: 'none', quotation: 'none', feedback: 'manage', systemnotes: 'none', employees: 'none', clients: 'none',
  vendors: 'view_all_apply_self', cash: 'none', shareholder: 'none', coop: 'view', canCreateCase: false,
};

function coopEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function coopMoney(value) {
  const n = Math.round(Number(value) || 0);
  return (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('zh-TW');
}
function coopIsCase(c) { return !!c && c.caseType === COOP_CASE_TYPE; }
function coopIsCaseCode(code) { return !!code && coopIsCase(CASES.find(c => c.code === code)); }
function coopIsPartnerUser() { return currentUser?.roleCode === 'PARTNER'; }
function coopPartners(c) { return Array.isArray(c?.coop?.partners) ? c.coop.partners : []; }
// 每位夥伴有固定代號（改名字也不變），分配款用代號對應；舊資料沒有代號的照名字對。
function coopNewPartnerId() { return `pt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }
function coopPartnerOwnsPayout(pt, p) { return p.coopPartnerId ? p.coopPartnerId === pt.id : p.coopPartner === pt.name; }
function coopUserIsPartnerOf(c, userId = currentUser?.id) {
  return !!userId && coopIsCase(c) && coopPartners(c).some(p => p.employeeId && p.employeeId === userId);
}

// 合作案頁權限：李鎮宇、詩褣（或員工權限設了「合作案」）可以管理；合作夥伴只能看自己的案子。
function coopLevel() {
  if (!currentUser) return 'none';
  if (coopIsPartnerUser()) return 'view';
  if (typeof cashModuleLevel === 'function') return cashModuleLevel('coop');
  return ['shower', 'nc'].includes(currentUser.id) ? 'manage' : 'none';
}
function coopCanManage() { return coopLevel() === 'manage'; }
function coopVisibleCases() {
  const level = coopLevel();
  if (level === 'none') return [];
  return CASES.filter(c => coopIsCase(c) && (!coopIsPartnerUser() || coopUserIsPartnerOf(c)));
}

// 員工權限設定多一項「合作案」；李鎮宇、詩褣預設可以管理（cashModuleLevel 對沒設定的人用 CASH_PERM_DEFAULTS）。
(function coopEnsurePermKeys() {
  if (typeof EMP_PERM_MODULES !== 'undefined' && !EMP_PERM_MODULES.some(m => m.key === 'coop')) EMP_PERM_MODULES.push({ key: 'coop', label: '合作案' });
  ['shower', 'nc'].forEach(id => {
    const perms = USER_PERMISSIONS[id];
    if (perms && !Object.prototype.hasOwnProperty.call(perms, 'coop')) USER_PERMISSIONS[id] = { ...perms, coop: 'manage' };
  });
})();

// ── 接進既有流程（不改原本的函式，只包一層） ──
(function coopHookShell() {
  // 新增個案選「合作案」：代號 YT-COOP-年-流水號
  const originalPrefix = window.caseCodePrefixForNewCase;
  window.caseCodePrefixForNewCase = function (clientCode, caseKind) {
    return caseKind === 'coop' ? 'COOP' : originalPrefix.apply(this, arguments);
  };
  const originalSubmitNew = window.submitNewCase;
  window.submitNewCase = function () {
    const kind = document.getElementById('new-case-type')?.value || 'normal';
    const before = new Set(CASES.map(c => c.code));
    const result = originalSubmitNew.apply(this, arguments);
    if (kind !== 'coop') return result;
    const created = CASES.find(c => !before.has(c.code));
    if (created) {
      const last = [...CASES].reverse().find(c => c !== created && coopIsCase(c) && coopPartners(c).length);
      Object.assign(created, {
        caseType: COOP_CASE_TYPE, profitSplit: '不分潤', excludeFromProfitReports: true,
        reconciliationNote: '合作案：錢走合作案專戶，不算宇德自己的錢；不進分潤、淨利潤、公司開銷分攤。營業稅、營所稅、分配在「合作案」頁。',
        coop: {
          partners: (last ? coopPartners(last) : COOP_DEFAULT_PARTNERS).map(p => ({ ...p, id: coopNewPartnerId() })),
          account: last?.coop?.account || (CASH_ITEMS.find(i => i.kind === 'account' && i.coop)?.id ?? ''),
          transfers: [],
        },
      });
      touchRowMeta(created);
      saveData();
      renderCases();
    }
    return result;
  };
  // 合作夥伴看得到自己是夥伴的合作案（跟分潤個案一樣的「看自己有份的案子」權限）
  const originalShare = window.userHasProfitShareInCase;
  window.userHasProfitShareInCase = function (c, userId = currentUser?.id) {
    if (coopIsCase(c)) return coopUserIsPartnerOf(c, userId);
    // 合作夥伴只看自己的合作案：就算以前在一般個案有分潤比例也不行。
    const emp = userId ? EMPLOYEES.find(e => e.id === userId) : null;
    if (emp && employeeAccessRole(emp) === 'partner') return false;
    return originalShare.apply(this, arguments);
  };
  const originalRestricted = window.canSeeRestrictedCase;
  window.canSeeRestrictedCase = function (c) {
    if (coopIsCase(c) && coopUserIsPartnerOf(c)) return true;
    return originalRestricted.apply(this, arguments);
  };
  // 合作案不走一般不分潤個案的結案視窗（那裡會把整案盈虧轉進股東往來，但合作案的錢不是宇德的）。
  if (typeof window.sfIsNoSplitCase === 'function') {
    const originalNoSplit = window.sfIsNoSplitCase;
    window.sfIsNoSplitCase = function (c) {
      if (coopIsCase(c)) return false;
      return originalNoSplit.apply(this, arguments);
    };
  }
  const originalNavTo = window.navTo;
  window.navTo = function (page, el) {
    if (page !== 'coop') return originalNavTo.call(this, page, el);
    if (coopLevel() === 'none') { showToast('您沒有此功能的權限', 'error'); return; }
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    (el || document.getElementById('nav-coop'))?.classList.add('active');
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById('page-coop')?.classList.add('active');
    const main = document.querySelector('.main'); if (main) main.scrollTop = 0;
    document.getElementById('topbar-title').textContent = '合作案';
    document.getElementById('topbar-sub').textContent = 'Joint Projects';
    currentPage = 'coop';
    coopRender();
    if (typeof closeMobileSidebar === 'function') closeMobileSidebar();
  };
  const originalRender = window.renderCurrentPage;
  window.renderCurrentPage = function () {
    originalRender.apply(this, arguments);
    if (currentPage === 'coop') coopRender();
  };
  // 合作夥伴的權限一律用固定範本：就算這個人以前有個別權限（例如原本是員工），也不會沿用。
  const originalPermissionLevel = window.permissionLevel;
  window.permissionLevel = function (page) {
    const emp = currentUser ? EMPLOYEES.find(e => e.id === currentUser.id) : null;
    if (emp && employeeAccessRole(emp) === 'partner') return EMP_ACCESS_PERMISSION_TEMPLATES.partner[page] || 'none';
    return originalPermissionLevel.apply(this, arguments);
  };
  const originalCanCreateCaseFor = window.canCreateCaseFor;
  window.canCreateCaseFor = function (empId) {
    const emp = EMPLOYEES.find(e => e.id === empId);
    if (emp && employeeAccessRole(emp) === 'partner') return false;
    return originalCanCreateCaseFor.apply(this, arguments);
  };
  // 應付帳款編輯「合作案分配款」：類型選單沒有這一項，存檔會被改成一般廠商款、個案被清掉。
  // 選單加一個隱藏選項讓編輯時顯示正確；存檔後把類型、個案、夥伴對應還原。
  const ensurePayoutOption = () => {
    const sel = document.getElementById('ap-add-payment-type');
    if (sel && ![...sel.options].some(o => o.value === 'coop_payout')) {
      const o = document.createElement('option');
      o.value = 'coop_payout'; o.textContent = '合作案分配款'; o.hidden = true;
      sel.appendChild(o);
    }
  };
  const originalSubmitPayable = window.submitAddPayable;
  window.submitAddPayable = function () {
    const editId = document.getElementById('ap-edit-id')?.value;
    const row = editId ? PAYABLES.find(x => x.id === parseInt(editId)) : null;
    const keep = row && row.paymentType === 'coop_payout'
      ? { case: row.case, caseName: row.caseName, coopPartner: row.coopPartner, coopPartnerId: row.coopPartnerId, coopInvoice: row.coopInvoice } : null;
    const result = originalSubmitPayable.apply(this, arguments);
    if (keep && PAYABLES.includes(row) && (row.paymentType !== 'coop_payout' || row.case !== keep.case)) {
      Object.assign(row, keep, { paymentType: 'coop_payout' });
      saveData();
      if (typeof renderPayable === 'function') renderPayable();
    }
    return result;
  };
  const originalOpenEditPayable = window.openEditPayableModal;
  window.openEditPayableModal = function () {
    ensurePayoutOption();
    return originalOpenEditPayable.apply(this, arguments);
  };
  // 合作夥伴不打卡、不分潤，權限固定用合作夥伴範本（員工管理的權限矩陣不套用在合作夥伴身上）。
  const originalSubmitEmployee = window.submitEmployee;
  window.submitEmployee = function () {
    const editId = typeof empEditId !== 'undefined' ? empEditId : null;
    const before = new Set(EMPLOYEES.map(e => e.id));
    const result = originalSubmitEmployee.apply(this, arguments);
    const emp = editId ? EMPLOYEES.find(e => e.id === editId) : EMPLOYEES.find(e => !before.has(e.id));
    if (emp && employeeAccessRole(emp) === 'partner') {
      let changed = false;
      if (emp.attendanceRequired !== false) { emp.attendanceRequired = false; changed = true; }
      if (emp.profitEligible) { emp.profitEligible = false; changed = true; }
      if (USER_PERMISSIONS[emp.id]) { delete USER_PERMISSIONS[emp.id]; changed = true; }
      if (changed) { saveData(); if (typeof renderEmployees === 'function') renderEmployees(); }
    }
    return result;
  };
  const originalRole = window.applyRole;
  window.applyRole = function () {
    const result = originalRole.apply(this, arguments);
    const nav = document.getElementById('nav-coop');
    const show = coopLevel() !== 'none';
    if (nav) nav.style.display = show ? '' : 'none';
    const section = document.getElementById('nav-sec-finance');
    if (show && section) section.style.display = '';
    return result;
  };
})();

// ── 本案的帳 ──
const coopVat = amount => Math.round((Number(amount) || 0) / 1.05 * 0.05);
const coopSum = (rows, f) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
function coopPayableDate(p) { return p.doneDate || p.transferDate || p.ticket || p.wantDate || ''; }
function coopVatDue(period) {
  const [y, m] = String(period).slice(0, 7).split('-').map(Number);
  return m === 11 ? `${y + 1}-01-15` : `${y}-${String(m + 2).padStart(2, '0')}-15`;
}
function coopTransfers(c, kind) { return (c?.coop?.transfers || []).filter(t => !kind || t.kind === kind); }

function coopLedger(c) {
  const code = c.code;
  const rv = RECEIVABLES.filter(r => r && r.case === code);
  const invoiced = rv.filter(r => Number(r.invoiceAmt || 0) !== 0 && r.invoiceDate);
  const py = PAYABLES.filter(p => p && p.case === code && ['paid', 'approved', 'pending'].includes(p.status));
  const costRows = py.filter(p => p.paymentType !== 'coop_payout' && isProjectCostPayment(p));
  const payoutRows = py.filter(p => p.paymentType === 'coop_payout');
  const expRows = EXPENSES.filter(e => e && e.caseKey === code && e.status === 'approved');
  const invoiceTotal = coopSum(invoiced, r => r.invoiceAmt);
  const collected = coopSum(rv.filter(receivableIsCollected), r => r.collectAmt);
  const receivableTotal = coopSum(rv, receivableExpectedAmount);
  const costPaid = coopSum(costRows.filter(p => p.status === 'paid'), p => p.amount) + coopSum(expRows, e => e.amount);
  const costOpen = coopSum(costRows.filter(p => p.status !== 'paid'), p => p.amount);

  // 營業稅：依雙月期別；進項多的期別留抵到下一期。
  const periods = new Map();
  const at = date => {
    const key = taxVatPeriodKey(date);
    if (!key) return null;
    if (!periods.has(key)) periods.set(key, { period: key, output: 0, input: 0, payoutInput: 0 });
    return periods.get(key);
  };
  invoiced.forEach(r => { const p = at(r.invoiceDate); if (p) p.output += coopVat(r.invoiceAmt); });
  costRows.filter(p => p.receipt === '有').forEach(p => { const row = at(coopPayableDate(p)); if (row) row.input += coopVat(p.amount); });
  expRows.filter(e => e.receipt === '發票').forEach(e => { const row = at(e.date || (e.month ? e.month + '-01' : '')); if (row) row.input += coopVat(e.amount); });
  payoutRows.filter(p => p.coopInvoice && p.receipt === '有').forEach(p => { const row = at(coopPayableDate(p)); if (row) row.payoutInput += coopVat(p.amount); });
  let carry = 0;
  let carryNoPayout = 0;
  let vatNoPayout = 0;
  const vatRows = [...periods.values()].sort((a, b) => a.period.localeCompare(b.period)).map(r => {
    const net = r.output - r.input - r.payoutInput - carry;
    const owed = Math.max(0, net);
    carry = Math.max(0, -net);
    const netNoPayout = r.output - r.input - carryNoPayout;
    vatNoPayout += Math.max(0, netNoPayout);
    carryNoPayout = Math.max(0, -netNoPayout);
    const transferred = coopSum(coopTransfers(c, 'vat').filter(t => t.period === r.period), t => t.amount);
    return { ...r, owed, carryOut: carry, due: coopVatDue(r.period), transferred, remaining: Math.max(0, owed - transferred) };
  });
  const vatOwed = coopSum(vatRows, r => r.owed);
  const rate = typeof PS_TAX_RATE === 'number' ? PS_TAX_RATE : 0.03;
  const incomeTax = Math.round(invoiceTotal * rate);
  const itTransferred = coopSum(coopTransfers(c, 'income_tax'), t => t.amount);
  // 可分配：不含分配款發票那 5% 的進項（那 5% 多付給夥伴、回抵營業稅，兩邊抵銷），不然會循環。
  const profit = invoiceTotal - (costPaid + costOpen) - vatNoPayout - incomeTax;
  const partners = coopPartners(c).map(pt => {
    const share = Math.round(profit * (Number(pt.ratio) || 0) / 100);
    if (pt.company) {
      const done = coopSum(coopTransfers(c, 'company'), t => t.amount);
      return { ...pt, share, pay: share, paid: done, scheduled: 0, remaining: Math.max(0, share - done) };
    }
    const mine = payoutRows.filter(p => coopPartnerOwnsPayout(pt, p));
    const pay = pt.invoice ? Math.round(share * 1.05) : share;
    const paid = coopSum(mine.filter(p => p.status === 'paid'), p => p.amount);
    const scheduled = coopSum(mine.filter(p => p.status !== 'paid'), p => p.amount);
    return { ...pt, share, pay, paid, scheduled, remaining: Math.max(0, pay - paid - scheduled) };
  });
  const transfersOut = coopSum(coopTransfers(c), t => t.amount);
  const payoutPaid = coopSum(payoutRows.filter(p => p.status === 'paid'), p => p.amount);
  return {
    invoiceTotal, collected, receivableTotal, uncollected: Math.max(0, receivableTotal - collected),
    costPaid, costOpen, vatRows, vatOwed, vatNoPayout, rate, incomeTax, itTransferred, itRemaining: Math.max(0, incomeTax - itTransferred),
    profit, partners, payoutRows, transfersOut, payoutPaid,
    // 專戶裡屬於本案的錢：已收 − 已付成本 − 轉出（稅、宇德那份）− 已付分配款
    cashOnHand: collected - costPaid - transfersOut - payoutPaid,
  };
}

// 資金試算用：已轉到國泰、但國泰還沒繳出去的合作案稅款（宇德代繳，錢已在國泰的餘額裡）。
function coopTaxHeldByCompany(today = localDateKey()) {
  const rows = [];
  CASES.filter(coopIsCase).forEach(c => {
    coopTransfers(c, 'vat').forEach(t => {
      const filed = TAX_LIABILITIES.some(r => r.taxType === '營業稅' && r.status === 'paid' && String(r.period || '') === t.period) || coopVatDue(t.period) < today;
      if (!filed) rows.push({ c, t, label: `${c.name} 營業稅 ${t.period}`, due: coopVatDue(t.period) });
    });
    coopTransfers(c, 'income_tax').forEach(t => {
      // 營所稅照所得年度（發票年度）隔年 5/31 申報；過了就當已繳。舊紀錄沒有年度的才用轉帳日期。
      const year = String(t.year || t.date || '').slice(0, 4);
      const due = `${Number(year) + 1}-05-31`;
      // 該年度營所稅的結算申報已登錄繳納（稅務管理），國泰已經繳出去了，不再扣。
      // 只認隔年以後、而且在這筆轉帳之後繳的（當年 9 月的暫繳不算年度結清）。
      const paid = TAX_LIABILITIES.some(r => r.taxType === '營所稅' && r.status === 'paid' && String(r.period || '').startsWith(year)
        && String(r.payDate || '') >= `${Number(year) + 1}-01-01` && String(r.payDate || '') >= String(t.date || ''));
      if (year && due >= today && !paid) rows.push({ c, t, label: `${c.name} 營所稅（${year}）`, due });
    });
  });
  return rows;
}

// ── 畫面 ──
const COOP_TH = 'padding:7px 10px;font-size:11px;color:var(--text3);font-weight:600;text-align:left;border-bottom:1px solid var(--border);white-space:nowrap';
const COOP_TD = 'padding:7px 10px;font-size:12px;border-bottom:1px solid var(--border);vertical-align:top';
const COOP_NUM = "text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";

function coopRender() {
  const box = document.getElementById('coop-container');
  if (!box) return;
  if (coopLevel() === 'none') { box.innerHTML = ''; return; }
  if (coopViewCode && !coopVisibleCases().some(c => c.code === coopViewCode)) coopViewCode = null;
  box.innerHTML = coopViewCode ? coopDetailHtml(CASES.find(c => c.code === coopViewCode)) : coopListHtml();
}
function coopOpen(code) { coopViewCode = code || null; coopRender(); }

function coopKpi(label, value, sub = '', color = 'var(--text)') {
  return `<div class="card" style="padding:12px 14px;min-width:150px;flex:1"><div style="font-size:11px;color:var(--text3)">${label}</div><div style="font-size:18px;font-weight:700;font-family:'DM Mono',monospace;color:${color};margin-top:2px">${value}</div>${sub ? `<div style="font-size:10px;color:var(--text3);margin-top:2px;line-height:1.5">${sub}</div>` : ''}</div>`;
}
function coopAccountName(c) {
  const a = CASH_ITEMS.find(i => String(i.id) === String(c?.coop?.account ?? ''));
  return a ? a.name : '';
}

function coopListHtml() {
  const cases = coopVisibleCases();
  const manage = coopCanManage();
  const accounts = CASH_ITEMS.filter(i => i.kind === 'account' && i.coop);
  const head = `<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap">
    <div style="font-size:13px;color:var(--text2);flex:1;line-height:1.6">用宇德名義承接、跟合作夥伴照比例分配的案子。錢走合作案專戶，不算宇德自己的錢；每案自己算營業稅、營所稅和分配。</div>
    ${manage ? '<button class="btn btn-primary btn-sm" onclick="openNewCaseModal();document.getElementById(\'new-case-type\').value=\'coop\';syncNewCaseTypeDefaults()">＋ 新增合作案</button>' : ''}
  </div>`;
  const acctLine = manage ? `<div style="font-size:12px;color:var(--text3);margin-bottom:12px">合作案專戶：${accounts.length ? accounts.map(a => `${coopEsc(a.name)} ${coopMoney(a.amount)}（${coopEsc(a.asOfDate || '尚未登錄')}）`).join('；') : '還沒有。到「資金試算」的銀行帳戶勾「合作案專戶」。'}</div>` : '';
  if (!cases.length) return head + acctLine + '<div class="card" style="padding:24px;text-align:center;color:var(--text3);font-size:13px">還沒有合作案。</div>';
  const rows = cases.map(c => {
    const l = coopLedger(c);
    return `<tr style="cursor:pointer" onclick="coopOpen('${coopEsc(c.code)}')" onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
      <td style="${COOP_TD}"><b>${coopEsc(c.name)}</b><div style="font-size:10px;color:var(--accent);font-family:'DM Mono',monospace">${coopEsc(c.code)}</div></td>
      <td style="${COOP_TD}">${coopEsc(c.status || '進行中')}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(l.invoiceTotal)}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(l.collected)}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(l.costPaid + l.costOpen)}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(l.vatOwed + l.incomeTax)}</td>
      <td style="${COOP_TD};${COOP_NUM};font-weight:700">${coopMoney(l.profit)}</td>
      <td style="${COOP_TD};font-size:11px;color:var(--text2)">${coopPartners(c).map(p => `${coopEsc(p.name)} ${p.ratio}%`).join('、')}</td>
    </tr>`;
  }).join('');
  return head + acctLine + `<div class="card" style="padding:0;overflow:auto"><table style="width:100%;border-collapse:collapse;min-width:820px">
    <thead><tr><th style="${COOP_TH}">合作案</th><th style="${COOP_TH}">狀態</th><th style="${COOP_TH};text-align:right">已開發票</th><th style="${COOP_TH};text-align:right">已收</th>
    <th style="${COOP_TH};text-align:right">成本</th><th style="${COOP_TH};text-align:right">營業稅＋營所稅</th><th style="${COOP_TH};text-align:right">可分配</th><th style="${COOP_TH}">夥伴</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function coopDetailHtml(c) {
  if (!c) return '';
  const l = coopLedger(c);
  const manage = coopCanManage();
  const code = coopEsc(c.code);
  const back = `<button class="btn btn-ghost btn-sm" onclick="coopOpen(null)">← 合作案列表</button>`;
  const kpis = `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:12px 0">
    ${coopKpi('已開發票（含稅）', coopMoney(l.invoiceTotal), `已收 ${coopMoney(l.collected)}；還沒收 ${coopMoney(l.uncollected)}`)}
    ${coopKpi('成本（含稅）', coopMoney(l.costPaid + l.costOpen), `已付 ${coopMoney(l.costPaid)}；待付 ${coopMoney(l.costOpen)}`)}
    ${coopKpi('營業稅', coopMoney(l.vatNoPayout), '銷項 − 進項（有發票的成本）')}
    ${coopKpi('營所稅', coopMoney(l.incomeTax), `發票含稅金額 × ${Math.round(l.rate * 1000) / 10}%`)}
    ${coopKpi('可分配', coopMoney(l.profit), '發票 − 成本 − 營業稅 − 營所稅', l.profit < 0 ? 'var(--error)' : 'var(--accent)')}
    ${coopKpi('專戶裡本案的錢', coopMoney(l.cashOnHand), '已收 − 已付成本 − 轉出 − 已付分配款')}
  </div>`;

  const settings = manage ? coopSettingsHtml(c) : `<div class="card" style="padding:12px 14px;margin-bottom:12px;font-size:12px;color:var(--text2)">專戶：${coopEsc(coopAccountName(c) || '未設定')}　夥伴：${coopPartners(c).map(p => `${coopEsc(p.name)} ${p.ratio}%${p.company ? '' : p.invoice ? '（開發票）' : ''}`).join('、')}</div>`;

  const vatRows = l.vatRows.length ? l.vatRows.map(r => `<tr>
      <td style="${COOP_TD}">${coopEsc(r.period)}<div style="font-size:10px;color:var(--text3)">${r.due} 前申報</div></td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(r.output)}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(r.input + r.payoutInput)}${r.payoutInput ? `<div style="font-size:10px;color:var(--text3)">含分配款發票 ${coopMoney(r.payoutInput)}</div>` : ''}</td>
      <td style="${COOP_TD};${COOP_NUM};font-weight:700">${coopMoney(r.owed)}${r.carryOut ? `<div style="font-size:10px;color:var(--text3)">留抵 ${coopMoney(r.carryOut)}</div>` : ''}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(r.transferred)}</td>
      <td style="${COOP_TD}">${r.remaining > 0.5 ? (manage ? `<button class="btn btn-primary btn-sm" onclick="coopRecordTransfer('${code}','vat','${coopEsc(r.period)}')">記錄已轉 ${coopMoney(r.remaining)}</button>` : `還沒轉 ${coopMoney(r.remaining)}`) : '<span style="color:var(--success);font-size:11px">已轉齊</span>'}</td>
    </tr>`).join('') : `<tr><td colspan="6" style="${COOP_TD};text-align:center;color:var(--text3)">還沒有發票或有發票的成本</td></tr>`;
  const vat = `<div class="card" style="padding:0;margin-bottom:12px;overflow:auto">
    <div style="padding:10px 14px;font-weight:700;font-size:13px">營業稅（每期從專戶轉到國泰，由國泰繳）</div>
    <table style="width:100%;border-collapse:collapse;min-width:640px"><thead><tr><th style="${COOP_TH}">期別</th><th style="${COOP_TH};text-align:right">銷項稅</th><th style="${COOP_TH};text-align:right">進項稅</th>
    <th style="${COOP_TH};text-align:right">應繳</th><th style="${COOP_TH};text-align:right">已轉國泰</th><th style="${COOP_TH}"></th></tr></thead><tbody>${vatRows}</tbody></table>
    <div style="padding:8px 14px;font-size:11px;color:var(--text3);line-height:1.6">進項只算請款時「有無發票」選「有」的應付，和單據選「發票」的費用（師傅沒發票的沒有進項），期別看付款日（還沒付的看預計付款日）。顏志洋、邵陽鼎那種開發票的分配款，發票的 5% 也算進項。</div></div>`;

  const it = `<div class="card" style="padding:10px 14px;margin-bottom:12px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12px">
    <b style="font-size:13px">營所稅</b><span>${coopMoney(l.invoiceTotal)} × ${Math.round(l.rate * 1000) / 10}% ＝ ${coopMoney(l.incomeTax)}</span><span>已轉國泰 ${coopMoney(l.itTransferred)}</span>
    ${l.itRemaining > 0.5 ? (manage ? `<button class="btn btn-primary btn-sm" onclick="coopRecordTransfer('${code}','income_tax')">記錄已轉 ${coopMoney(l.itRemaining)}</button>` : `<span>還沒轉 ${coopMoney(l.itRemaining)}</span>`) : '<span style="color:var(--success)">已轉齊</span>'}</div>`;

  const partnerRows = l.partners.map((p, i) => {
    let action = '';
    if (manage && p.remaining > 0.5) {
      action = p.company
        ? `<button class="btn btn-primary btn-sm" onclick="coopRecordTransfer('${code}','company')">記錄已轉回國泰 ${coopMoney(p.remaining)}</button>`
        : `<button class="btn btn-primary btn-sm" onclick="coopCreatePayout('${code}',${i})">建立分配應付 ${coopMoney(p.remaining)}</button>`;
    }
    return `<tr>
      <td style="${COOP_TD}"><b>${coopEsc(p.name)}</b> ${p.ratio}%<div style="font-size:10px;color:var(--text3)">${p.company ? '轉回國泰，記成公司收入抵開銷' : p.invoice ? '開發票：付分配額 × 1.05' : '不開發票'}</div></td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(p.share)}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(p.pay)}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(p.paid)}${p.scheduled ? `<div style="font-size:10px;color:var(--text3)">待付 ${coopMoney(p.scheduled)}</div>` : ''}</td>
      <td style="${COOP_TD};${COOP_NUM};font-weight:700">${coopMoney(p.remaining)}</td>
      <td style="${COOP_TD}">${action}</td></tr>`;
  }).join('');
  const dist = `<div class="card" style="padding:0;margin-bottom:12px;overflow:auto">
    <div style="padding:10px 14px;font-weight:700;font-size:13px">分配（可分配 ${coopMoney(l.profit)}）</div>
    <table style="width:100%;border-collapse:collapse;min-width:640px"><thead><tr><th style="${COOP_TH}">夥伴</th><th style="${COOP_TH};text-align:right">分配額</th><th style="${COOP_TH};text-align:right">要付</th>
    <th style="${COOP_TH};text-align:right">已付／已轉</th><th style="${COOP_TH};text-align:right">還沒付</th><th style="${COOP_TH}"></th></tr></thead><tbody>${partnerRows || `<tr><td colspan="6" style="${COOP_TD};text-align:center;color:var(--text3)">還沒設定夥伴</td></tr>`}</tbody></table>
    <div style="padding:8px 14px;font-size:11px;color:var(--text3);line-height:1.6">可分配會隨著發票、成本變動；案子還沒結束前的數字只是目前試算。建立的分配應付是「合作案分配款」，不算工程成本。</div></div>`;

  const transfers = coopTransfers(c);
  const log = transfers.length ? `<div class="card" style="padding:0;margin-bottom:12px;overflow:auto"><div style="padding:10px 14px;font-weight:700;font-size:13px">轉到國泰的紀錄</div>
    <table style="width:100%;border-collapse:collapse"><tbody>${transfers.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map(t => `<tr>
      <td style="${COOP_TD}">${coopEsc(t.date)}</td><td style="${COOP_TD}">${t.kind === 'vat' ? `營業稅 ${coopEsc(t.period)}` : t.kind === 'income_tax' ? `營所稅${t.year ? `（${coopEsc(t.year)} 年所得）` : ''}` : '宇德分回（公司收入）'}</td>
      <td style="${COOP_TD};${COOP_NUM}">${coopMoney(t.amount)}</td><td style="${COOP_TD};color:var(--text3)">${coopEsc(t.by || '')}</td>
      <td style="${COOP_TD}">${manage ? `<button class="btn btn-ghost btn-sm" onclick="coopUndoTransfer('${code}','${coopEsc(t.id)}')">刪除</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '';

  return `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">${back}<div style="font-size:16px;font-weight:700">${coopEsc(c.name)}</div><div style="font-size:11px;color:var(--accent);font-family:'DM Mono',monospace">${code}</div></div>`
    + kpis + settings + vat + it + dist + log;
}

function coopSettingsHtml(c) {
  const accounts = CASH_ITEMS.filter(i => i.kind === 'account');
  const partnerEmps = EMPLOYEES.filter(e => employeeAccessRole(e) === 'partner' && empEffectiveStatus(e) !== '已離職');
  const rows = coopPartners(c).map((p, i) => `<tr data-id="${coopEsc(p.id || '')}">
    <td style="${COOP_TD}"><input class="form-input coop-p-name" value="${coopEsc(p.name)}" style="width:110px" ${p.company ? 'readonly' : ''}></td>
    <td style="${COOP_TD}"><input class="form-input coop-p-ratio" value="${coopEsc(p.ratio)}" style="width:60px;text-align:right">%</td>
    <td style="${COOP_TD}">${p.company ? '<span style="font-size:11px;color:var(--text3)">宇德</span><input type="hidden" class="coop-p-company" value="1">' : `<label style="font-size:12px"><input type="checkbox" class="coop-p-invoice" ${p.invoice ? 'checked' : ''}> 能開發票</label>`}</td>
    <td style="${COOP_TD}">${p.company ? '' : `<select class="form-select coop-p-emp" style="min-width:120px"><option value="">（不登入）</option>${partnerEmps.map(e => `<option value="${coopEsc(e.id)}" ${p.employeeId === e.id ? 'selected' : ''}>${coopEsc(e.name)}</option>`).join('')}</select>`}</td>
    <td style="${COOP_TD}">${p.company ? '' : `<button class="btn btn-ghost btn-sm" onclick="this.closest('tr').remove()">移除</button>`}</td></tr>`).join('');
  return `<div class="card" style="padding:0;margin-bottom:12px;overflow:auto" id="coop-settings">
    <div style="padding:10px 14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap"><b style="font-size:13px">設定</b>
      <label style="font-size:12px;color:var(--text2)">專戶 <select class="form-select" id="coop-account"><option value="">── 選擇 ──</option>${accounts.map(a => `<option value="${coopEsc(a.id)}" ${String(a.id) === String(c.coop?.account ?? '') ? 'selected' : ''}>${coopEsc(a.name)}${a.coop ? '' : '（還沒勾合作案專戶）'}</option>`).join('')}</select></label></div>
    <table style="width:100%;border-collapse:collapse"><thead><tr><th style="${COOP_TH}">夥伴</th><th style="${COOP_TH}">比例</th><th style="${COOP_TH}">發票</th><th style="${COOP_TH}">系統帳號（只看得到自己的合作案）</th><th style="${COOP_TH}"></th></tr></thead>
    <tbody id="coop-partner-rows">${rows}</tbody></table>
    <div style="padding:10px 14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn btn-ghost btn-sm" onclick="coopAddPartnerRow()">＋ 夥伴</button>
      <button class="btn btn-primary btn-sm" onclick="coopSaveSettings('${coopEsc(c.code)}')">儲存設定</button>
      <span style="font-size:11px;color:var(--text3)">比例合計要 100%。系統帳號：先在員工管理新增這個人、角色選「合作夥伴」，再回來這裡選。</span></div></div>`;
}

function coopAddPartnerRow() {
  const body = document.getElementById('coop-partner-rows');
  if (!body) return;
  const partnerEmps = EMPLOYEES.filter(e => employeeAccessRole(e) === 'partner' && empEffectiveStatus(e) !== '已離職');
  const tr = document.createElement('tr');
  tr.innerHTML = `<td style="${COOP_TD}"><input class="form-input coop-p-name" style="width:110px"></td><td style="${COOP_TD}"><input class="form-input coop-p-ratio" style="width:60px;text-align:right">%</td>
    <td style="${COOP_TD}"><label style="font-size:12px"><input type="checkbox" class="coop-p-invoice"> 能開發票</label></td>
    <td style="${COOP_TD}"><select class="form-select coop-p-emp" style="min-width:120px"><option value="">（不登入）</option>${partnerEmps.map(e => `<option value="${coopEsc(e.id)}">${coopEsc(e.name)}</option>`).join('')}</select></td>
    <td style="${COOP_TD}"><button class="btn btn-ghost btn-sm" onclick="this.closest('tr').remove()">移除</button></td>`;
  body.appendChild(tr);
}

function coopSaveSettings(code) {
  if (!coopCanManage()) { showToast('您沒有修改合作案的權限', 'error'); return; }
  const c = CASES.find(x => x.code === code);
  if (!coopIsCase(c)) return;
  const partners = [...document.querySelectorAll('#coop-partner-rows tr')].map(tr => {
    const name = tr.querySelector('.coop-p-name')?.value.trim() || '';
    const id = tr.dataset.id || coopNewPartnerId();
    const ratio = Number(String(tr.querySelector('.coop-p-ratio')?.value || '').replace(/[^0-9.]/g, ''));
    if (tr.querySelector('.coop-p-company')) return { id, name: COOP_COMPANY_NAME, ratio, company: true };
    return { id, name, ratio, invoice: !!tr.querySelector('.coop-p-invoice')?.checked, employeeId: tr.querySelector('.coop-p-emp')?.value || '' };
  });
  if (partners.some(p => !p.name)) { showToast('夥伴名字不能空白', 'error'); return; }
  if (partners.some(p => !(p.ratio > 0))) { showToast('每位夥伴的比例要大於 0', 'error'); return; }
  if (new Set(partners.map(p => p.name)).size !== partners.length) { showToast('夥伴名字不能重複', 'error'); return; }
  const total = Math.round(partners.reduce((s, p) => s + p.ratio, 0) * 100) / 100;
  if (total !== 100) { showToast(`比例合計要 100%（現在 ${total}%）`, 'error'); return; }
  partners.forEach(p => { if (!p.company && !p.employeeId) delete p.employeeId; });
  const before = auditClone(c);
  c.coop = { ...(c.coop || {}), partners, account: document.getElementById('coop-account')?.value || '' };
  touchRowMeta(c);
  recordAuditLog('update', 'coopCase', c.code, before, auditClone(c), { riskLevel: 'medium', targetLabel: `${c.name} 合作案設定：${partners.map(p => `${p.name} ${p.ratio}%`).join('、')}` });
  saveData();
  coopRender();
  showToast('合作案設定已儲存 ✓', 'success');
}

function coopRecordTransfer(code, kind, period = '') {
  if (!coopCanManage()) { showToast('您沒有修改合作案的權限', 'error'); return; }
  const c = CASES.find(x => x.code === code);
  if (!coopIsCase(c)) return;
  const l = coopLedger(c);
  const remaining = kind === 'vat' ? (l.vatRows.find(r => r.period === period)?.remaining || 0)
    : kind === 'income_tax' ? l.itRemaining : (l.partners.find(p => p.company)?.remaining || 0);
  const label = kind === 'vat' ? `營業稅 ${period}` : kind === 'income_tax' ? '營所稅' : '宇德分回';
  const rawAmt = window.prompt(`${c.name}：${label} 從專戶轉到國泰的金額`, String(Math.round(remaining)));
  if (rawAmt == null) return;
  const amount = Math.round(Number(String(rawAmt).replace(/[^0-9.]/g, '')) || 0);
  if (!(amount > 0)) { showToast('金額要大於 0', 'error'); return; }
  const date = (window.prompt('轉帳日期（YYYY-MM-DD）', localDateKey()) || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast('日期格式：2026-12-11', 'error'); return; }
  let year = '';
  if (kind === 'income_tax') {
    const lastInvoiceYear = RECEIVABLES.filter(r => r && r.case === c.code && Number(r.invoiceAmt || 0) !== 0 && r.invoiceDate).map(r => String(r.invoiceDate).slice(0, 4)).sort().pop() || date.slice(0, 4);
    year = (window.prompt('這筆營所稅是哪一年的所得（發票年度，隔年 5 月申報）', lastInvoiceYear) || '').trim();
    if (!/^\d{4}$/.test(year)) { showToast('年度格式：2026', 'error'); return; }
  }
  const before = auditClone(c);
  const t = { id: `ct${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, kind, period: kind === 'vat' ? period : '', amount, date, by: currentUser?.name || '' };
  if (year) t.year = year;
  if (kind === 'company') {
    // 宇德那份＝公司收入：記成轉帳那個月的公司開銷負數，抵開銷。
    // 那個月已經分潤結算過的，記到結算後的第一個月份，下次結算才算得到。
    let month = date.slice(0, 7);
    const cutoff = typeof psSettlementCutoffMonth === 'function' ? psSettlementCutoffMonth() : '';
    if (cutoff && month <= cutoff) {
      const [cy, cm] = cutoff.split('-').map(Number);
      month = cm === 12 ? `${cy + 1}-01` : `${cy}-${String(cm + 1).padStart(2, '0')}`;
    }
    if (!OVERHEAD[month]) ohInitMonth(month);
    const v = { id: ohVarNextId++, name: `合作案宇德分回：${c.name}`, amount: -amount, note: `${c.code}，${date} 從合作案專戶轉回國泰${month !== date.slice(0, 7) ? `（${date.slice(0, 7)} 已結算，記在 ${month}）` : ''}`, coopCase: c.code, coopTransferId: t.id };
    OVERHEAD[month].variable.push(v);
    t.overheadMonth = month; t.overheadVarId = v.id;
  }
  c.coop.transfers = [...coopTransfers(c), t];
  touchRowMeta(c);
  recordAuditLog('create', 'coopTransfer', c.code, before, auditClone(c), { riskLevel: 'high', targetLabel: `${c.name} ${label} 轉國泰 $${amount.toLocaleString('zh-TW')}（${date}）` });
  saveData();
  coopRender();
  if (typeof renderOverhead === 'function' && kind === 'company') renderOverhead();
  showToast(`已記錄：${label} $${amount.toLocaleString('zh-TW')} 轉到國泰 ✓`, 'success');
}

function coopUndoTransfer(code, id) {
  if (!coopCanManage()) { showToast('您沒有修改合作案的權限', 'error'); return; }
  const c = CASES.find(x => x.code === code);
  const t = coopTransfers(c).find(x => x.id === id);
  if (!t) return;
  if (t.overheadVarId) {
    const v = (OVERHEAD[t.overheadMonth]?.variable || []).find(x => x.id === t.overheadVarId);
    if (v && (v.postCloseSettled || OVERHEAD[t.overheadMonth].settled)) { showToast('這筆宇德分回已經算進分潤結算，不能刪除', 'error'); return; }
  }
  if (!confirm(`刪除這筆轉帳紀錄（${t.date}，$${Number(t.amount).toLocaleString('zh-TW')}）？`)) return;
  const before = auditClone(c);
  if (t.overheadVarId && OVERHEAD[t.overheadMonth]) OVERHEAD[t.overheadMonth].variable = OVERHEAD[t.overheadMonth].variable.filter(v => v.id !== t.overheadVarId);
  c.coop.transfers = coopTransfers(c).filter(x => x.id !== id);
  touchRowMeta(c);
  recordAuditLog('delete', 'coopTransfer', c.code, before, auditClone(c), { riskLevel: 'high', targetLabel: `${c.name} 刪除轉國泰紀錄 $${Number(t.amount).toLocaleString('zh-TW')}（${t.date}）` });
  saveData();
  coopRender();
  showToast('已刪除轉帳紀錄', 'success');
}

function coopCreatePayout(code, index) {
  if (!coopCanManage()) { showToast('您沒有修改合作案的權限', 'error'); return; }
  const c = CASES.find(x => x.code === code);
  if (!coopIsCase(c)) return;
  const p = coopLedger(c).partners[index];
  if (!p || p.company || !(p.remaining > 0.5)) return;
  const raw = window.prompt(`${p.name} 分配款金額${p.invoice ? '（含 5%，請他開這個金額的發票）' : ''}`, String(p.remaining));
  if (raw == null) return;
  const amount = Math.round(Number(String(raw).replace(/[^0-9.]/g, '')) || 0);
  if (!(amount > 0)) { showToast('金額要大於 0', 'error'); return; }
  const row = {
    id: pyNextId++, case: c.code, caseName: c.name, vendor: p.name, summary: `合作案分配款（${p.name} ${p.ratio}%）`, amount,
    wantDate: localDateKey(), transferDate: '', doneDate: '', ticket: '', status: 'approved', paymentType: 'coop_payout',
    coopPartner: p.name, coopPartnerId: p.id || '', coopInvoice: !!p.invoice, invoice: '無', receipt: p.invoice ? '待補' : '無',
    bank: coopAccountName(c), person: currentUser?.name || '', note: '',
  };
  touchRowMeta(row, true);
  PAYABLES.push(row);
  recordAuditLog('create', 'payable', row.id, null, auditClone(row), { riskLevel: 'high', targetLabel: `${c.name} 合作案分配款 ${p.name} $${amount.toLocaleString('zh-TW')}` });
  saveData();
  coopRender();
  if (typeof renderPayable === 'function') renderPayable();
  showToast(`已建立 ${p.name} 分配款應付 $${amount.toLocaleString('zh-TW')}（待付款）✓`, 'success');
}
