// INVOICE REQUEST (開票申請). New feature, not extracted from the baseline.
// People who are out of the office (the owner, 彭俞豪, 連星羽) request an invoice here instead of typing the
// details into the Line group; the person who issues it (財務) copies the fields into ezPay on a computer and then
// records the invoice number, which also writes the invoice fields of a RECEIVABLES row (new or existing).
// Storage: a new collection INVOICE_REQUESTS (+ irNextId) added to the snapshot and to the cloud row merge by
// wrapping createDataSnapshot / applyDataSnapshot at load time, so data.js itself is unchanged.

let INVOICE_REQUESTS = [];
let irNextId = 1;

(function irHookSnapshot() {
  const originalCreate = window.createDataSnapshot;
  window.createDataSnapshot = function () {
    tagCompany(INVOICE_REQUESTS);
    const snapshot = originalCreate.apply(this, arguments);
    snapshot.INVOICE_REQUESTS = INVOICE_REQUESTS;
    snapshot.irNextId = irNextId;
    return snapshot;
  };
  const originalApply = window.applyDataSnapshot;
  window.applyDataSnapshot = function (d) {
    const result = originalApply.apply(this, arguments);
    if (d && typeof d === 'object') {
      INVOICE_REQUESTS.length = 0;
      if (Array.isArray(d.INVOICE_REQUESTS)) INVOICE_REQUESTS.push(...d.INVOICE_REQUESTS);
      irNextId = Math.max(Number(d.irNextId) || 1, ...INVOICE_REQUESTS.map(r => Number(r.id) || 0).map(n => n + 1), 1);
    }
    return result;
  };
  OPS_CLOUD_ROW_MERGE_CONFIGS.push({ collection: 'INVOICE_REQUESTS', nextIdField: 'irNextId', label: '開票申請', reassignIdOnNewCollision: true });
})();

const IR_FIELDS = [
  ['caseName', '個案'], ['clientName', '客戶'], ['buyerName', '抬頭'], ['taxId', '統編'],
  ['itemText', '品項'], ['amountText', '含稅金額'], ['wantDate', '希望開立日'], ['email', 'Email'], ['fileName', '發票檔名'], ['note', '備註'],
];

// 品項明細（2026-12-11）：照 ezPay 開立畫面，每列填品名、數量、單價，可勾「單價含稅」。
// 每列金額 = 數量 × 單價（四捨五入到元）。
// 含稅：各列加總就是總計，銷售額 = 總計 ÷ 1.05 四捨五入，稅額 = 總計 − 銷售額。
// 未稅：各列加總是銷售額，稅額 = 銷售額 × 5% 四捨五入，總計 = 銷售額 + 稅額。
// amount 仍然存含稅總計（應收、待開發票卡片照舊用它）；itemText 存各列品名，用「、」連起來。
const IR_TAX_RATE = 0.05;

