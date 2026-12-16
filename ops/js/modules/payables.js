// ══════════════════════════════════
// PAYABLE MODULE
// ══════════════════════════════════
function pyTab(el, tab) {
  document.querySelectorAll('.py-tab').forEach(b => { b.classList.remove('btn-primary','active'); b.classList.add('btn-ghost'); });
  el.classList.remove('btn-ghost');
  el.classList.add('btn-primary','active');
  pyTab_current = tab;
  renderPayable();
}

function pyToggleCols(kind, btn) {
  const wrap = document.getElementById('py-table-wrap');
  const cls = kind === 'dates' ? 'hide-dates' : 'hide-bank';
  const collapsed = wrap.classList.toggle(cls);
  btn.textContent = (kind === 'dates' ? '收折日期欄' : '收折銀行/備註') + (collapsed ? ' ▸' : ' ▾');
}

function caseCodeBreak(code) {
  if (!code) return code;
  const parts = code.split('-');
  if (parts.length < 3) return code;
  const last2 = parts.slice(-2).join('-');
  const first = parts.slice(0, -2).join('-');
  return `${first}-<br>${last2}`;
}

function pyBankShort(bank) {
  if (!bank) return '<span style="color:var(--text3)">未填</span>';
  const parts = bank.split(' ').filter(Boolean);
  return parts.slice(0,2).join(' ');
}



function canViewPayableRow(p) {
  if (p.case) return userCanViewCaseFinancials(p.case, 'payable');
  const level = permissionLevel('payable');
  if (['manage','view_all'].includes(level)) return true;
  return (isProfitPaymentType(p.paymentType) && p.profitPerson === currentUser.id) ||
    (p.paymentType === 'shareholder_distribution' && profitOffsetPerson(p) === currentUser.id);
}