function irNum(v) {
  const s = String(v ?? '').normalize('NFKC').replace(/[,\s$]/g, '');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function irCalc(items, taxIncluded) {
  const rows = (items || []).map(it => ({ ...it, amount: Math.round((Number(it.qty) || 0) * (Number(it.price) || 0)) }));
  const sum = rows.reduce((s, it) => s + it.amount, 0);
  if (taxIncluded) {
    const untaxed = Math.round(sum / (1 + IR_TAX_RATE));
    return { rows, untaxed, tax: sum - untaxed, total: sum };
  }
  const tax = Math.round(sum * IR_TAX_RATE);
  return { rows, untaxed: sum, tax, total: sum + tax };
}

function irNumText(n) {
  // 顯示用：加千分位、小數全部保留（複製鈕另外用 String() 給完整數字，貼到 ezPay 才不會差）。
  return (Number(n) || 0).toLocaleString('zh-TW', { maximumFractionDigits: 20 });
}

function irHasItems(r) {
  return Array.isArray(r && r.items) && r.items.length > 0;
}

// 卡片與複製文字共用：[標題, 顯示的值, 複製按鈕 [[按鈕字, 要複製的字], …]]
function irFieldList(r) {
  const out = [];
  const plain = (key, label) => { const v = irFieldValue(r, key); if (v) out.push([label, v, [['複製', key === 'amountText' ? String(Math.round(r.amount)) : v]]]); };
  ['caseName', 'clientName', 'buyerName', 'taxId'].forEach(key => plain(key, IR_FIELDS.find(f => f[0] === key)[1]));
  if (irHasItems(r)) {
    const tag = r.taxIncluded ? '含稅' : '未稅';
    r.items.forEach((it, i) => {
      const label = r.items.length > 1 ? '品項' + (i + 1) : '品項';
      out.push([label, `${it.name}（數量 ${irNumText(it.qty)}，單價 $${irNumText(it.price)} ${tag}，金額 ${irMoney(it.amount)}）`,
        [['品名', it.name], ['數量', String(Number(it.qty) || 0)], ['單價', String(Number(it.price) || 0)]]]);
    });
    out.push(['單價', r.taxIncluded ? '含稅（ezPay 要勾「含稅」）' : '未稅（ezPay 不勾「含稅」）', []]);
    out.push(['銷售額', irMoney(r.untaxedAmount) + '（未稅）', [['複製', String(Math.round(r.untaxedAmount || 0))]]]);
    out.push(['稅額', irMoney(r.taxAmount), [['複製', String(Math.round(r.taxAmount || 0))]]]);
    plain('amountText', '總計（含稅）');
  } else {
    plain('itemText', '品項');
    plain('amountText', '含稅金額');
  }
  [['wantDate', '希望開立日'], ['email', 'Email'], ['fileName', '發票檔名'], ['note', '備註']].forEach(([k, l]) => plain(k, l));
  return out;
}

function irCanApply() {
  return !!currentUser && (canCreateCase() || canApplySelf('payreq') || canManage('receivable'));
}

function irCanIssue() {
  return !!currentUser && canManage('receivable');
}

function irMoney(v) {
  return '$' + Math.round(Number(v) || 0).toLocaleString('zh-TW');
}

function irRows(status) {
  let rows = INVOICE_REQUESTS.filter(r => r.status === status);
  if (!irCanIssue()) rows = rows.filter(r => r.requestedBy === currentUser?.id);
  return rows.slice().sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
}

function irPendingCount() {
  return irCanIssue() ? INVOICE_REQUESTS.filter(r => r.status === 'requested').length : 0;
}

// 應收「待開發票」卡片也要算開票待辦裡還沒填發票號碼的申請（登錄號碼前，申請不會寫進應收列）。
// 只跟著「個案」篩選；同個案、同金額、已在應收列等開立的，當成同一張，只算一次。
function irOpenRequestsForStats(noInvRows, filterCase) {
  const unmatched = (noInvRows || []).slice();
  return INVOICE_REQUESTS.filter(r => {
    if (r.status !== 'requested') return false;
    if (filterCase && r.case !== filterCase) return false;
    if (!userCanViewCaseFinancials(r.case, 'receivable')) return false;
    const i = unmatched.findIndex(x => x.case === r.case && Number(x.invoiceAmt || 0) === Number(r.amount || 0));
    if (i >= 0) { unmatched.splice(i, 1); return false; }
    return true;
  });
}

function irFieldValue(r, key) {
  if (key === 'amountText') return irMoney(r.amount);
  return String(r[key] || '');
}

function irRequestText(r) {
  const lines = ['【開發票申請】'];
  irFieldList(r).forEach(([label, v]) => lines.push(label + '：' + v));
  lines.push('申請人：' + (r.requestedByName || ''));
  return lines.join('\n');
}

function irCopy(text) {
  const done = () => showToast('已複製', 'success');
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { showToast('無法複製，請手動選取', 'error'); }
    ta.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

// ── request modal ──
let irClientReturn = false;

function irOpenRequestModal() {
  if (!irCanApply()) { showToast('您沒有申請開發票的權限', 'error'); return; }
  const caseSel = document.getElementById('ir-case');
  const tmp = document.createElement('select');
  tmp.innerHTML = buildCaseOptions('── 選擇個案 ──', false, false, '', c => userCanViewCaseFinancials(c.code, 'receivable'));
  caseSel.textContent = '';
  [...tmp.options].forEach(o => caseSel.appendChild(o.cloneNode(true)));
  caseSel.value = '';
  irFillClientOptions('');
  ['ir-buyer', 'ir-taxid', 'ir-date', 'ir-email', 'ir-filename', 'ir-note'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('ir-taxinc').checked = true;
  document.getElementById('ir-items').textContent = '';
  irAddItemRow(false);
  openModal('modal-invoice-request');
}

// ── 品項列 ──
function irItemField(cls, placeholder, mode, label) {
  const input = document.createElement('input');
  input.className = 'form-input ' + cls;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  if (mode) input.inputMode = mode;
  input.addEventListener('input', irItemsChanged);
  return input;
}

function irAddItemRow(focus) {
  const box = document.getElementById('ir-items');
  if (!box) return;
  const row = irEl('div', 'ir-item-row');
  const name = irItemField('ir-it-name', '品名，例：工程款第二期', '', '品名');
  const qty = irItemField('ir-it-qty', '數量', 'decimal', '數量');
  qty.value = '1';
  const price = irItemField('ir-it-price', '單價', 'decimal', '單價');
  const amt = irEl('div', 'ir-it-amt', '$0');
  const del = irButton('✕', 'ir-it-del', () => { row.remove(); if (!box.children.length) irAddItemRow(false); irItemsChanged(); });
  del.title = '刪除這一列';
  del.setAttribute('aria-label', '刪除這一列');
  [name, qty, price, amt, del].forEach(el => row.appendChild(el));
  box.appendChild(row);
  irItemsChanged();
  if (focus) name.focus();
  return row;
}

// 讀畫面上的品項列：完全空白的列略過；有填東西的列帶 bad 標記給送出時檢查。
function irReadItems() {
  return [...document.querySelectorAll('#ir-items .ir-item-row')].map(row => {
    const raw = cls => row.querySelector(cls).value;
    const name = raw('.ir-it-name').trim();
    const qtyText = raw('.ir-it-qty').trim();
    const priceText = raw('.ir-it-price').trim();
    const qty = irNum(qtyText);
    const price = irNum(priceText);
    const blank = !name && !priceText && (!qtyText || qty === 1);
    const bad = !name ? 'name' : !(qty > 0) ? 'qty' : !(price > 0) ? 'price' : '';
    return { row, name, qty, price, blank, bad };
  });
}

function irItemsChanged() {
  const taxIncluded = !!document.getElementById('ir-taxinc')?.checked;
  const read = irReadItems();
  const calc = irCalc(read.map(it => ({ qty: Number.isFinite(it.qty) ? it.qty : 0, price: Number.isFinite(it.price) ? it.price : 0 })), taxIncluded);
  read.forEach((it, i) => { it.row.querySelector('.ir-it-amt').textContent = irMoney(calc.rows[i].amount); });
  const totals = document.getElementById('ir-totals');
  if (totals) {
    totals.textContent = '';
    [['銷售額（未稅）', calc.untaxed], ['稅額 5%', calc.tax], ['總計（含稅）', calc.total]].forEach(([label, v], i) => {
      const cell = irEl('div', 'ir-total' + (i === 2 ? ' grand' : ''));
      cell.appendChild(irEl('span', 'ir-total-label', label));
      cell.appendChild(irEl('span', 'ir-total-value', irMoney(v)));
      totals.appendChild(cell);
    });
  }
  return calc;
}

function irFillClientOptions(selected) {
  const sel = document.getElementById('ir-client');
  sel.textContent = '';
  const blank = document.createElement('option'); blank.value = ''; blank.textContent = '── 選擇客戶 ──'; sel.appendChild(blank);
  CLIENTS.slice().sort((a, b) => String(a.code || '').localeCompare(String(b.code || ''))).forEach(c => {
    const o = document.createElement('option'); o.value = c.code; o.textContent = c.code + ' ｜ ' + (c.shortName || ''); sel.appendChild(o);
  });
  sel.value = selected || '';
}

function irCaseChanged() {
  const code = document.getElementById('ir-case').value;
  const c = CASES.find(x => x.code === code);
  if (c && c.client) { irFillClientOptions(c.client); irClientChanged(); }
}

function irClientChanged() {
  const client = CLIENTS.find(c => c.code === document.getElementById('ir-client').value);
  if (!client) return;
  document.getElementById('ir-buyer').value = client.fullName || client.shortName || '';
  document.getElementById('ir-taxid').value = client.taxId || '';
  document.getElementById('ir-email').value = client.email || '';
}

function irNewClientFromForm() {
  if (!canApplySelf('clients')) { showToast('您沒有新增客戶的權限', 'error'); return; }
  irClientReturn = true;
  openClientModal();
}

function irReadForm() {
  const caseCode = document.getElementById('ir-case').value;
  const c = CASES.find(x => x.code === caseCode);
  const clientCode = document.getElementById('ir-client').value;
  const client = CLIENTS.find(x => x.code === clientCode);
  const taxIncluded = !!document.getElementById('ir-taxinc').checked;
  const read = irReadItems().filter(it => !it.blank);
  const calc = irCalc(read.map(it => ({ name: it.name, qty: it.qty, price: it.price })), taxIncluded);
  return {
    case: caseCode, caseName: c ? c.name : '',
    client: clientCode, clientName: client ? (client.shortName || '') : '',
    buyerName: document.getElementById('ir-buyer').value.trim(),
    taxId: document.getElementById('ir-taxid').value.trim(),
    items: calc.rows.map(it => ({ name: it.name, qty: Number.isFinite(it.qty) ? it.qty : 0, price: Number.isFinite(it.price) ? it.price : 0, amount: it.amount })),
    taxIncluded,
    itemText: read.map(it => it.name).filter(Boolean).join('、'),
    untaxedAmount: calc.untaxed,
    taxAmount: calc.tax,
    amount: calc.total,
    wantDate: document.getElementById('ir-date').value,
    email: document.getElementById('ir-email').value.trim(),
    fileName: document.getElementById('ir-filename').value.trim(),
    note: document.getElementById('ir-note').value.trim(),
    itemProblem: read.length ? (read.find(it => it.bad) || {}).bad || '' : 'empty',
  };
}

function irCopyForm() {
  const f = irReadForm();
  irCopy(irRequestText({ ...f, requestedByName: currentUser?.name || '' }));
}

function irSubmitRequest() {
  if (!irCanApply()) { showToast('您沒有申請開發票的權限', 'error'); return; }
  const { itemProblem, ...f } = irReadForm();
  if (!f.case) { showToast('請選擇個案', 'error'); return; }
  if (!f.buyerName) { showToast('請填寫發票抬頭', 'error'); return; }
  if (f.taxId && !/^\d{8}$/.test(f.taxId)) { showToast('統一編號必須是 8 碼數字（個人免開統編請留空）', 'error'); return; }
  if (itemProblem === 'empty' || itemProblem === 'name') { showToast('請填寫品項名稱（每一列都要有品名，用不到的列請按 ✕ 刪除）', 'error'); return; }
  if (itemProblem === 'qty') { showToast('數量要填大於 0 的數字', 'error'); return; }
  if (itemProblem === 'price') { showToast('單價要填大於 0 的數字', 'error'); return; }
  if (!(f.amount > 0)) { showToast('開立金額要大於 0', 'error'); return; }
  const dup = INVOICE_REQUESTS.find(r => r.status === 'requested' && r.case === f.case && r.buyerName === f.buyerName && r.itemText === f.itemText && Number(r.amount) === f.amount);
  if (dup) { showToast('已有一筆完全相同的待開立申請，本次未重複送出', 'error'); return; }
  const row = {
    id: irNextId++,
    ...f,
    status: 'requested',
    requestedBy: currentUser.id, requestedByName: currentUser.name, requestedAt: new Date().toISOString(),
  };
  touchRowMeta(row, true);
  INVOICE_REQUESTS.push(row);
  recordAuditLog('create', 'invoiceRequest', row.id, null, auditClone(row), { riskLevel: 'medium', targetLabel: `${row.buyerName}／${row.itemText}／${irMoney(row.amount)}` });
  closeModal('modal-invoice-request');
  saveData();
  irRenderAll();
  showToast('開票申請已送出 ✓', 'success');
}

function irCancelRequest(id) {
  const r = INVOICE_REQUESTS.find(x => x.id === id);
  if (!r || r.status !== 'requested') return;
  if (!(irCanIssue() || r.requestedBy === currentUser?.id)) { showToast('您沒有取消這筆申請的權限', 'error'); return; }
  if (!confirm(`確定取消「${r.buyerName}／${r.itemText}」${irMoney(r.amount)} 的開票申請？`)) return;
  const before = auditClone(r);
  r.status = 'cancelled';
  r.cancelledBy = currentUser.name;
  r.cancelledAt = new Date().toISOString();
  touchRowMeta(r);
  recordAuditLog('update', 'invoiceRequest', r.id, before, auditClone(r), { riskLevel: 'medium', targetLabel: `${r.buyerName}／${r.itemText}`, reason: '取消開票申請' });
  saveData();
  irRenderAll();
  showToast('已取消申請', 'warning');
}

// ── issue modal (財務 records the invoice number) ──
let irIssueId = null;

function irOpenIssueModal(id) {
  if (!requireManage('receivable', '您沒有登錄發票號碼的權限')) return;
  const r = INVOICE_REQUESTS.find(x => x.id === id && x.status === 'requested');
  if (!r) { showToast('找不到這筆待開立的申請', 'error'); return; }
  irIssueId = id;
  document.getElementById('ir-issue-summary').textContent = `${r.buyerName}｜${r.itemText}｜${irMoney(r.amount)}${r.fileName ? '｜檔名：' + r.fileName : ''}`;
  document.getElementById('ir-issue-no').value = '';
  document.getElementById('ir-issue-date').value = localDateKey();
  const sel = document.getElementById('ir-issue-target');
  sel.textContent = '';
  const fresh = document.createElement('option'); fresh.value = ''; fresh.textContent = `新增一筆應收紀錄（${irMoney(r.amount)}）`; sel.appendChild(fresh);
  RECEIVABLES.filter(x => x.case === r.case && !x.invoiceNo && !receivableIsCollected(x)).forEach(x => {
    const o = document.createElement('option'); o.value = String(x.id); o.textContent = `附加到既有：${x.item || '未填項目'}（${irMoney(x.receivableAmt || x.invoiceAmt || x.contractAmt)}）`; sel.appendChild(o);
  });
  sel.value = '';
  openModal('modal-invoice-issue');
}

function irSubmitIssue() {
  if (!requireManage('receivable', '您沒有登錄發票號碼的權限')) return;
  const r = INVOICE_REQUESTS.find(x => x.id === irIssueId && x.status === 'requested');
  if (!r) { showToast('找不到這筆待開立的申請', 'error'); return; }
  const no = document.getElementById('ir-issue-no').value.trim().toUpperCase();
  const date = document.getElementById('ir-issue-date').value;
  if (!no) { showToast('請填寫發票號碼', 'error'); return; }
  if (!date) { showToast('請選擇開立日期', 'error'); return; }
  if (RECEIVABLES.some(x => String(x.invoiceNo || '').toUpperCase() === no) && !confirm(`發票號碼 ${no} 已經登錄過，確定要再登錄一次嗎？`)) return;
  const targetId = document.getElementById('ir-issue-target').value;
  const beforeReq = auditClone(r);
  let recvRow;
  if (targetId) {
    recvRow = RECEIVABLES.find(x => String(x.id) === targetId);
    if (!recvRow) { showToast('找不到要附加的應收紀錄', 'error'); return; }
    const before = auditClone(recvRow);
    recvRow.invoiceNo = no; recvRow.invoiceDate = date; recvRow.invoiceAmt = r.amount;
    if (!recvRow.buyer) recvRow.buyer = r.buyerName;
    normalizeReceivableStatus(recvRow);
    touchRowMeta(recvRow);
    recordAuditLog('update', 'receivable', recvRow.id, before, auditClone(recvRow), { riskLevel: 'medium', targetLabel: `${recvRow.buyer || ''}／${recvRow.item || ''}`, fields: ['invoiceNo', 'invoiceDate', 'invoiceAmt', 'buyer'], reason: '開票申請登錄發票號碼' });
  } else {
    recvRow = {
      id: rvNextId++, case: r.case, caseName: r.caseName,
      client: r.client, clientName: r.clientName,
      collectDate: '', buyer: r.buyerName, item: r.itemText,
      receivableAmt: r.amount, collectAmt: 0, bank: '',
      invoiceAmt: r.amount, invoiceDate: date, invoiceNo: no,
      contractAmt: 0, progress: '', receivableType: 'normal', retentionDue: '',
      invoiceLink: '', status: 'pending', note: r.note || '',
    };
    normalizeReceivableStatus(recvRow);
    touchRowMeta(recvRow, true);
    RECEIVABLES.push(recvRow);
    recordAuditLog('create', 'receivable', recvRow.id, null, auditClone(recvRow), { riskLevel: 'medium', targetLabel: `${recvRow.buyer || ''}／${recvRow.item || ''}`, reason: '開票申請登錄發票號碼' });
  }
  r.status = 'issued';
  r.invoiceNo = no; r.invoiceDate = date; r.receivableId = recvRow.id;
  r.issuedBy = currentUser.name; r.issuedAt = new Date().toISOString();
  touchRowMeta(r);
  recordAuditLog('update', 'invoiceRequest', r.id, beforeReq, auditClone(r), { riskLevel: 'medium', targetLabel: `${r.buyerName}／${r.itemText}`, reason: '登錄發票號碼 ' + no });
  closeModal('modal-invoice-issue');
  irIssueId = null;
  refreshAccountingLinkedViews(r.case);
  saveData();
  irRenderAll();
  showToast('發票號碼已登錄 ✓', 'success');
}

// ── rendering (shared by the desktop 應收 panel and the phone pages) ──
function irEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function irButton(label, cls, onClick) {
  const b = irEl('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function irRequestCard(r, full) {
  const card = irEl('div', 'ir-card');
  const top = irEl('div', 'ir-top');
  const label = { requested: '待開立', issued: '已開立', cancelled: '已取消' }[r.status] || r.status;
  top.appendChild(irEl('span', 'ir-pill ' + r.status, label));
  const when = r.requestedAt ? new Date(r.requestedAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  top.appendChild(irEl('span', 'ir-meta', (r.requestedByName || '') + '・' + when));
  card.appendChild(top);
  if (full && r.status === 'requested' && irCanIssue()) {
    irFieldList(r).forEach(([labelText, v, copies]) => {
      const row = irEl('div', 'ir-row');
      row.appendChild(irEl('span', 'ir-label', labelText));
      row.appendChild(irEl('span', 'ir-value', v));
      if (copies.length) {
        const btns = irEl('span', 'ir-copies');
        copies.forEach(([btnLabel, text]) => btns.appendChild(irButton(btnLabel, 'ir-copy', () => irCopy(text))));
        row.appendChild(btns);
      }
      card.appendChild(row);
    });
  } else {
    card.appendChild(irEl('div', 'ir-title', (r.buyerName || '') + '・' + (r.itemText || '')));
    card.appendChild(irEl('div', 'ir-amount', irMoney(r.amount)));
    if (r.status === 'issued') card.appendChild(irEl('div', 'ir-meta', '發票 ' + (r.invoiceNo || '') + (r.invoiceDate ? '・' + r.invoiceDate : '')));
  }
  const actions = irEl('div', 'ir-actions');
  if (r.status === 'requested') {
    if (full && irCanIssue()) actions.appendChild(irButton('全部複製', 'ir-btn', () => irCopy(irRequestText(r))));
    if (full && irCanIssue()) actions.appendChild(irButton('填入發票號碼', 'ir-btn primary', () => irOpenIssueModal(r.id)));
    if (irCanIssue() || r.requestedBy === currentUser?.id) actions.appendChild(irButton('取消申請', 'ir-btn', () => irCancelRequest(r.id)));
  }
  if (actions.children.length) card.appendChild(actions);
  return card;
}

function irRenderQueue(container, options = {}) {
  if (!container) return;
  container.textContent = '';
  const pending = irRows('requested');
  const issued = irRows('issued').slice(0, options.issuedLimit ?? 5);
  if (!pending.length && !options.showEmpty) { /* nothing */ }
  if (!pending.length) container.appendChild(irEl('div', 'ir-empty', irCanIssue() ? '目前沒有待開立的申請' : '您沒有待開立的申請'));
  if (pending.length && options.compactIssued) {
    // 電腦版：待開立的卡片並排，不再一張佔滿整列。
    const grid = irEl('div', 'ir-card-grid');
    pending.forEach(r => grid.appendChild(irRequestCard(r, options.full !== false)));
    container.appendChild(grid);
  } else {
    pending.forEach(r => container.appendChild(irRequestCard(r, options.full !== false)));
  }
  if (issued.length) {
    container.appendChild(irEl('div', 'ir-sub', '最近已開立'));
    issued.forEach(r => container.appendChild(options.compactIssued ? irIssuedLine(r) : irRequestCard(r, false)));
  }
}

// 電腦版「最近已開立」一筆一行：已開立・買受人・項目・金額・發票號碼・日期・申請人。
function irIssuedLine(r) {
  const line = irEl('div', 'ir-line');
  line.appendChild(irEl('span', 'ir-pill issued', '已開立'));
  line.appendChild(irEl('span', 'ir-line-title', (r.buyerName || '') + '・' + (r.itemText || '')));
  line.appendChild(irEl('span', 'ir-line-amount', irMoney(r.amount)));
  line.appendChild(irEl('span', 'ir-meta', '發票 ' + (r.invoiceNo || '') + (r.invoiceDate ? '・' + r.invoiceDate : '')));
  line.appendChild(irEl('span', 'ir-meta ir-line-who', r.requestedByName || ''));
  return line;
}

// 電腦版面板收合：沒有待開立時預設收成一行；有待開立時預設展開；
// 使用者手動收合會記住，但之後有新的申請進來（待開立筆數變多）就自動展開。
const IR_PANEL_PREF_KEY = 'yutesign_ops_ir_panel';
function irPanelPref() {
  try { return JSON.parse(localStorage.getItem(IR_PANEL_PREF_KEY) || 'null'); } catch (e) { return null; }
}
function irDesktopPanelExpanded(pendingCount) {
  const pref = irPanelPref();
  if (!pref) return pendingCount > 0;
  if (pendingCount > (Number(pref.pendingSeen) || 0)) return true;
  return !pref.collapsed;
}
function irToggleDesktopPanel() {
  const pending = irRows('requested').length;
  const expanded = irDesktopPanelExpanded(pending);
  try { localStorage.setItem(IR_PANEL_PREF_KEY, JSON.stringify({ collapsed: expanded, pendingSeen: pending })); } catch (e) {}
  irRenderDesktopPanel();
}
function irDesktopSummary(pending, issued) {
  if (pending.length) {
    const first = pending.slice(0, 2).map(r => `${r.buyerName || ''}・${r.itemText || ''} ${irMoney(r.amount)}`).join('；');
    return `${pending.length} 筆待開立：${first}${pending.length > 2 ? '…' : ''}`;
  }
  const last = issued[0];
  const none = irCanIssue() ? '目前沒有待開立' : '目前沒有待開立的申請';
  if (!last) return none;
  return `${none}・最近已開立：${last.buyerName || ''}・${last.itemText || ''} ${irMoney(last.amount)}（發票 ${last.invoiceNo || ''}${last.invoiceDate ? '，' + last.invoiceDate : ''}）`;
}

function irRenderDesktopPanel() {
  const panel = document.getElementById('rv-invoice-queue');
  if (!panel) return;
  const show = irCanApply() || irCanIssue();
  panel.hidden = !show;
  const applyBtn = document.getElementById('rv-btn-invoice-request');
  if (applyBtn) applyBtn.hidden = !irCanApply();
  if (!show) return;
  const head = document.getElementById('rv-invoice-queue-head');
  if (head) head.textContent = irCanIssue() ? `開票待辦（${irPendingCount()}）` : `我的開票申請（${irRows('requested').length}）`;
  const pending = irRows('requested');
  const issued = irRows('issued');
  const hasAny = pending.length || issued.length;
  const expanded = !!hasAny && irDesktopPanelExpanded(pending.length);
  panel.classList.toggle('collapsed', !expanded);
  const summary = document.getElementById('rv-invoice-queue-summary');
  if (summary) { summary.textContent = expanded ? '' : irDesktopSummary(pending, issued); summary.title = summary.textContent; }
  const toggle = document.getElementById('rv-invoice-queue-toggle');
  if (toggle) { toggle.hidden = !hasAny; toggle.textContent = expanded ? '收合 ▴' : '展開 ▾'; toggle.setAttribute('aria-expanded', String(expanded)); }
  document.getElementById('rv-invoice-queue-body').hidden = !expanded;
  irRenderQueue(document.getElementById('rv-invoice-queue-list'), { compactIssued: true, issuedLimit: 3 });
}

function irRenderAll() {
  // renderReceivable 會一起重畫開票待辦面板，也會更新「待開發票」卡片的筆數。
  renderReceivable();
  if (typeof mobileRenderOwnPage === 'function' && typeof MOBILE_OWN_PAGES !== 'undefined' && MOBILE_OWN_PAGES.includes(currentPage)) mobileRenderOwnPage(currentPage);
}

(function irHookViews() {
  const originalRenderReceivable = window.renderReceivable;
  window.renderReceivable = function () {
    const result = originalRenderReceivable.apply(this, arguments);
    irRenderDesktopPanel();
    return result;
  };
  const originalSubmitClient = window.submitClient;
  window.submitClient = function () {
    const before = CLIENTS.length;
    const wasEdit = !!clEditCode;
    const result = originalSubmitClient.apply(this, arguments);
    if (!wasEdit && CLIENTS.length > before && irClientReturn) {
      irClientReturn = false;
      const c = CLIENTS[CLIENTS.length - 1];
      irFillClientOptions(c.code);
      irClientChanged();
    }
    return result;
  };
})();