function renderPayable() {
  const manage = canManage('payable');
  const showPaymentType = canViewPaymentType();
  const kpiRow = document.getElementById('py-kpi-row');
  if (kpiRow) kpiRow.style.display = canSeeFinancialTotals() ? '' : 'none';
  const filterCase = normalizeCaseFilterValue(document.getElementById('py-filter-case')?.value || '');
  const filterYear = document.getElementById('py-filter-year')?.value || '';
  const kw = (document.getElementById('py-search')?.value || '').toLowerCase();
  const fromDate = document.getElementById('py-date-from')?.value || '';
  const toDate = document.getElementById('py-date-to')?.value || '';
  const sortMode = document.getElementById('py-sort')?.value || 'date-desc';
  const payableDate = p => p.doneDate || p.transferDate || p.wantDate || p.ticket || (p.settlementId ? (PROFIT_SETTLEMENTS.find(s => s.id === p.settlementId)?.date || '') : '');
  const baseRows = PAYABLES.filter(p => {
    if (pyTab_current === 'invtrack') { if (pyInvoiceTrackState(p)?.state !== 'due') return false; }
    else if (pyTab_current !== 'all' && p.status !== pyTab_current) return false;
    if (!canViewPayableRow(p)) return false;
    if (filterCase && p.case !== filterCase) return false;
    if (filterYear && !payableDate(p).startsWith(filterYear)) return false;
    if (!inDateRange(payableDate(p), fromDate, toDate)) return false;
    const searchable = [
      p.vendor, p.summary, p.caseName, p.case, p.person,
      p.wantDate, p.transferDate, p.doneDate, p.ticket, p.bank,
      searchAmountText(p.amount),
      showPaymentType ? apPaymentTypeDisplayLabel(p) : '',
      isProfitPaymentType(p.paymentType) ? psPersonName(p.profitPerson) : '',
    ].filter(Boolean).join(' ').toLowerCase();
    if (!searchTextMatches(searchable, kw)) return false;
    return true;
  });
  const statsRows = PAYABLES.filter(p => {
    if (!canViewPayableRow(p)) return false;
    if (filterCase && p.case !== filterCase) return false;
    if (filterYear && !payableDate(p).startsWith(filterYear)) return false;
    if (!inDateRange(payableDate(p), fromDate, toDate)) return false;
    const searchable = [
      p.vendor, p.summary, p.caseName, p.case, p.person,
      p.wantDate, p.transferDate, p.doneDate, p.ticket, p.bank,
      searchAmountText(p.amount),
      showPaymentType ? apPaymentTypeDisplayLabel(p) : '',
      isProfitPaymentType(p.paymentType) ? psPersonName(p.profitPerson) : '',
    ].filter(Boolean).join(' ').toLowerCase();
    if (!searchTextMatches(searchable, kw)) return false;
    return true;
  });
  // 「全年累計應付」要能超過目前瀏覽的日期區間（跟個案／年份／搜尋一起篩，但不受起訖日期限制）。
  const yearRows = PAYABLES.filter(p => {
    if (!canViewPayableRow(p)) return false;
    if (filterCase && p.case !== filterCase) return false;
    if (filterYear && !payableDate(p).startsWith(filterYear)) return false;
    const searchable = [
      p.vendor, p.summary, p.caseName, p.case, p.person,
      p.wantDate, p.transferDate, p.doneDate, p.ticket, p.bank,
      searchAmountText(p.amount),
      showPaymentType ? apPaymentTypeDisplayLabel(p) : '',
      isProfitPaymentType(p.paymentType) ? psPersonName(p.profitPerson) : '',
    ].filter(Boolean).join(' ').toLowerCase();
    if (!searchTextMatches(searchable, kw)) return false;
    return true;
  });
  const allRows = sortOpsRows(baseRows, sortMode, payableDate, p => p.vendor, p => p.amount);
  // 下個月（含）以後的帳（期票、ACH、股東往來的分期）預設收起來，列表只留一行合計，點了才展開。
  const futureFrom = pyFutureStart();
  const isFuture = p => payableDate(p) >= futureFrom;
  const futureRows = allRows.filter(isFuture);
  const rows = pyFutureCollapsed ? allRows.filter(p => !isFuture(p)) : allRows;
  const foldRow = futureRows.length ? pyFutureFoldRow(futureRows, payableDate, futureFrom) : '';
  const foldAtEnd = sortMode === 'date-asc';
  const statusLabel = {pending:'待審核', approved:'待付款', paid:'已付款'};
  const statusClass = {pending:'tag-pending', approved:'tag-active', paid:'tag-done'};
  const tbody = document.getElementById('py-tbody');
  if (!tbody) return;
  if (rows.length === 0) {
    tbody.innerHTML = (foldAtEnd ? '' : foldRow) + (foldRow && pyFutureCollapsed ? '' : `<tr><td colspan="17" style="text-align:center;padding:32px;color:var(--text3)">無資料</td></tr>`) + (foldAtEnd ? foldRow : '');
  } else {
    tbody.innerHTML = (foldAtEnd ? '' : foldRow) + rows.map((p,i) => `
      <tr style="border-bottom:1px solid var(--border)" onmouseover="this.style.background='var(--surface2)'" onmouseout="this.style.background=''">
        <td style="padding:10px 14px;color:var(--text3);font-size:11px">${String(i+1).padStart(3,'0')}</td>
        <td style="padding:10px 6px 10px 14px;white-space:nowrap">
          <div style="font-size:12px;font-weight:500;white-space:normal">${isProfitPaymentType(p.paymentType) ? (p.profitCaseCodes||[]).map(code => CASES.find(c=>c.code===code)?.name || code).join('、') : (p.caseName||'')}</div>
          <div style="font-size:11px;font-family:'DM Mono',monospace;color:var(--accent)">${showPaymentType && isProfitPaymentType(p.paymentType) ? '分潤款' : caseCodeBreak(p.case||'—')}</div>
        </td>
        <td style="padding:10px 6px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:115px" title="${p.vendor}">${p.vendor}</td>
        <td style="padding:10px 14px;color:var(--text2);font-size:12px;white-space:normal;line-height:1.45;overflow-wrap:anywhere;min-width:170px;max-width:280px" title="${p.summary||''}">${p.summary||''}${showPaymentType && apPaymentTypeDisplayLabel(p) ? `<div style="margin-top:3px;font-size:10px;color:var(--accent);line-height:1.4">${apPaymentTypeDisplayLabel(p)}${isProfitPaymentType(p.paymentType) ? ' · ' + psPersonName(p.profitPerson) : ''}</div>` : ''}${showPaymentType ? apOverheadLinkLine(p) : ''}</td>
        <td style="padding:10px 14px;text-align:right;font-family:'DM Mono',monospace;font-weight:600">$${p.amount.toLocaleString('zh-TW')}</td>
        <td class="nowrap-col" style="padding:10px 14px;text-align:center;font-size:12px">${p.wantDate||'—'}</td>
        <td class="nowrap-col col-date" style="padding:10px 14px;text-align:center;font-size:12px">${p.transferDate||'—'}</td>
        <td class="nowrap-col col-date" style="padding:10px 14px;text-align:center;font-size:12px">${p.doneDate||'—'}</td>
        <td class="nowrap-col col-date" style="padding:10px 14px;text-align:center;font-size:12px">${p.ticket||'—'}</td>
        <td style="padding:10px 14px;text-align:center">
          <span class="tag ${p.invoice==='有'?'tag-done':p.invoice==='待補'?'tag-pending':'tag-inactive'}">${p.invoice}</span>
        </td>
        <td style="padding:10px 14px;text-align:center">
          <span class="tag ${p.receipt==='有'?'tag-done':p.receipt==='待補'?'tag-pending':'tag-inactive'}">${p.receipt}</span>
        </td>
        <td style="padding:10px 14px;text-align:center;white-space:nowrap">
          ${p.invoiceLink ? `<a href="${p.invoiceLink}" target="_blank" style="color:var(--accent);font-size:12px;text-decoration:none;margin-right:4px" title="開啟請款單">📄</a>` : '<span style="color:var(--text3);font-size:11px">無</span>'}
          ${p.receiptLink ? `<a href="${p.receiptLink}" target="_blank" style="color:var(--accent);font-size:12px;text-decoration:none" title="開啟發票">🧾</a>` : ''}
          ${manage ? `<button class="btn btn-ghost btn-sm" style="font-size:10px;padding:1px 5px;margin-left:4px" onclick="openLinks(${p.id})" title="設定附件連結">⋯</button>` : ''}
          ${Array.isArray(p.attachments) && p.attachments.length ? `<button class="btn btn-ghost btn-sm" style="font-size:10px;padding:1px 6px;margin-left:4px" onclick="receiptOpenAttachModal('PAYABLES',${p.id})" title="單據">單據（${p.attachments.length}）</button>` : ''}
        </td>
        <td class="person-col" style="padding:10px 14px;text-align:center;font-size:12px">${p.person}</td>
        <td style="padding:10px 14px;text-align:center">${pyStatusCellHtml(p, pyIsReserved(p) ? `<span class="tag tag-active" title="已跟銀行預約匯款／自動扣款，${p.doneDate} 才從銀行扣款；資金試算會扣到銀行餘額登錄日過了這天為止">已預約 ${p.doneDate.slice(5)}</span>` : `<span class="tag ${statusClass[p.status]||'tag-pending'}">${statusLabel[p.status]||'未設定'}</span>`, manage)}</td>
        <td class="col-bank" style="padding:10px 14px;text-align:center;font-size:12px">${pyBankShort(p.bank)}</td>
        <td class="col-bank" style="padding:6px 10px;max-width:100px">
          <input type="text" value="${p.note||''}" placeholder="${manage?'點此輸入備註…':''}" ${manage?'':'readonly'} title="${p.note||''}"
            style="background:transparent;border:none;outline:none;width:100%;font-size:12px;color:var(--text2);cursor:text;padding:4px 6px;border-radius:4px;text-overflow:ellipsis"
            onfocus="this.style.background='var(--surface2)';this.style.border='1px solid var(--border)'"
            onblur="this.style.background='transparent';this.style.border='none';pyUpdateNote(${p.id},this.value)"
            onkeydown="if(event.key==='Enter')this.blur()">
        </td>
        <td style="padding:10px 14px;text-align:center;white-space:nowrap">
          <div style="display:flex;align-items:center;justify-content:center;gap:4px;flex-wrap:wrap">
            ${manage && p.status==='pending'  ? `<button class="btn btn-sm" style="background:var(--success-bg);color:var(--success);border:1px solid rgba(110,184,148,0.3)" onclick="event.stopPropagation();openApprove(${p.id})">核准</button><button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();rejectPayable(${p.id})">退回</button>` : ''}
            ${manage && p.status==='approved' ? `<button class="btn btn-primary btn-sm" onclick="event.stopPropagation();markPaid(${p.id})">標記已付款</button>` : ''}
            ${manage ? (p.systemLocked ? `<button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();openEditPayableModal(${p.id})">編輯付款資訊</button><span style="font-size:10px;color:var(--text3)">結算鎖定</span>` : `<select class="filter-select compact-action-select" aria-label="應付單操作" onchange="payableDocumentAction(this,${p.id})"><option value="">選項⋯</option><option value="clone">複製單據</option><option value="edit">編輯單據</option><option value="delete">刪除單據</option></select>`) : (p.status!=='paid' ? '<span style="font-size:11px;color:var(--text3)">唯讀</span>' : '')}
          </div>
        </td>
      </tr>`).join('') + (foldAtEnd ? foldRow : '');
  }
  updatePayableStats(statsRows, yearRows);
  updateRemindNavBadges();
}

function updatePayableStats(scopeRows = null, yearScopeRows = null) {
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
  if (!canSeeFinancialTotals()) {
    set('py-stat-pending-count', '—');
    set('py-stat-pending-amt', '僅管理者');
    set('py-stat-approved-amt', '—');
    set('py-stat-approved-count', '僅管理者');
    set('py-stat-paid-amt', '—');
    set('py-stat-paid-count', '僅管理者');
    set('py-stat-total-amt', '—');
    set('py-stat-total-sub', '僅管理者');
    const badge = document.getElementById('py-badge-pending');
    if (badge) badge.style.display = 'none';
    return;
  }
  const visiblePayables = scopeRows || PAYABLES.filter(p => !p.case || userCanViewCaseFinancials(p.case, 'payable'));
  const pending  = visiblePayables.filter(p => p.status==='pending');
  const approved = visiblePayables.filter(p => p.status==='approved');
  const paid     = visiblePayables.filter(p => p.status==='paid');
  // 卡片只顯示到元：少數舊應付金額有小數（例：63,409.5），資料保留原值不改，只在合計時四捨五入。
  const sum = arr => Math.round(arr.reduce((s,p)=>s+(Number(p.amount)||0),0));
  set('py-stat-pending-count', pending.length + ' 筆');
  set('py-stat-pending-amt', '$' + sum(pending).toLocaleString('zh-TW'));
  set('py-stat-approved-amt', '$' + sum(approved).toLocaleString('zh-TW'));
  set('py-stat-approved-count', approved.length + ' 筆');

  const selYear = document.getElementById('py-filter-year')?.value || '';
  const paidDate = p => p.doneDate || p.transferDate || p.wantDate || '';
  // 已付款合計：跟「待審核」「待付款」一樣算目前篩選範圍內的，不要另外跟「今天的真實月份」交集——
  // 不然瀏覽別的月份時，明明畫面上一堆已付款，這裡卻顯示 $0，看起來像沒統計到。
  // 全年累計應付：故意不受起訖日期篩選影響（跟個案／年份／搜尋一起篩），不然篩了某個月份區間，
  // 這裡會跟「已付款合計」算出一樣的數字，看起來像沒有把全年度算進去。
  const yearBasePayables = yearScopeRows || visiblePayables;
  const yearPaid = yearScopeRows ? yearBasePayables.filter(p => p.status === 'paid') : paid;
  const paidScopedYear = selYear ? yearPaid.filter(p => paidDate(p).startsWith(selYear)) : yearPaid;

  set('py-stat-paid-amt', '$' + sum(paid).toLocaleString('zh-TW'));
  set('py-stat-paid-count', paid.length + ' 筆');
  set('py-stat-total-amt', '$' + sum(paidScopedYear).toLocaleString('zh-TW'));
  set('py-stat-total-sub', selYear ? selYear + ' 年度' : '全部年度');
  // 動態更新案件篩選下拉
  const caseFilter = document.getElementById('py-filter-case');
  if (caseFilter) {
    const curVal = caseFilter.value;
    caseFilter.innerHTML = buildCaseOptions('── 全部個案 ──', false, false, curVal, c => userCanViewCaseFinancials(c.code, 'payable'));
    caseFilter.value = curVal;
  }
  const badge = document.getElementById('py-badge-pending');
  if (badge) { badge.textContent = pending.length; badge.style.display = pending.length ? '' : 'none'; }
}

function openApprove(id) {
  if (!requireManage('payable', '您沒有核准應付帳款的權限')) return;
  pyApproveTarget = PAYABLES.find(p => p.id===id);
  if (!pyApproveTarget) return;
  const p = pyApproveTarget;
  document.getElementById('ap-vendor').value        = p.vendor;
  document.getElementById('ap-amount').value        = p.amount.toLocaleString('zh-TW');
  document.getElementById('ap-bank').value          = p.bank || '';
  document.getElementById('ap-transfer-date').value = p.transferDate || '';
  document.getElementById('ap-done-date').value     = p.doneDate || '';
  document.getElementById('ap-ticket').value        = p.ticket || '';
  document.getElementById('ap-note').value          = p.note || '';
  openModal('modal-approve-payable');
}

function confirmApprove() {
  if (!requireManage('payable', '您沒有核准應付帳款的權限')) return;
  if (!pyApproveTarget) return;
  const bank   = document.getElementById('ap-bank').value;
  const date   = document.getElementById('ap-transfer-date').value;
  const doneDate = document.getElementById('ap-done-date').value;
  const vendor = document.getElementById('ap-vendor').value.trim();
  const amtRaw = document.getElementById('ap-amount').value.trim();
  if (!vendor) { showToast('請填寫受款廠商', 'error'); return; }
  if (!bank)   { showToast('請選擇付款銀行', 'error'); return; }
  if (!date)   { showToast('請填寫預約匯款日', 'error'); return; }
  Object.assign(pyApproveTarget, {
    status: doneDate ? 'paid' : 'approved',
    vendor, amount: Number.isFinite(opsMoneyInput(amtRaw, pyApproveTarget.amount)) ? opsMoneyInput(amtRaw, pyApproveTarget.amount) : pyApproveTarget.amount,
    bank, transferDate: date,
    doneDate,
    ticket:   document.getElementById('ap-ticket').value,
    note:     document.getElementById('ap-note').value
  });
  touchRowMeta(pyApproveTarget);
  syncTaxLiabilityForPayable(pyApproveTarget);
  pyRebuildRentOverhead();
  closeModal('modal-approve-payable');
  renderPayable();
  renderCases();
  renderDashboard();
  renderProfit();
  renderProfitShare();
  renderOverhead();
  saveData();
  showToast(doneDate ? '已核准並依完成匯款日標記為已付款 ✓' : '已核准，移至待付款 ✓', 'success');
}

function pyUpdateNote(id, val) {
  if (!canManage('payable')) return;
  const p = PAYABLES.find(x => x.id===id);
  if (p) { p.note = val; touchRowMeta(p); pyRebuildRentOverhead(); renderOverhead(); saveData(); }
}

let pyLinkTarget = null;
function openLinks(id) {
  if (!requireManage('payable')) return;
  pyLinkTarget = PAYABLES.find(p => p.id===id);
  if (!pyLinkTarget) return;
  document.getElementById('link-invoice').value = pyLinkTarget.invoiceLink || '';
  document.getElementById('link-receipt').value = pyLinkTarget.receiptLink || '';
  receiptClearQueued('links-modal');
  openModal('modal-links');
  receiptRenderLinksModal();
}
function saveLinks() {
  if (!requireManage('payable')) return;
  if (!pyLinkTarget) return;
  pyLinkTarget.invoiceLink = document.getElementById('link-invoice').value.trim();
  pyLinkTarget.receiptLink = document.getElementById('link-receipt').value.trim();
  touchRowMeta(pyLinkTarget);
  closeModal('modal-links');
  renderPayable();
  saveData();
  showToast('附件連結已儲存 ✓', 'success');
}

// 來源：行政院人事行政總處 115、116 年政府行政機關辦公日曆表。
// 週六、週日由程式判斷；此表收錄落在週一至週五的政府放假日與補假日。
const TW_GOV_WEEKDAY_HOLIDAYS = new Set([
  '2026-01-01','2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-02-27',
  '2026-04-03','2026-04-06','2026-05-01','2026-06-19','2026-09-25','2026-09-28','2026-10-09',
  '2026-10-26','2026-12-25',
  '2027-01-01','2027-02-04','2027-02-05','2027-02-08','2027-02-09','2027-02-10','2027-03-01',
  '2027-04-05','2027-04-06','2027-04-30','2027-06-09','2027-09-15','2027-09-28','2027-10-11',
  '2027-10-25','2027-12-24','2027-12-31'
]);

function pyIsGovernmentWorkday(date) {
  const day = date.getDay();
  return day !== 0 && day !== 6 && !TW_GOV_WEEKDAY_HOLIDAYS.has(localDateKey(date));
}

function pyScheduledPaymentDate(reservationDate) {
  const parts = String(reservationDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return reservationDate || '';
  let [year, month, day] = parts;
  let payDay = 10;
  if (day >= 9 && day <= 18) payDay = 20;
  else if (day >= 19 && day <= 28) payDay = 30;
  else if (day >= 29) {
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  const scheduled = new Date(year, month - 1, payDay, 12, 0, 0);
  while (!pyIsGovernmentWorkday(scheduled)) scheduled.setDate(scheduled.getDate() - 1);
  return localDateKey(scheduled);
}

function markPaid(id) {
  if (!requireManage('payable', '您沒有標記付款的權限')) return;
  const p = PAYABLES.find(x => x.id===id);
  if (!p) return;
  const before = auditClone(p);
  const today = localDateKey(new Date());
  let actualRentDate = '';
  const isOverheadVariable = apIsOverheadVariablePayable(p);
  if (pyIsCompanyRentPayable(p) || isOverheadVariable) {
    actualRentDate = prompt(isOverheadVariable ? '請確認實際完成付款日（列入公司開銷不固定支出的月份以此日期為準）：' : '請確認公司房租實際完成付款日（歸屬月份以此日期為準）：', today);
    if (actualRentDate === null) return;
    const parsed = new Date(`${actualRentDate}T12:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(actualRentDate) || Number.isNaN(parsed.getTime()) || localDateKey(parsed) !== actualRentDate) {
      showToast('實際付款日格式不正確，請使用 YYYY-MM-DD', 'error');
      return;
    }
  }
  p.status = 'paid';
  p.transferDate = today;
  // 支票／期票：錢在票期才從銀行出去，完成日＝票期（不是 10／20／30 號的匯款批次）。
  p.doneDate = actualRentDate || p.ticket || pyScheduledPaymentDate(today);
  touchRowMeta(p);
  syncTaxLiabilityForPayable(p);
  pyRebuildRentOverhead();
  normalizeProfitPayables();
  recordAuditLog('markPaid', 'payable', p.id, before, p, {
    riskLevel:'high',
    targetLabel:`${p.vendor || '受款人未填'}／${p.summary || '付款項目未填'}`,
    fields:['status','amount','vendor','summary','transferDate','doneDate','bank','paymentType','case','caseName']
  });
  renderPayable(); renderPayreq(); renderCases(); renderOverhead(); renderDashboard(); renderProfit();
  renderProfitShare();
  // 同一組期票（開票時就把後面每期都跟銀行預約好）：問要不要一起標「已預約」，各張到票期才算扣款。
  const series = pyTicketSeries(p).filter(x => x.status === 'approved');
  let more = 0;
  if (series.length && confirm(`同一組期票還有 ${series.length} 張待付款（${series[0].ticket} ～ ${series[series.length - 1].ticket}）。\n\n如果都已經跟銀行預約好轉帳或自動扣款，要一起標記為「已預約」嗎？\n各張到票期才算從銀行扣款，資金試算照票期扣。`)) {
    series.forEach(x => {
      const b = auditClone(x);
      Object.assign(x, { status: 'paid', transferDate: today, doneDate: x.ticket });
      touchRowMeta(x);
      syncTaxLiabilityForPayable(x);
      recordAuditLog('markPaid', 'payable', x.id, b, x, { riskLevel: 'high', targetLabel: `${x.vendor || '受款人未填'}／${x.summary || '付款項目未填'}（整組預約）`,
        fields: ['status', 'transferDate', 'doneDate'] });
    });
    more = series.length;
    pyRebuildRentOverhead();
    normalizeProfitPayables();
    renderPayable(); renderCases(); renderDashboard(); renderProfit(); renderProfitShare();
  }
  saveData();
  showToast(more ? `已預約 ${more + 1} 張：${p.doneDate} ～ ${series[series.length - 1].ticket}，各張到票期才算扣款 ✓` : `已預約匯款：${p.transferDate}；預定完成：${p.doneDate} ✓`, 'success');
}

function pyIsCompanyRentPayable(p) {
  if (!p || p.paymentType !== 'overhead_link') return false;
  const text = `${p.vendor || ''} ${p.summary || ''} ${p.note || ''}`;
  return text.includes('房租') && !String(p.case || '').trim();
}

function pyRebuildRentOverhead() {
  const idx = OH_FIXED_CONFIG.indexOf('房租');
  if (idx < 0) return;
  const linkedByMonth = new Map();
  PAYABLES.filter(p => p.status === 'paid' && pyIsCompanyRentPayable(p)).forEach(p => {
    const date = p.doneDate || p.transferDate || p.wantDate || '';
    const month = date.slice(0,7);
    if (!prIsValidMonth(month)) return;
    if (!linkedByMonth.has(month)) linkedByMonth.set(month, []);
    linkedByMonth.get(month).push(p);
  });
  const months = new Set(linkedByMonth.keys());
  Object.entries(OVERHEAD || {}).forEach(([month, data]) => {
    if (data?.rentPayableManaged) months.add(month);
  });
  months.forEach(month => {
    if (!OVERHEAD[month]) ohInitMonth(month);
    const data = OVERHEAD[month];
    data.fixed = data.fixed || OH_FIXED_CONFIG.map(()=>0);
    data.fixedNotes = data.fixedNotes || OH_FIXED_CONFIG.map(()=>'');
    while (data.fixed.length < OH_FIXED_CONFIG.length) data.fixed.push(0);
    while (data.fixedNotes.length < OH_FIXED_CONFIG.length) data.fixedNotes.push('');
    if (!data.rentPayableManaged) {
      data.rentManualBackup = Number(data.fixed[idx]) || 0;
      data.rentManualNoteBackup = String(data.fixedNotes[idx] || '');
    }
    const rows = (linkedByMonth.get(month) || []).sort((a,b) => Number(a.id) - Number(b.id));
    data.rentPayableManaged = true;
    data.rentPayableLinks = rows.map(p => ({
      payableId:p.id,
      amount:Number(p.amount) || 0,
      paidDate:p.doneDate || p.transferDate || p.wantDate || '',
      vendor:p.vendor || '',
      summary:p.summary || ''
    }));
    data.fixed[idx] = data.rentPayableLinks.reduce((sum, row) => sum + row.amount, 0);
    data.fixedNotes[idx] = data.rentPayableLinks.map(row =>
      `AP#${row.payableId} 應付已付款連動：${row.vendor || '受款人未填'}／${row.summary || '房租'}／${row.amount.toLocaleString('zh-TW')}／${row.paidDate}`
    ).join('；');
  });
  pyRebuildAdditionalPayableOverhead();
}

function pyMonthOffset(month, offset) {
  const match = String(month || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return '';
  const date = new Date(Number(match[1]), Number(match[2]) - 1 + Number(offset || 0), 1, 12, 0, 0);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function pyRebuildAdditionalPayableOverhead() {
  const managedVariableTypes = new Set(['payable_overhead_link', 'prepaid_amortization']);
  Object.values(OVERHEAD || {}).forEach(data => {
    if (!data || typeof data !== 'object') return;
    if (!Array.isArray(data.variable)) data.variable = [];
    data.variable = data.variable.filter(row => !managedVariableTypes.has(row.sourceType));
  });

  const fixedGroups = new Map();
  // 公司房租已由 pyRebuildRentOverhead 寫入固定支出「房租」；這裡再算一次會重複（2026-01～03 曾顯示 60,000）。
  PAYABLES.filter(p => p.status === 'paid' && p.paymentType === 'overhead_link' && p.overheadTreatment === 'fixed' && p.overheadItem && !pyIsCompanyRentPayable(p)).forEach(p => {
    const month = String(p.doneDate || p.transferDate || p.wantDate || '').slice(0, 7);
    if (!prIsValidMonth(month)) return;
    const key = `${month}|${p.overheadItem}`;
    if (!fixedGroups.has(key)) fixedGroups.set(key, { month, item:p.overheadItem, rows:[] });
    fixedGroups.get(key).rows.push(p);
  });
  const fixedKeys = new Set(fixedGroups.keys());
  Object.entries(OVERHEAD || {}).forEach(([month, data]) => {
    Object.entries(data?.fixedPayableManagedItems || {}).forEach(([item, meta]) => {
      const key = `${month}|${item}`;
      if (fixedKeys.has(key)) return;
      const idx = OH_FIXED_CONFIG.indexOf(item);
      // 房租的金額與備註由房租連動負責，只移除舊的重複紀錄，不還原成重複前的數字。
      if (item === '房租' && data.rentPayableManaged) { delete data.fixedPayableManagedItems[item]; return; }
      if (idx >= 0) {
        data.fixed[idx] = Number(meta.manualBackup) || 0;
        data.fixedNotes[idx] = String(meta.manualNoteBackup || '');
      }
      delete data.fixedPayableManagedItems[item];
    });
  });
  fixedGroups.forEach(({month, item, rows}) => {
    if (!OH_FIXED_CONFIG.includes(item)) {
      OH_FIXED_CONFIG.push(item);
      Object.values(OVERHEAD).forEach(monthData => {
        if (Array.isArray(monthData.fixed)) monthData.fixed.push(0);
        if (Array.isArray(monthData.fixedNotes)) monthData.fixedNotes.push('');
      });
    }
    if (!OVERHEAD[month]) ohInitMonth(month);
    const data = OVERHEAD[month];
    const idx = OH_FIXED_CONFIG.indexOf(item);
    data.fixedPayableManagedItems = data.fixedPayableManagedItems || {};
    const existing = data.fixedPayableManagedItems[item];
    const meta = existing || {
      manualBackup:Number(data.fixed[idx]) || 0,
      manualNoteBackup:String(data.fixedNotes[idx] || '')
    };
    meta.links = rows.map(p => ({ sourceKey:p.sourceKey || '', payableId:p.id, amount:Number(p.amount) || 0, paidDate:p.doneDate || p.transferDate || p.wantDate || '' }));
    data.fixedPayableManagedItems[item] = meta;
    data.fixed[idx] = (Number(meta.manualBackup) || 0) + meta.links.reduce((sum, row) => sum + row.amount, 0);
    const linkedNotes = rows.map(p => `AP#${p.id} ${p.vendor || '受款人未填'}／${p.summary || item}／${(Number(p.amount)||0).toLocaleString('zh-TW')}`).join('；');
    data.fixedNotes[idx] = [meta.manualNoteBackup, linkedNotes].filter(Boolean).join('；');
  });

  PAYABLES.filter(p => p.status === 'paid' && p.paymentType === 'overhead_link' && p.overheadTreatment === 'variable').forEach(p => {
    const month = String(p.doneDate || p.transferDate || p.wantDate || '').slice(0, 7);
    if (!prIsValidMonth(month)) return;
    if (!OVERHEAD[month]) ohInitMonth(month);
    OVERHEAD[month].variable.push({
      id:ohVarNextId++, sourceKey:`overhead-payable:${p.sourceKey || p.id}`, sourcePayableId:p.id,
      sourceType:'payable_overhead_link', name:p.overheadItem || p.summary || '公司不固定開銷',
      amount:Number(p.amount) || 0, note:`應付已付款連動：${p.vendor || '受款人未填'}／${p.summary || ''}`
    });
  });

  PAYABLES.filter(p => p.status === 'paid' && p.paymentType === 'prepaid_expense' && p.amortizationStartMonth && Number(p.amortizationMonths) > 0).forEach(p => {
    const months = Math.max(1, Math.trunc(Number(p.amortizationMonths)));
    const total = Math.round(Number(p.amount) || 0);
    const monthly = Math.round(total / months);
    let allocated = 0;
    for (let i = 0; i < months; i += 1) {
      const month = pyMonthOffset(p.amortizationStartMonth, i);
      if (!month) continue;
      if (!OVERHEAD[month]) ohInitMonth(month);
      const amount = i === months - 1 ? total - allocated : monthly;
      allocated += amount;
      OVERHEAD[month].variable.push({
        id:ohVarNextId++, sourceKey:`amortization:${p.sourceKey || p.id}:${month}`, sourcePayableId:p.id,
        sourceType:'prepaid_amortization', name:p.overheadItem || p.summary || '預付費用攤提', amount,
        note:`${p.vendor || '受款人未填'}／${p.summary || ''}；第 ${i + 1}/${months} 期攤提`
      });
    }
  });
}

function rejectPayable(id) {
  if (!requireManage('payable', '您沒有退回應付帳款的權限')) return;
  const p = PAYABLES.find(row => row.id === id);
  if (!p) return;
  if (!confirm(`確定退回並移除這筆應付帳款？\n${p.vendor || '受款人未填'}／${p.summary || '項目未填'}\n$${(p.amount || 0).toLocaleString('zh-TW')}`)) return;
  const before = auditClone(p);
  PAYABLES = PAYABLES.filter(p => p.id!==id);
  TAX_LIABILITIES = TAX_LIABILITIES.filter(r => String(r.sourcePayableId) !== String(id));
  pyRebuildRentOverhead();
  recordAuditLog('reject', 'payable', id, before, null, {
    riskLevel:'high',
    targetLabel:`${before.vendor || '受款人未填'}／${before.summary || '項目未填'}`
  });
  renderPayable();
  renderCases();
  renderDashboard();
  renderProfit();
  renderProfitShare();
  renderOverhead();
  saveData();
  showToast('已退回並移除', 'warning');
}


function openAddPayableModal() {
  if (!requireManage('payable', '您沒有新增應付帳款的權限')) return;
  const caseEl = document.getElementById('ap-add-case'); if (caseEl) caseEl.value = '';
  refreshAllCaseDropdowns();
  // 填充廠商 datalist
  const dl = document.getElementById('dl-ap-vendors');
  if (dl) dl.innerHTML = VENDORS.slice().sort((a,b) => String(a.code || '').localeCompare(String(b.code || ''), 'zh-TW', {numeric:true})).map(v => `<option value="${v.code} - ${v.name}">`).join('');
  // 重設為新增模式
  document.getElementById('ap-edit-id').value = '';
  document.getElementById('ap-modal-title').textContent = '手動新增應付帳款';
  document.getElementById('ap-submit-btn').textContent  = '新增';
  const lockedHint = document.getElementById('ap-locked-payment-hint');
  if (lockedHint) lockedHint.style.display = 'none';
  ['ap-add-vendor','ap-add-amount','ap-add-summary','ap-add-payment-type','ap-add-profit-person','ap-add-person'].forEach(fieldId => {
    const el = document.getElementById(fieldId); if (el) el.disabled = false;
  });
  const amountEl = document.getElementById('ap-add-amount');
  if (amountEl) amountEl.placeholder = '例：420,000';
  // 清空欄位
  ['ap-add-vendor','ap-add-amount','ap-add-summary','ap-add-note','ap-add-date','ap-add-transfer-date','ap-add-done-date','ap-add-ticket','ap-add-overhead-item','ap-add-amortization-start','ap-add-amortization-months','ap-add-overhead-var-item'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  const bankEl = document.getElementById('ap-add-bank'); if (bankEl) bankEl.value = '';
  const typeEl = document.getElementById('ap-add-payment-type'); if (typeEl) typeEl.value = 'vendor';
  const profitPersonEl = document.getElementById('ap-add-profit-person'); if (profitPersonEl) profitPersonEl.value = 'peng';
  fillActiveUserNameSelect('ap-add-person', currentUser.name);
  // 清掉上一次開窗留下的分潤個案勾選，避免已結算個案被帶進新的分潤款。
  const profitCaseList = document.getElementById('ap-profit-case-list'); if (profitCaseList) profitCaseList.innerHTML = '';
  apTogglePaymentType([]);
  // 重設 radio
  ['rg-ap-inv','rg-ap-rec'].forEach(gid => {
    const g = document.getElementById(gid); if (!g) return;
    g.querySelectorAll('.radio-opt').forEach((o,i) => {
      const active = i === 0;
      o.classList.toggle('selected', active);
      o.querySelector('.radio-dot').classList.toggle('filled', active);
    });
  });
  openModal('modal-add-payable');
}

function openEditPayableModal(id) {
  if (!requireManage('payable', '您沒有編輯應付帳款的權限')) return;
  const p = PAYABLES.find(x => x.id === id);
  if (!p) return;
  const caseEl = document.getElementById('ap-add-case');
  if (caseEl) caseEl.innerHTML = buildCaseOptions('── 選擇個案名稱 ──', false, true, p.case || '');
  const dl = document.getElementById('dl-ap-vendors');
  if (dl) dl.innerHTML = VENDORS.slice().sort((a,b) => String(a.code || '').localeCompare(String(b.code || ''), 'zh-TW', {numeric:true})).map(v => `<option value="${v.code} - ${v.name}">`).join('');
  // 設定編輯模式
  document.getElementById('ap-edit-id').value = id;
  document.getElementById('ap-modal-title').textContent = '編輯應付帳款';
  document.getElementById('ap-submit-btn').textContent  = '儲存修改';
  // 填入資料
  if (caseEl) caseEl.value = p.case || '';
  document.getElementById('ap-add-vendor').value  = p.vendor  || '';
  document.getElementById('ap-add-amount').value  = p.amount  ? p.amount.toLocaleString('zh-TW') : '';
  document.getElementById('ap-add-summary').value = p.summary || '';
  document.getElementById('ap-add-note').value    = p.note || '';
  document.getElementById('ap-add-date').value    = p.wantDate || '';
  document.getElementById('ap-add-transfer-date').value = p.transferDate || '';
  document.getElementById('ap-add-done-date').value     = p.doneDate || '';
  document.getElementById('ap-add-ticket').value        = p.ticket || '';
  document.getElementById('ap-add-overhead-item').value = p.overheadItem || '';
  document.getElementById('ap-add-amortization-start').value = p.amortizationStartMonth || '';
  document.getElementById('ap-add-amortization-months').value = p.amortizationMonths || '';
  const overheadVarEl = document.getElementById('ap-add-overhead-var-item');
  if (overheadVarEl) overheadVarEl.value = apIsOverheadVariablePayable(p) ? (p.overheadItem || '') : '';
  const bankEl = document.getElementById('ap-add-bank'); if (bankEl) bankEl.value = p.bank || '';
  const statusEl = document.getElementById('ap-add-status'); if (statusEl) statusEl.value = p.status || 'approved';
  const typeEl = document.getElementById('ap-add-payment-type'); if (typeEl) typeEl.value = apIsOverheadVariablePayable(p) ? 'overhead_variable' : (p.paymentType || 'vendor');
  const profitPersonEl = document.getElementById('ap-add-profit-person'); if (profitPersonEl) profitPersonEl.value = p.profitPerson || 'peng';
  apTogglePaymentType(p.profitCaseCodes || (p.case ? [p.case] : []));
  // 設定 radio
  const setRadio = (gid, val) => {
    const g = document.getElementById(gid); if (!g) return;
    g.querySelectorAll('.radio-opt').forEach(o => {
      const match = o.textContent.trim() === val;
      o.classList.toggle('selected', match);
      o.querySelector('.radio-dot').classList.toggle('filled', match);
    });
  };
  setRadio('rg-ap-inv', p.invoice || '有');
  setRadio('rg-ap-rec', p.receipt || '有');
  fillActiveUserNameSelect('ap-add-person', p.person || currentUser.name, { includeInactive:true });
  const personEl = document.getElementById('ap-add-person'); if (personEl) personEl.value = p.person || '';
  const lockedIds = ['ap-add-vendor','ap-add-payment-type','ap-add-profit-person','ap-add-person'];
  lockedIds.forEach(fieldId => {
    const el = document.getElementById(fieldId);
    if (el) el.disabled = !!p.systemLocked;
  });
  const amountEl = document.getElementById('ap-add-amount');
  if (amountEl) {
    amountEl.disabled = false;
    amountEl.placeholder = p.systemLocked ? '本次付款金額；少於待付款會保留餘額' : '例：420,000';
  }
  const lockedHint = document.getElementById('ap-locked-payment-hint');
  if (lockedHint) lockedHint.style.display = p.systemLocked ? '' : 'none';
  document.querySelectorAll('#ap-profit-case-list input').forEach(el => { el.disabled = !!p.systemLocked; });
  if (p.systemLocked) document.getElementById('ap-modal-title').textContent = '編輯結算款付款資訊';
  apUpdateAmortizationPreview();
  openModal('modal-add-payable');
}

function clonePayable(id) {
  if (!requireManage('payable', '您沒有新增應付帳款的權限')) return;
  const p = PAYABLES.find(x => Number(x.id) === Number(id));
  if (!p || p.systemLocked) { showToast('系統結算款不可複製', 'error'); return; }
  openEditPayableModal(id);
  document.getElementById('ap-edit-id').value = '';
  document.getElementById('ap-modal-title').textContent = '複製應付帳款';
  document.getElementById('ap-submit-btn').textContent = '建立新應付';
  document.getElementById('ap-add-transfer-date').value = '';
  document.getElementById('ap-add-done-date').value = '';
  document.getElementById('ap-add-ticket').value = '';
  document.getElementById('ap-add-bank').value = '';
  document.getElementById('ap-add-status').value = 'pending';
}

function payableDocumentAction(select, id) {
  const action = select?.value || '';
  if (select) select.value = '';
  if (action === 'clone') clonePayable(id);
  else if (action === 'edit') openEditPayableModal(id);
  else if (action === 'delete') deletePayableConfirm(id);
}

function apTogglePaymentType(selectedCodes = null) {
  const type = document.getElementById('ap-add-payment-type')?.value || 'vendor';
  const isProfit = isProfitPaymentType(type);
  const requiresVendorCase = type === 'vendor' || type === 'family_pass_through' || type === 'private_loan';
  const personField = document.getElementById('ap-profit-person-field');
  if (personField) personField.style.display = isProfit ? '' : 'none';
  const profitPersonEl = document.getElementById('ap-add-profit-person');
  if (profitPersonEl && isProfit) {
    const currentPerson = profitPersonEl.value;
    profitPersonEl.innerHTML = psParticipantList().map(p => `<option value="${p.id}">${p.name}</option>`).join('');
    if ([...profitPersonEl.options].some(o => o.value === currentPerson)) profitPersonEl.value = currentPerson;
  }
  const profitCasesField = document.getElementById('ap-profit-cases-field');
  if (profitCasesField) profitCasesField.style.display = isProfit ? '' : 'none';
  const vendorCaseField = document.getElementById('ap-vendor-case-field');
  if (vendorCaseField) vendorCaseField.style.display = requiresVendorCase ? '' : 'none';
  const caseEl = document.getElementById('ap-add-case');
  if (caseEl) caseEl.required = requiresVendorCase;
  const amortizationFields = document.getElementById('ap-amortization-fields');
  if (amortizationFields) amortizationFields.style.display = type === 'prepaid_expense' ? '' : 'none';
  const overheadVarFields = document.getElementById('ap-overhead-var-fields');
  if (overheadVarFields) overheadVarFields.style.display = type === 'overhead_variable' ? '' : 'none';
  if (type === 'overhead_variable') apFillOverheadVarItems();
  apUpdateAmortizationPreview();
  if (isProfit) {
    const list = document.getElementById('ap-profit-case-list');
    if (list) {
      const current = Array.isArray(selectedCodes)
        ? selectedCodes
        : [...list.querySelectorAll('input:checked')].map(x => x.value);
      const canUseForProfitAdvance = c => c.status !== '結案' && psIsProfitSettlementCase(c)
        && userCanViewCaseFinancials(c.code, 'profit');
      const profitCases = CASES.filter(c => canUseForProfitAdvance(c) || current.includes(c.code));
      list.innerHTML = buildCaseCheckboxGroups(profitCases, c => current.includes(c.code), '', { flexItem:true });
      if (!profitCases.length) list.innerHTML = '<span style="padding:6px;color:var(--text3);font-size:12px">目前沒有可關聯的未結案分潤個案</span>';
    }
  }
  apSyncProfitVendor();
}

function apUpdateAmortizationPreview() {
  const preview = document.getElementById('ap-amortization-preview');
  if (!preview) return;
  const fmt = n => '$' + Math.round(n).toLocaleString('zh-TW');
  const amount = opsMoneyInput(document.getElementById('ap-add-amount')?.value || '');
  const start = document.getElementById('ap-add-amortization-start')?.value || '';
  const months = parseInt(document.getElementById('ap-add-amortization-months')?.value || '');
  if (!Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}$/.test(start) || !Number.isInteger(months) || months < 1) {
    preview.textContent = '填入金額、開始月份與期數後顯示攤提預覽。';
    return;
  }
  const [year, month] = start.split('-').map(Number);
  const endDate = new Date(year, month - 1 + months - 1, 1);
  const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2,'0')}`;
  const regular = Math.round(amount / months);
  const last = amount - regular * (months - 1);
  preview.textContent = `攤提期間 ${start}～${end}，共 ${months} 期；每月 ${fmt(regular)}，最後一期 ${fmt(last)}，合計 ${fmt(amount)}。`;
}

function apSyncStatusFromDoneDate() {
  const doneDateEl = document.getElementById('ap-add-done-date');
  const statusEl = document.getElementById('ap-add-status');
  if (doneDateEl?.value && statusEl) statusEl.value = 'paid';
}

function syncDerivedReceivableForPayable(payable) {
  if (!payable) return;
  const sourceKey = `payable:${payable.id}`;
  const existingIdx = RECEIVABLES.findIndex(r => r.sourcePayableId === payable.id || r.sourceKey === sourceKey);
  if (existingIdx >= 0) RECEIVABLES.splice(existingIdx, 1);
}

function taxPeriodFromPayable(payable, taxType) {
  const text = `${payable?.summary || ''} ${payable?.note || ''}`;
  if (taxType === '營所稅') {
    const roc = text.match(/(?:民國)?(\d{3})\s*年?\s*(?:營所稅|營利事業所得稅)/);
    if (roc) return String(Number(roc[1]) + 1911);
    return String(payable?.doneDate || payable?.transferDate || payable?.wantDate || '').slice(0,4);
  }
  const months = text.match(/(?:^|\D)(1[0-2]|0?[1-9])\s*[.、~～至\/-]\s*(1[0-2]|0?[1-9])\s*月?/);
  const year = String(payable?.doneDate || payable?.transferDate || payable?.wantDate || '').slice(0,4);
  if (months && /^\d{4}$/.test(year)) {
    const a = Number(months[1]);
    const b = Number(months[2]);
    return `${year}-${String(a).padStart(2,'0')}~${String(b).padStart(2,'0')}`;
  }
  return year;
}

function syncTaxLiabilityForPayable(payable) {
  if (!payable) return;
  const inferredType = /營所稅|營利事業所得稅/.test(`${payable.summary || ''} ${payable.note || ''}`) ? '營所稅' : '營業稅';
  const payableDate = payable.doneDate || payable.transferDate || '';
  let existingIdx = TAX_LIABILITIES.findIndex(r => String(r.sourcePayableId) === String(payable.id));
  if (existingIdx < 0) existingIdx = TAX_LIABILITIES.findIndex(r =>
    r.sourcePayableId == null && r.taxType === inferredType && Number(r.amount) === Number(payable.amount) && String(r.payDate || '') === String(payableDate)
  );
  if (payable.paymentType !== 'tax_liability') {
    if (existingIdx >= 0) TAX_LIABILITIES.splice(existingIdx, 1);
    return;
  }
  const existing = existingIdx >= 0 ? TAX_LIABILITIES[existingIdx] : null;
  const row = existing || { id:TAX_LIABILITIES.reduce((m,r) => Math.max(m, Number(r.id)||0), 0) + 1, sourceKey:`payable-tax-${payable.id}`, sourcePayableId:payable.id };
  Object.assign(row, {
    taxType:row.payableTaxFieldsAdjusted ? row.taxType : inferredType,
    period:row.payableTaxFieldsAdjusted ? row.period : taxPeriodFromPayable(payable, inferredType),
    amount:Number(payable.amount) || 0,
    payDate:payable.doneDate || payable.transferDate || '',
    status:payable.status === 'paid' ? 'paid' : 'pending',
    note:`應付 AP#${payable.id} 連動：${payable.vendor || '受款人未填'}／${payable.summary || '繳稅'}`,
    source:'payable_tax_link', sourcePayableId:payable.id,
    sourceKey:existing?.sourceKey || `payable-tax-${payable.id}`
  });
  tagCompany([row]);
  touchRowMeta(row, !existing);
  if (!existing) TAX_LIABILITIES.push(row);
}

function deletePayableConfirm(id) {
  if (!requireManage('payable', '您沒有刪除應付帳款的權限')) return;
  const p = PAYABLES.find(x => x.id === id);
  if (!p) return;
  if (p.systemLocked) { showToast('系統結算款不可單獨刪除，請由分潤關係表撤銷結算','error'); return; }
  if (!confirm(`確定刪除「${p.vendor}」$${p.amount.toLocaleString('zh-TW')} 這筆應付帳款？`)) return;
  const affectedCase = p.case;
  const linkedReceivables = RECEIVABLES.filter(r => r.sourcePayableId === id || r.sourceKey === `payable:${id}`);
  const linkedTax = TAX_LIABILITIES.filter(r => String(r.sourcePayableId) === String(id));
  rememberDeletedSourceKey(p.sourceKey);
  PAYABLES = PAYABLES.filter(x => x.id !== id);
  RECEIVABLES = RECEIVABLES.filter(r => r.sourcePayableId !== id && r.sourceKey !== `payable:${id}`);
  TAX_LIABILITIES = TAX_LIABILITIES.filter(r => String(r.sourcePayableId) !== String(id));
  auditDeletedRow('payable', p, `${p.caseName || p.case || '未指定個案'}／${p.vendor || '未填廠商'}／${p.summary || ''}`,
    { reason: linkedReceivables.length || linkedTax.length ? `使用者刪除；連帶移除應收 ${linkedReceivables.length} 筆、稅務 ${linkedTax.length} 筆` : '使用者刪除' });
  pyRebuildRentOverhead();
  refreshAccountingLinkedViews(affectedCase);
  saveData();
  showToast('已刪除 ✓', 'warning');
}

function buildProfitSettlementPayable(settlement, personRow) {
  const amount = Math.round(Number(personRow?.unpaid) || 0);
  if (!settlement || !personRow || amount <= 0) return null;
  const caseCodes = (settlement.cases || []).map(c => c.code).filter(Boolean);
  return {
    id: pyNextId++,
    sourceKey: `profit-settlement-${settlement.id}-${personRow.person}`,
    settlementId: settlement.id,
    systemLocked: true,
    psSettled: true,
    case:'', caseName:'',
    vendor:personRow.name,
    summary:`分潤結算（單號 ${settlement.id}）未領款`,
    amount,
    wantDate:settlement.date || '', transferDate:'', doneDate:'', ticket:'', bank:'',
    invoice:'無', receipt:'無', person:currentUser.name,
    profitPerson:personRow.person, paymentType:'profit_settlement',
    profitCaseCodes:caseCodes, status:'approved',
    note:`${settlement.date || ''} 系統依分潤結算自動建立`
  };
}

function psEnsureSettlementPayables(id) {
  if (!requireManage('profitshare')) return;
  const settlement = PROFIT_SETTLEMENTS.find(s => s.id === id);
  if (!settlement) return;
  const generatedIds = new Set(settlement.generatedPayableIds || []);
  const existingGenerated = PAYABLES
    .filter(p => (generatedIds.has(p.id) || (p.settlementId === settlement.id && p.paymentType === 'profit_settlement')) && p.status !== 'rejected');
  existingGenerated.forEach(p => generatedIds.add(p.id));
  const existingPeople = new Set(existingGenerated.map(p => p.profitPerson || p.vendor));
  const rows = (settlement.persons || [])
    .filter(p => (Number(p.unpaid) || 0) > 0.5)
    .filter(p => !existingPeople.has(p.person) && !existingPeople.has(p.name));
  if (!rows.length) { showToast('這次結算沒有缺漏的待付分潤款', 'warning'); return; }
  const beforeSummary = auditSummary();
  const created = rows.map(row => buildProfitSettlementPayable(settlement, row)).filter(Boolean);
  created.forEach(row => touchRowMeta(row, true));
  PAYABLES.push(...created);
  settlement.generatedPayableIds = [...generatedIds, ...created.map(row => row.id)];
  recordAuditLog('create', 'profitSettlementPayables', id, beforeSummary, auditSummary(), {
    riskLevel:'high',
    targetLabel:`補產生分潤結算 #${id} 應付`,
    diff:[{ field:'generatedPayables', beforeValue:generatedIds.size, afterValue:settlement.generatedPayableIds.length }]
  });
  renderProfitShare(); renderPayable(); renderDashboard();
  saveData();
  showToast(`已補產生 ${created.length} 筆待付分潤款 ✓`, 'success');
}

function payPartialSystemLockedPayable(p, amtNum, info) {
  const currentAmount = Math.round(Number(p.amount) || 0);
  const payAmount = Math.round(Number(amtNum) || 0);
  if (payAmount <= 0) { showToast('請填寫本次付款金額', 'error'); return { ok:false }; }
  if (payAmount > currentAmount) { showToast('本次付款金額不可大於待付款餘額', 'error'); return { ok:false }; }
  const payDate = info.doneDate || info.transferDate || info.date || new Date().toISOString().slice(0,10);
  // 這筆結算款可能分好幾次付／折抵；使用者填的摘要與備註只用來標記「這一段」的說明，
  // 不覆蓋剩餘未領款母單原本的摘要與備註（母單之後可能還要再拆、再標另一段的說明）。
  const appliedSummary = info.summary !== undefined && info.summary !== '' ? info.summary : p.summary;
  const appliedNote = info.note !== undefined ? info.note : p.note;
  if (payAmount < currentAmount) {
    const paidRow = {
      ...p,
      id: pyNextId++,
      sourceKey: `${p.sourceKey || `profit-settlement-${p.settlementId || 'manual'}-${p.profitPerson || p.vendor}`}-pay-${Date.now()}`,
      parentPayableId: p.id,
      amount: payAmount,
      summary: appliedSummary,
      wantDate: info.date || p.wantDate || '',
      bank: info.bank,
      transferDate: info.transferDate || payDate,
      doneDate: payDate,
      ticket: info.ticket,
      status:'paid',
      psSettled:true,
      note: `${appliedNote || ''}${appliedNote ? '；' : ''}分段付款 ${payDate} ${payAmount.toLocaleString('zh-TW')}`
    };
    touchRowMeta(paidRow, true);
    PAYABLES.push(paidRow);
    p.amount = currentAmount - payAmount;
    p.wantDate = info.date || p.wantDate || '';
    p.bank = info.bank;
    p.transferDate = '';
    p.doneDate = '';
    p.ticket = '';
    p.status = 'approved';
    p.psSettled = true;
    const settlement = PROFIT_SETTLEMENTS.find(s => s.id === p.settlementId);
    if (settlement) {
      settlement.generatedPayableIds = settlement.generatedPayableIds || [];
      if (!settlement.generatedPayableIds.includes(paidRow.id)) settlement.generatedPayableIds.push(paidRow.id);
    }
    return { ok:true, partial:true, remaining:p.amount };
  }
  Object.assign(p, {
    amount: currentAmount,
    summary: appliedSummary,
    note: appliedNote,
    wantDate: info.date || p.wantDate || '',
    bank: info.bank,
    status:'paid',
    transferDate: info.transferDate || payDate,
    doneDate: payDate,
    ticket: info.ticket,
    psSettled:true
  });
  return { ok:true, partial:false, remaining:0 };
}

function submitAddPayable() {
  if (!requireManage('payable', '您沒有修改應付帳款的權限')) return;
  const editId  = document.getElementById('ap-edit-id').value;
  const caseEl  = document.getElementById('ap-add-case');
  const caseVal = caseEl.value;
  const vendorRaw = document.getElementById('ap-add-vendor').value.trim();
  // datalist 格式是 "CODE - 廠商名稱"，取後面的名稱；若直接打名字也直接用
  let vendor    = vendorRaw.includes(' - ') ? vendorRaw.split(' - ').slice(1).join(' - ') : vendorRaw;
  const amount  = document.getElementById('ap-add-amount').value.trim();
  const summary = document.getElementById('ap-add-summary').value.trim();
  const note    = document.getElementById('ap-add-note').value.trim();
  const date    = document.getElementById('ap-add-date').value;
  const transferDate = document.getElementById('ap-add-transfer-date').value;
  const doneDate     = document.getElementById('ap-add-done-date').value;
  const ticket       = document.getElementById('ap-add-ticket').value;
  const bank    = document.getElementById('ap-add-bank').value;
  const selectedStatus = document.getElementById('ap-add-status').value;
  // 「完成匯款日」代表付款已完成；即使使用者忘記切換狀態，也不得留下日期與狀態矛盾。
  const status  = doneDate ? 'paid' : selectedStatus;
  // 「公司不固定支出連結」存成 overhead_link + overheadTreatment 'variable'（公司開銷不固定支出由 pyRebuildAdditionalPayableOverhead 彙總）。
  const selectedPaymentType = document.getElementById('ap-add-payment-type')?.value || 'vendor';
  const isOverheadVariable = selectedPaymentType === 'overhead_variable';
  const paymentType = isOverheadVariable ? 'overhead_link' : selectedPaymentType;
  const editRow = editId ? PAYABLES.find(x => x.id === parseInt(editId)) : null;
  // 固定開銷付款連結（房租、會計師記帳費等）的開銷項目沒有在視窗裡顯示，編輯時沿用原值，避免存檔後和公司開銷斷開。
  const keepFixedOverhead = paymentType === 'overhead_link' && !isOverheadVariable && editRow?.paymentType === 'overhead_link' && editRow.overheadTreatment !== 'variable';
  const overheadItem = paymentType === 'prepaid_expense' ? (document.getElementById('ap-add-overhead-item')?.value || '').trim()
    : isOverheadVariable ? ((document.getElementById('ap-add-overhead-var-item')?.value || '').trim() || summary)
    : keepFixedOverhead ? (editRow.overheadItem || '') : '';
  const amortizationStartMonth = paymentType === 'prepaid_expense' ? (document.getElementById('ap-add-amortization-start')?.value || '') : '';
  const amortizationMonths = paymentType === 'prepaid_expense' ? parseInt(document.getElementById('ap-add-amortization-months')?.value || '') : 0;
  const isProfitType = isProfitPaymentType(paymentType);
  const payableCaseTypes = ['vendor','family_pass_through','private_loan'];
  const shouldKeepCase = payableCaseTypes.includes(paymentType);
  const profitPerson = isProfitType ? (document.getElementById('ap-add-profit-person')?.value || '') : '';
  const profitCaseCodes = isProfitType ? [...document.querySelectorAll('#ap-profit-case-list input:checked')].map(x => x.value) : [];
  // 分潤款的受款人就是分潤領款人，不使用廠商主檔。
  if (isProfitType && profitPerson) vendor = psPersonName(profitPerson);
  const invoice = document.querySelector('#rg-ap-inv .radio-opt.selected')?.textContent.trim() || '有';
  const receipt = document.querySelector('#rg-ap-rec .radio-opt.selected')?.textContent.trim() || '有';
  const person  = document.getElementById('ap-add-person').value;
  if (!vendor)  { showToast('請填寫受款廠商', 'error'); return; }
  if (!amount)  { showToast('請填寫金額', 'error'); return; }
  if (!summary) { showToast('請填寫摘要', 'error'); return; }
  if (!status)  { showToast('請選擇狀態', 'error'); return; }
  if (paymentType === 'prepaid_expense' && !overheadItem) { showToast('請填寫攤提項目名稱', 'error'); return; }
  if (paymentType === 'prepaid_expense' && !/^\d{4}-\d{2}$/.test(amortizationStartMonth)) { showToast('請選擇攤提開始月份', 'error'); return; }
  if (paymentType === 'prepaid_expense' && (!Number.isInteger(amortizationMonths) || amortizationMonths < 1 || amortizationMonths > 120)) { showToast('攤提期數請填 1～120 個月', 'error'); return; }
  const editPayable = editId ? PAYABLES.find(x => x.id === parseInt(editId)) : null;
  if (!apConfirmSettledOnlyProfitCases(paymentType, profitCaseCodes, editPayable)) return;
  if (isOverheadVariable && `${vendor} ${summary} ${note}`.includes('房租')) {
    showToast('公司房租請用「固定開銷付款連結」，不要列入不固定支出', 'error'); return;
  }
  if (isOverheadVariable && status === 'paid' && !doneDate) {
    showToast('已付款時必須填寫完成匯款日，列入公司開銷不固定支出的月份以此日期為準', 'error'); return;
  }
  if (!isOverheadVariable && paymentType === 'overhead_link' && !`${vendor} ${summary}`.includes('房租') && !editPayable?.overheadItem) {
    showToast('「固定開銷付款連結」目前僅限公司房租，摘要請明確填寫房租', 'error'); return;
  }
  if (!isOverheadVariable && paymentType === 'overhead_link' && status === 'paid' && !doneDate) {
    showToast('公司房租已付款時必須填寫實際完成付款日，公司開銷月份以此日期為準', 'error'); return;
  }
  const amtNum   = opsMoneyInput(amount, editId ? PAYABLES.find(x => x.id === parseInt(editId))?.amount : null);
  const caseName = caseVal ? (caseEl.selectedOptions[0].text.split(' ').slice(1).join(' ')) : '';
  let affectedCase = shouldKeepCase ? caseVal : '';

  if (editId) {
    // 編輯模式：更新現有記錄
    const p = PAYABLES.find(x => x.id === parseInt(editId));
    if (p) {
      affectedCase = shouldKeepCase ? caseVal : p.case || '';
      if (p.systemLocked) {
        if (isNaN(amtNum)) { showToast('金額格式不正確', 'error'); return; }
        let payResult = { ok:true };
        if (status === 'paid') {
          payResult = payPartialSystemLockedPayable(p, amtNum, { date, transferDate, doneDate, ticket, bank, summary, note });
          if (!payResult.ok) return;
        } else {
          Object.assign(p, { wantDate:date, bank, status, transferDate, doneDate, ticket, psSettled:true, summary, note });
          p.doneDate = '';
        }
        touchRowMeta(p);
        closeModal('modal-add-payable');
        refreshAccountingLinkedViews(affectedCase);
        saveData();
        showToast(payResult.partial ? `已記錄分段付款，待付餘額 $${Math.round(payResult.remaining).toLocaleString('zh-TW')}` : '已更新結算款付款資訊 ✓', 'success');
        return;
      } else {
        const dupChanged = (p.case || '') !== caseVal || dupPartyName(p.vendor) !== dupPartyName(vendor) || Math.round(Number(p.amount) || 0) !== Math.round(amtNum);
        if (shouldKeepCase && caseVal && !isNaN(amtNum) && dupChanged && !confirmDuplicatePayableEntry({ case:caseVal, vendor, amount:amtNum }, p.id)) return;
        Object.assign(p, { case:shouldKeepCase?caseVal:'', caseName:shouldKeepCase?caseName:'', vendor, summary, note, paymentType, profitPerson, profitCaseCodes,
          overheadItem, amortizationStartMonth, amortizationMonths,
          amount:isNaN(amtNum)?p.amount:amtNum, wantDate:date, bank, transferDate, doneDate, ticket,
          invoice, receipt, person, status });
        // 只處理不固定支出連結；固定開銷（房租等）的 overheadTreatment 維持原樣。
        if (isOverheadVariable) p.overheadTreatment = 'variable';
        else if (p.overheadTreatment === 'variable') p.overheadTreatment = '';
        syncDerivedReceivableForPayable(p);
        syncTaxLiabilityForPayable(p);
      }
      touchRowMeta(p);
      pyRebuildRentOverhead();
    }
    closeModal('modal-add-payable');
    refreshAccountingLinkedViews(affectedCase);
    saveData();
    showToast('已更新應付帳款 ✓', 'success');
  } else {
    // 新增模式
    if (paymentType === 'vendor' && !caseVal) { showToast('一般廠商款請選擇個案名稱', 'error'); return; }
    if (paymentType === 'family_pass_through' && !caseVal) { showToast('親友成本轉付請選擇親友個案', 'error'); return; }
    if (paymentType === 'private_loan' && !caseVal) { showToast('私人借支請選擇「私人借支」個案', 'error'); return; }
    if (paymentType === 'vendor' && isClosedCase(caseVal)) { showToast('已結案個案不可新增應付帳款', 'error'); return; }
    if (shouldKeepCase && caseVal && !isNaN(amtNum) && !confirmDuplicatePayableEntry({ case:caseVal, vendor, amount:amtNum })) return;
    const row = { id:pyNextId++, case:shouldKeepCase?caseVal:'', caseName:shouldKeepCase?caseName:'', vendor, summary,
      amount:isNaN(amtNum)?0:amtNum, wantDate:date, bank,
      transferDate:transferDate || (status==='paid'?date:''), doneDate:doneDate || (status==='paid'?date:''), ticket, invoice, receipt, person,
      paymentType, profitPerson, profitCaseCodes, overheadItem, amortizationStartMonth, amortizationMonths, status, note };
    if (isOverheadVariable) row.overheadTreatment = 'variable';
    touchRowMeta(row, true);
    PAYABLES.push(row);
    syncDerivedReceivableForPayable(row);
    syncTaxLiabilityForPayable(row);
    pyRebuildRentOverhead();
    closeModal('modal-add-payable');
    refreshAccountingLinkedViews(shouldKeepCase ? caseVal : '');
    saveData();
    showToast('已新增應付帳款 ✓', 'success');
  }
}

// ── Post-split additions (not part of the verbatim move) ──
// 已付款但完成匯款日還沒到＝已跟銀行預約、錢還在帳上。
function pyIsReserved(p, today = localDateKey()) {
  return !!p && p.status === 'paid' && !!p.doneDate && String(p.doneDate) > today;
}

// 同一組期票（不含自己，依票期排序）。有批次編號（installmentGroup）的只看同一批。
// 舊資料沒有批次編號：同個案、同受款人、同付款類型、摘要去掉「（期票 n/m）」後相同、張數 m 也相同，
// 再從這張往後找 n+1、n+2…（票期要越來越晚、取最近的一張），往前找 n−1…1，串成一批；
// 同名的另一批（例如兩批都叫「月租」、各 2 張）不會被串進來。
const PY_TICKET_TAG = /（期票 (\d+)\/(\d+)）$/;
function pyTicketSeries(p) {
  const tagOf = x => String(x?.summary || '').match(PY_TICKET_TAG);
  const mine = tagOf(p);
  if (!p || !p.ticket || !mine) return [];
  const byTicket = (a, b) => String(a.ticket).localeCompare(String(b.ticket)) || (a.id - b.id);
  if (p.installmentGroup) return PAYABLES.filter(x => x !== p && x.installmentGroup === p.installmentGroup && x.ticket).sort(byTicket);
  const base = String(p.summary).replace(PY_TICKET_TAG, '');
  const count = Number(mine[2]);
  const pool = PAYABLES.filter(x => x !== p && !x.installmentGroup && x.ticket && String(x.case || '') === String(p.case || '') && x.vendor === p.vendor && x.paymentType === p.paymentType
    && tagOf(x) && Number(tagOf(x)[2]) === count && String(x.summary).replace(PY_TICKET_TAG, '') === base);
  const no = x => Number(tagOf(x)[1]);
  const picked = [];
  let cur = p;
  for (let k = Number(mine[1]) + 1; k <= count; k++) {
    const next = pool.filter(x => no(x) === k && String(x.ticket) > String(cur.ticket) && !picked.includes(x)).sort(byTicket)[0];
    if (!next) break;
    picked.push(next); cur = next;
  }
  cur = p;
  for (let k = Number(mine[1]) - 1; k >= 1; k--) {
    const prev = pool.filter(x => no(x) === k && String(x.ticket) < String(cur.ticket) && !picked.includes(x)).sort(byTicket).pop();
    if (!prev) break;
    picked.push(prev); cur = prev;
  }
  return picked.sort(byTicket);
}


// 分潤預領／工程獎金／分潤結清款：受款人一律等於「分潤領款人」，由系統帶入且不可手改。
// 廠商主檔裡的同名廠商（例如設計製圖）是另一種身分，不和分潤領款人連動。
function apSyncProfitVendor() {
  const vendorEl = document.getElementById('ap-add-vendor');
  if (!vendorEl) return;
  const type = document.getElementById('ap-add-payment-type')?.value || 'vendor';
  if (isProfitPaymentType(type)) {
    const person = document.getElementById('ap-add-profit-person')?.value || '';
    vendorEl.value = person ? psPersonName(person) : '';
    vendorEl.readOnly = true;
    vendorEl.dataset.profitAuto = '1';
    vendorEl.title = '分潤款的受款人由「分潤領款人」自動帶入';
  } else if (vendorEl.dataset.profitAuto) {
    delete vendorEl.dataset.profitAuto;
    vendorEl.readOnly = false;
    vendorEl.value = '';
    vendorEl.title = '再次點擊可清除並重新選擇';
  }
}

// 分潤預領／工程獎金只關聯到已結算個案時，淨利潤儀表不會把它從本次未結算分潤扣除，存檔前先提醒。
function apConfirmSettledOnlyProfitCases(paymentType, codes, editPayable) {
  if (paymentType !== 'profit_advance' && paymentType !== 'engineering_bonus') return true;
  if (!codes.length) return true;
  const key = list => (list || []).slice().sort().join('|');
  if (editPayable && key(editPayable.profitCaseCodes) === key(codes)) return true;
  if (!codes.every(code => CASES.find(c => c.code === code)?.psSettled)) return true;
  const names = codes.map(code => CASES.find(c => c.code === code)?.name || code).join('、');
  return confirm(`勾選的關聯個案都已完成分潤結算：${names}\n\n這筆款項不會從目前未結算的分潤中扣除。確定要這樣存檔嗎？`);
}

// ── 公司不固定支出連結與攤提明細 ──
// 不固定支出連結沿用既有資料欄位：paymentType 'overhead_link' + overheadTreatment 'variable' + overheadItem（開銷項目名稱）。
// 已付款後由 pyRebuildAdditionalPayableOverhead 依完成匯款日的月份寫入公司開銷不固定支出；這裡只負責畫面與查看。
function apIsOverheadVariablePayable(p) {
  return !!p && p.paymentType === 'overhead_link' && p.overheadTreatment === 'variable';
}

function apPaymentTypeDisplayLabel(p) {
  if (apIsOverheadVariablePayable(p)) return '公司不固定支出連結';
  return paymentTypeLabel(p?.paymentType);
}

function apOverheadEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}

function apFillOverheadVarItems() {
  const dl = document.getElementById('dl-ap-overhead-var-items');
  if (!dl) return;
  const names = new Set();
  Object.values(OVERHEAD || {}).forEach(data => (data?.variable || []).forEach(row => {
    if (row?.name && row.sourceType !== 'prepaid_amortization') names.add(String(row.name));
  }));
  dl.innerHTML = [...names].sort((a,b) => a.localeCompare(b, 'zh-TW')).map(name => `<option value="${apOverheadEsc(name)}">`).join('');
}

// 和 pyRebuildAdditionalPayableOverhead 的計算一致：每期四捨五入，最後一期補差額。
function apOverheadSchedule(p) {
  if (!p) return [];
  if (apIsOverheadVariablePayable(p)) {
    const month = String(p.doneDate || p.transferDate || p.wantDate || '').slice(0, 7);
    return [{ index:1, total:1, month: p.status === 'paid' && prIsValidMonth(month) ? month : '', amount:Number(p.amount) || 0 }];
  }
  if (p.paymentType === 'prepaid_expense' && p.amortizationStartMonth && Number(p.amortizationMonths) > 0) {
    const months = Math.max(1, Math.trunc(Number(p.amortizationMonths)));
    const total = Math.round(Number(p.amount) || 0);
    const monthly = Math.round(total / months);
    const rows = [];
    for (let i = 0; i < months; i += 1) {
      rows.push({ index:i + 1, total:months, month:pyMonthOffset(p.amortizationStartMonth, i), amount: i === months - 1 ? total - monthly * (months - 1) : monthly });
    }
    return rows;
  }
  return [];
}

function apOverheadLinkLine(p) {
  const fmt = n => '$' + Math.round(n).toLocaleString('zh-TW');
  const linkStyle = 'margin-top:3px;font-size:10px;line-height:1.4;color:var(--accent);cursor:pointer;text-decoration:underline;text-underline-offset:2px';
  const plainStyle = 'margin-top:3px;font-size:10px;line-height:1.4;color:var(--text3)';
  if (apIsOverheadVariablePayable(p)) {
    const row = apOverheadSchedule(p)[0];
    const item = p.overheadItem || p.summary || '公司不固定開銷';
    if (!row.month) return `<div style="${plainStyle}">付款後列入公司開銷不固定支出「${apOverheadEsc(item)}」</div>`;
    return `<div style="${linkStyle}" title="查看公司開銷連動" onclick="apOpenOverheadLinkModal(${p.id})">→ 公司開銷 ${row.month} 不固定支出「${apOverheadEsc(item)}」</div>`;
  }
  if (p.paymentType === 'prepaid_expense') {
    const rows = apOverheadSchedule(p);
    if (!rows.length) return `<div style="${plainStyle}">尚未設定攤提月份與期數</div>`;
    const range = `${rows[0].month}～${rows[rows.length - 1].month}`;
    if (p.status !== 'paid') return `<div style="${plainStyle}">付款後攤提 ${range}，共 ${rows.length} 期</div>`;
    const nowMonth = currentMonthKey();
    const done = rows.filter(r => r.month <= nowMonth);
    const doneAmount = done.reduce((s, r) => s + r.amount, 0);
    const totalAmount = rows.reduce((s, r) => s + r.amount, 0);
    return `<div style="${linkStyle}" title="查看每期攤提明細" onclick="apOpenOverheadLinkModal(${p.id})">→ 攤提 ${range}・已攤 ${done.length}/${rows.length} 期 ${fmt(doneAmount)}・未攤 ${fmt(totalAmount - doneAmount)}</div>`;
  }
  return '';
}

function apOpenOverheadLinkModal(id) {
  const p = PAYABLES.find(x => String(x.id) === String(id));
  if (!p) { showToast('找不到這筆應付帳款', 'error'); return; }
  const fmt = n => '$' + Math.round(n).toLocaleString('zh-TW');
  const isVariable = apIsOverheadVariablePayable(p);
  const rows = apOverheadSchedule(p);
  const nowMonth = currentMonthKey();
  const canSeeOverhead = canAccess('overhead');
  const statusLabel = { pending:'待審核', approved:'待付款', paid:'已付款', rejected:'已退回' }[p.status] || p.status || '';
  document.getElementById('ap-oh-link-title').textContent = isVariable ? '公司不固定支出連動' : '預付費用攤提明細';
  const info = `
    <div style="padding:10px 14px;background:var(--surface2);border-radius:8px;font-size:12px;line-height:1.8;margin-bottom:12px">
      <div><b>${apOverheadEsc(p.vendor || '受款人未填')}</b>／${apOverheadEsc(p.summary || '')}</div>
      <div>應付 #${p.id}・${fmt(Number(p.amount) || 0)}・${statusLabel}${p.doneDate ? '・完成匯款 ' + p.doneDate : ''}</div>
      <div>公司開銷項目：不固定支出「${apOverheadEsc(p.overheadItem || p.summary || '')}」</div>
      ${p.status === 'paid' ? '' : '<div style="color:var(--error)">尚未付款，付款完成後才會列入公司開銷。</div>'}
    </div>`;
  const table = rows.length ? `
    <div style="max-height:360px;overflow:auto;border:1px solid var(--border);border-radius:8px">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:var(--surface2);color:var(--text3)">
          <th style="padding:6px 10px;text-align:left">期數</th><th style="padding:6px 10px;text-align:left">公司開銷月份</th>
          <th style="padding:6px 10px;text-align:right">金額</th><th style="padding:6px 10px;text-align:center">狀態</th><th></th>
        </tr></thead>
        <tbody>${rows.map(r => `
          <tr style="border-top:1px solid var(--border)${r.month === nowMonth ? ';background:var(--surface2)' : ''}">
            <td style="padding:6px 10px">${r.index}/${r.total}</td>
            <td style="padding:6px 10px;font-family:'DM Mono',monospace">${r.month || '付款後決定'}</td>
            <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace">${fmt(r.amount)}</td>
            <td style="padding:6px 10px;text-align:center;color:var(--text3)">${p.status !== 'paid' || !r.month ? '未計入' : r.month === nowMonth ? '本月' : r.month < nowMonth ? '已計入' : '未來月份'}</td>
            <td style="padding:4px 8px;text-align:right">${canSeeOverhead && p.status === 'paid' && r.month ? `<button class="btn btn-ghost btn-sm" style="font-size:10px;padding:2px 8px" onclick="apGoOverheadMonth('${r.month}')">看公司開銷</button>` : ''}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>` : '<div style="font-size:12px;color:var(--text3)">尚未設定攤提月份與期數。</div>';
  document.getElementById('ap-oh-link-body').innerHTML = info + table;
  document.getElementById('ap-oh-link-footer').innerHTML = `
    <button class="btn btn-ghost" onclick="closeModal('modal-ap-overhead-link')">關閉</button>
    ${canManage('payable') ? `<button class="btn btn-primary" onclick="closeModal('modal-ap-overhead-link');openEditPayableModal(${p.id})">編輯這筆應付</button>` : ''}`;
  openModal('modal-ap-overhead-link');
}

function apGoOverheadMonth(month) {
  closeModal('modal-ap-overhead-link');
  if (!canAccess('overhead')) { showToast('您沒有公司開銷的權限', 'error'); return; }
  navTo('overhead', document.getElementById('nav-overhead'));
  ohRenderMonthOptions(month);
  renderOverhead();
}

// 期票分期：一筆總額拆成 N 張每月同一天到期的支票，每張各一筆應付，票期依序加一個月（遇到小月取月底）。
// 第一張走原本的存檔流程（新增或編輯都可以，檢查、重複提醒、連動都照舊），成功後再複製出其餘各張。
// 票期在今天（含）以前的標已付款、完成匯款日＝票期；之後的為待付款、預約匯款日＝票期。
// 資金試算把「有票期、待付款」的應付列成「已開支票未兌現」。
const AP_INSTALLMENT_TYPES = ['vendor', 'family_pass_through', 'private_loan', 'overhead_variable'];

function apInstallmentDate(firstDate, offset) {
  const m = String(firstDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const day = Number(m[3]);
  const base = new Date(Number(m[1]), Number(m[2]) - 1 + offset, 1);
  const lastDay = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  base.setDate(Math.min(day, lastDay));
  return localDateKey(base);
}

function apInstallmentPlan(total, count, firstDate) {
  const n = Number(count);
  if (!Number.isFinite(total) || total <= 0 || !Number.isInteger(n) || n < 2 || n > 60 || !apInstallmentDate(firstDate, 0)) return null;
  const each = Math.round(total / n);
  const today = localDateKey();
  return Array.from({ length: n }, (_, i) => {
    const ticket = apInstallmentDate(firstDate, i);
    return { no: i + 1, count: n, ticket, amount: i === n - 1 ? total - each * (n - 1) : each, paid: ticket <= today };
  });
}

function apInstallmentState() {
  const on = !!document.getElementById('ap-installment-on')?.checked;
  const total = opsMoneyInput(document.getElementById('ap-add-amount')?.value || '');
  const count = document.getElementById('ap-installment-count')?.value || '';
  const firstDate = document.getElementById('ap-add-ticket')?.value || '';
  const type = document.getElementById('ap-add-payment-type')?.value || 'vendor';
  const reserved = !!document.getElementById('ap-installment-reserved')?.checked;
  return { on, total, count, firstDate, type, reserved, plan: apInstallmentPlan(total, count, firstDate) };
}

function apUpdateInstallmentPreview() {
  const st = apInstallmentState();
  const body = document.getElementById('ap-installment-body');
  if (body) body.style.display = st.on ? '' : 'none';
  const el = document.getElementById('ap-installment-preview');
  if (!el || !st.on) return;
  if (!AP_INSTALLMENT_TYPES.includes(st.type)) { el.textContent = '這個付款類型不能拆期票（預付費用／分期攤提、分潤款、稅務、固定開銷請維持一筆）。'; return; }
  if (!st.plan) { el.textContent = '請填總額、第一張票期，張數 2～60。'; return; }
  const money = v => '$' + Math.round(v).toLocaleString('zh-TW');
  const p = st.plan;
  const paid = p.filter(x => x.paid).length;
  const sameAmount = p[0].amount === p[p.length - 1].amount;
  el.textContent = `${p.length} 張，每張 ${money(p[0].amount)}${sameAmount ? '' : `（最後一張 ${money(p[p.length - 1].amount)}）`}，票期 ${p[0].ticket} ～ ${p[p.length - 1].ticket}。`
    + (st.reserved ? `全部標「已預約」（已付款，完成匯款日＝票期）；票期還沒到的 ${p.length - paid} 張，資金試算照票期扣，到期不用再按已付款。`
      : paid ? `票期已到的前 ${paid} 張標已付款，其餘 ${p.length - paid} 張為待付款，列入資金試算。` : '全部為待付款，列入資金試算。');
}

function apResetInstallmentFields(editRow) {
  const field = document.getElementById('ap-installment-field');
  if (field) field.style.display = editRow?.systemLocked ? 'none' : '';
  const on = document.getElementById('ap-installment-on');
  if (on) on.checked = false;
  const count = document.getElementById('ap-installment-count');
  if (count) count.value = '12';
  const reserved = document.getElementById('ap-installment-reserved');
  if (reserved) reserved.checked = false;
  apUpdateInstallmentPreview();
}

function apSubmitInstallments(originalSubmit, st) {
  if (!requireManage('payable', '您沒有修改應付帳款的權限')) return;
  const editId = document.getElementById('ap-edit-id')?.value || '';
  const editRow = editId ? PAYABLES.find(x => x.id === parseInt(editId)) : null;
  if (editRow?.systemLocked) { showToast('系統結算款不能拆期票', 'error'); return; }
  if (!AP_INSTALLMENT_TYPES.includes(st.type)) { showToast('這個付款類型不能拆期票', 'error'); return; }
  if (!st.plan) { showToast('期票分期：請填總額、第一張票期，張數 2～60', 'error'); return; }
  const plan = st.plan;
  const summaryEl = document.getElementById('ap-add-summary');
  const baseSummary = String(summaryEl?.value || '').trim().replace(/（期票 \d+\/\d+）$/, '');
  const tag = x => `${baseSummary}（期票 ${x.no}/${x.count}）`;
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  const first = plan[0];
  setVal('ap-add-amount', String(first.amount));
  setVal('ap-add-ticket', first.ticket);
  setVal('ap-add-transfer-date', first.ticket);
  const isPaid = x => st.reserved || x.paid;
  setVal('ap-add-done-date', isPaid(first) ? first.ticket : '');
  setVal('ap-add-status', isPaid(first) ? 'paid' : 'approved');
  if (summaryEl) summaryEl.value = tag(first);
  const beforeIds = new Set(PAYABLES.map(r => r.id));
  // 第一張走原本流程，暫停它自己的存檔，等全部張數建好再一起存一次。
  const realSave = window.saveData;
  let saved = false;
  window.saveData = function () { saved = true; };
  try { originalSubmit(); } finally { window.saveData = realSave; }
  const firstRow = editRow && editRow.summary === tag(first) && editRow.ticket === first.ticket
    ? editRow
    : PAYABLES.find(r => !beforeIds.has(r.id) && r.summary === tag(first));
  if (!saved || !firstRow) {
    setVal('ap-add-amount', String(st.total));
    setVal('ap-add-ticket', st.firstDate);
    if (summaryEl) summaryEl.value = baseSummary;
    return;
  }
  // 同一批開的期票記同一個批次編號，按「標記已付款」整組預約時只抓這一批（同名、同廠商的另一批不會被一起標）。
  firstRow.installmentGroup = `ig-${firstRow.id}-${Date.now().toString(36)}`;
  const skip = new Set(['id', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'sourceKey', 'attachments', 'invoiceLink']);
  plan.slice(1).forEach(x => {
    const row = {};
    Object.keys(firstRow).forEach(k => { if (!skip.has(k)) row[k] = firstRow[k]; });
    Object.assign(row, { id: pyNextId++, amount: x.amount, summary: tag(x), ticket: x.ticket,
      transferDate: x.ticket, doneDate: isPaid(x) ? x.ticket : '', status: isPaid(x) ? 'paid' : 'approved' });
    touchRowMeta(row, true);
    PAYABLES.push(row);
    syncDerivedReceivableForPayable(row);
    syncTaxLiabilityForPayable(row);
  });
  pyRebuildRentOverhead();
  refreshAccountingLinkedViews(firstRow.case || '');
  saveData();
  showToast(`已建立 ${plan.length} 張期票，共 $${st.total.toLocaleString('zh-TW')}${st.reserved ? '，全部標已預約' : ''} ✓`, 'success');
}

(function apHookInstallments() {
  ['openAddPayableModal', 'openEditPayableModal'].forEach(name => {
    const original = window[name];
    if (typeof original !== 'function') return;
    window[name] = function (id) {
      const result = original.apply(this, arguments);
      apResetInstallmentFields(name === 'openEditPayableModal' ? PAYABLES.find(x => Number(x.id) === Number(id)) : null);
      return result;
    };
  });
  const originalSubmit = window.submitAddPayable;
  window.submitAddPayable = function () {
    const st = apInstallmentState();
    if (!st.on) return originalSubmit.apply(this, arguments);
    return apSubmitInstallments(() => originalSubmit.apply(this, arguments), st);
  };
})();

// 應付列表：下個月（含）以後的帳預設收折。
let pyFutureCollapsed = true;
function pyFutureStart(today = localDateKey()) {
  const [y, m] = today.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}
function pyToggleFuture() {
  pyFutureCollapsed = !pyFutureCollapsed;
  renderPayable();
}
function pyFutureFoldRow(futureRows, dateOf, futureFrom) {
  const dates = futureRows.map(dateOf).sort();
  const total = futureRows.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const amount = canSeeFinancialTotals() ? `，共 $${total.toLocaleString('zh-TW')}` : '';
  const range = dates[0] === dates[dates.length - 1] ? dates[0] : `${dates[0]} ～ ${dates[dates.length - 1]}`;
  const label = pyFutureCollapsed
    ? `▸ ${futureFrom.slice(0, 7)} 以後的帳 ${futureRows.length} 筆${amount}（${range}）已收折，點這裡展開`
    : `▾ ${futureFrom.slice(0, 7)} 以後的帳 ${futureRows.length} 筆${amount}（${range}），點這裡收折`;
  return `<tr id="py-future-fold" style="border-bottom:1px solid var(--border);background:var(--surface2);cursor:pointer" onclick="pyToggleFuture()">
        <td colspan="17" style="padding:10px 14px;font-size:12px;color:var(--accent);font-weight:500">${label}</td>
      </tr>`;
}
