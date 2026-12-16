// ══════════════════════════════════
// 應收「查帳提醒」、應付「追蹤待補發票」（使用者 2026-12-16 定的規則）
// ══════════════════════════════════
// 應收：發票開立滿一個月還沒填入帳日期 → 狀態欄紅字「查帳提醒」。查帳後錢還沒進來，可設下次提醒日期
//   （預設一週後，可自己改），這段期間維持「待入帳」並註明再提醒的日期，到那天再變紅字。
// 應付：發票「待補」滿一個月還沒補上 → 狀態欄紅字「追蹤待補發票」，一樣可設下次提醒日期。
//   注意：應付的 `invoice` 欄是「有無請款單」，`receipt` 欄才是「有無發票」，這裡只看 `receipt`。
//   只追蹤 2026-12 起才標待補的（使用者：「從這個月開始不追溯前面的」）。起算日：存請款／編輯應付時
//   發票改成「待補」的那天（receiptPendingSince）；沒記到的（舊資料）用請款建立日，再沒有就用付款日／
//   希望付款日，12 月以前的自然不追蹤。
// 選單「應收帳款」的數字＝查帳提醒筆數＋申請開發票還沒開的筆數；「應付帳款」的數字＝追蹤待補發票筆數。
const REMIND_AP_INVOICE_START = '2026-12-01';
const REMIND_SNOOZE_DAYS = 7;

function remindToday() {
  return localDateKey(new Date());
}

// 同一天的下個月（1/31 → 2/28）。
function remindAddMonth(dateKey) {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  let y = Number(m[1]), mo = Number(m[2]) + 1;
  if (mo > 12) { y += 1; mo = 1; }
  const last = new Date(y, mo, 0).getDate();
  return `${y}-${String(mo).padStart(2, '0')}-${String(Math.min(Number(m[3]), last)).padStart(2, '0')}`;
}

function remindAddDays(dateKey, days) {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return localDateKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
}

function remindDaysBetween(from, to) {
  const a = new Date(`${from}T00:00:00`), b = new Date(`${to}T00:00:00`);
  return Math.round((b - a) / 86400000);
}

function remindShort(dateKey) {
  const m = String(dateKey || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
}

function remindEsc(text) {
  return String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// ── 應收 ──
// null＝不用提醒；{ state:'due', days } 紅字；{ state:'snoozed', next } 已查帳、到 next 再提醒。
function rvAuditState(r, today = remindToday()) {
  if (!r || receivableIsCollected(r) || !r.invoiceDate) return null;
  const due = remindAddMonth(r.invoiceDate);
  if (!due || today < due) return null;
  if (r.auditRemindAt && today < r.auditRemindAt) return { state: 'snoozed', next: r.auditRemindAt };
  return { state: 'due', days: remindDaysBetween(r.invoiceDate, today) };
}

function rvAuditDueRows() {
  return RECEIVABLES.filter(r => userCanViewCaseFinancials(r.case, 'receivable') && rvAuditState(r)?.state === 'due');
}

function rvStatusCellHtml(r, manage) {
  const st = rvAuditState(r);
  if (st?.state === 'due') {
    const tag = `<span class="tag remind-tag">查帳提醒</span>`;
    return (manage ? `<button type="button" class="remind-btn" onclick="event.stopPropagation();rvAuditOpen(${r.id})" title="開票已超過一個月還沒入帳，按這裡查帳">${tag}</button>` : tag)
      + `<div class="remind-sub">開票已 ${st.days} 天</div>`;
  }
  const base = `<span class="tag ${receivableIsCollected(r) ? 'tag-done' : 'tag-pending'}">${receivableIsCollected(r) ? '已入帳' : '待入帳'}</span>`;
  if (st?.state === 'snoozed') return base + `<div class="remind-sub">已查帳・${remindShort(st.next)} 再提醒</div>`;
  return base;
}

// ── 應付 ──
function pyInvoiceTrackBase(p) {
  if (p.receiptPendingSince) return String(p.receiptPendingSince).slice(0, 10);
  if (p.createdAt) return localDateKey(new Date(p.createdAt));
  return p.doneDate || p.transferDate || p.wantDate || '';
}

function pyInvoiceTrackState(p, today = remindToday()) {
  if (!p || p.receipt !== '待補' || p.status === 'rejected') return null;
  const base = pyInvoiceTrackBase(p);
  if (!base || base < REMIND_AP_INVOICE_START) return null;
  const due = remindAddMonth(base);
  if (!due || today < due) return null;
  if (p.receiptRemindAt && today < p.receiptRemindAt) return { state: 'snoozed', next: p.receiptRemindAt, base };
  return { state: 'due', base, days: remindDaysBetween(base, today) };
}

function pyInvoiceTrackDueRows() {
  return PAYABLES.filter(p => canViewPayableRow(p) && pyInvoiceTrackState(p)?.state === 'due');
}

function pyStatusCellHtml(p, baseHtml, manage) {
  const st = pyInvoiceTrackState(p);
  if (st?.state === 'due') {
    const tag = `<span class="tag remind-tag">追蹤待補發票</span>`;
    // 已預約、還沒真正扣款的要照實寫「已預約 MM-DD」，不能寫成已付款。
    const statusText = (typeof pyIsReserved === 'function' && pyIsReserved(p)) ? `已預約 ${String(p.doneDate).slice(5)}` : ({ pending: '待審核', approved: '待付款', paid: '已付款' }[p.status] || '');
    return (manage ? `<button type="button" class="remind-btn" onclick="event.stopPropagation();pyInvoiceTrackOpen(${p.id})" title="發票待補已超過一個月，按這裡處理">${tag}</button>` : tag)
      + `<div class="remind-sub">${statusText ? statusText + '・' : ''}待補 ${st.days} 天</div>`;
  }
  if (st?.state === 'snoozed') return baseHtml + `<div class="remind-sub">待補發票・${remindShort(st.next)} 再提醒</div>`;
  return baseHtml;
}

// ── 選單數字 ──
function updateRemindNavBadges() {
  const set = (id, n, title) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = n > 0 ? String(n) : '';
    el.style.display = n > 0 ? '' : 'none';
    el.title = title;
  };
  const audit = canManage('receivable') ? rvAuditDueRows().length : 0;
  const requests = typeof irPendingCount === 'function' ? irPendingCount() : 0;
  set('badge-receivable', canAccess('receivable') ? audit + requests : 0, `查帳提醒 ${audit} 筆・申請開發票待開 ${requests} 筆`);
  const track = canManage('payable') ? pyInvoiceTrackDueRows().length : 0;
  set('badge-payable', canAccess('payable') ? track : 0, `追蹤待補發票 ${track} 筆`);
  const rvTabCount = document.getElementById('rv-tab-audit-count');
  if (rvTabCount) rvTabCount.textContent = audit;
  const pyTabCount = document.getElementById('py-tab-invtrack-count');
  if (pyTabCount) pyTabCount.textContent = track;
  const rvTabBtn = document.querySelector('.rv-tab[data-tab="audit"]');
  if (rvTabBtn) rvTabBtn.style.display = canManage('receivable') ? '' : 'none';
  const pyTabBtn = document.querySelector('.py-tab[data-tab="invtrack"]');
  if (pyTabBtn) pyTabBtn.style.display = canManage('payable') ? '' : 'none';
}

// ── 提醒視窗 ──
let remindTarget = null;

function remindOpenModal(kind, row) {
  remindTarget = { kind, id: row.id };
  const today = remindToday();
  const rv = kind === 'receivable';
  document.getElementById('remind-title').textContent = rv ? '查帳提醒' : '追蹤待補發票';
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('zh-TW');
  document.getElementById('remind-body').innerHTML = rv
    ? `<b style="color:var(--text)">${remindEsc(row.caseName)}・${remindEsc(row.item || '')}　${money(receivableExpectedAmount(row) || row.invoiceAmt)}</b><br>`
      + `發票${row.invoiceNo ? ' ' + remindEsc(row.invoiceNo) : ''} 於 ${remindEsc(row.invoiceDate)} 開立，已超過一個月還沒填入帳日期。<br>請到銀行查帳：<br>`
      + `・<b>錢已經進來</b> → 按「已入帳…」填入帳日期，提醒消失。<br>・<b>還沒進來</b> → 選下次提醒日期（預設一週後），到那天再跳出來。`
      + (row.auditCheckedAt ? `<div style="margin-top:6px;font-size:11px;color:var(--text3)">上次查帳：${remindEsc(row.auditCheckedAt)}${row.auditCheckedByName ? '（' + remindEsc(row.auditCheckedByName) + '）' : ''}</div>` : '')
    : `<b style="color:var(--text)">${remindEsc(row.vendor)}・${remindEsc(row.caseName || '')}・${remindEsc(row.summary || '')}　${money(row.amount)}</b><br>`
      + `${remindEsc(pyInvoiceTrackBase(row))} 標記「發票待補」，已超過一個月還沒補上。<br>`
      + `・<b>發票拿到了</b> → 按「補上發票…」把「有無發票」改成「有」、附上發票，提醒消失。<br>・<b>還沒拿到</b> → 選下次提醒日期（預設一週後）。`
      + (row.receiptCheckedAt ? `<div style="margin-top:6px;font-size:11px;color:var(--text3)">上次追蹤：${remindEsc(row.receiptCheckedAt)}${row.receiptCheckedByName ? '（' + remindEsc(row.receiptCheckedByName) + '）' : ''}</div>` : '');
  const input = document.getElementById('remind-next');
  input.value = remindAddDays(today, REMIND_SNOOZE_DAYS);
  input.min = remindAddDays(today, 1);
  document.getElementById('remind-snooze-btn').textContent = rv ? '還沒進來，到時再提醒' : '還沒拿到，到時再提醒';
  document.getElementById('remind-done-btn').textContent = rv ? '已入帳…' : '補上發票…';
  openModal('modal-remind');
}

function rvAuditOpen(id) {
  if (!requireManage('receivable')) return;
  const r = RECEIVABLES.find(x => x.id === id);
  if (r) remindOpenModal('receivable', r);
}

function pyInvoiceTrackOpen(id) {
  if (!requireManage('payable')) return;
  const p = PAYABLES.find(x => x.id === id);
  if (p) remindOpenModal('payable', p);
}

function remindSnooze() {
  if (!remindTarget) return;
  const rv = remindTarget.kind === 'receivable';
  if (!requireManage(rv ? 'receivable' : 'payable')) return;
  const row = (rv ? RECEIVABLES : PAYABLES).find(x => x.id === remindTarget.id);
  if (!row) return;
  const today = remindToday();
  const next = document.getElementById('remind-next').value;
  if (!next || next <= today) { showToast('下次提醒日期要在今天之後', 'error'); return; }
  if (rv) Object.assign(row, { auditRemindAt: next, auditCheckedAt: today, auditCheckedBy: currentUser.id, auditCheckedByName: currentUser.name });
  else Object.assign(row, { receiptRemindAt: next, receiptCheckedAt: today, receiptCheckedBy: currentUser.id, receiptCheckedByName: currentUser.name });
  touchRowMeta(row);
  closeModal('modal-remind');
  remindTarget = null;
  if (rv) renderReceivable(); else renderPayable();
  saveData();
  showToast(`已記下，${remindShort(next)} 再提醒 ✓`, 'success');
}

function remindDone() {
  if (!remindTarget) return;
  const { kind, id } = remindTarget;
  closeModal('modal-remind');
  remindTarget = null;
  if (kind === 'receivable') openInvoice(id);
  else openEditPayableModal(id);
}

// ── 記下「發票改成待補」的日期 ──
// 存請款申請、新增／編輯應付之後，比對每筆應付的「有無發票」：新改成待補的記今天為起算日（重新起算、清掉
// 舊的再提醒日期）；改成有／無的清掉起算日和再提醒日期。原本就是待補的保留原來的日期。
function remindWrapReceiptTracking(fn) {
  if (typeof fn !== 'function' || fn.__remindReceiptWrapped) return fn;
  const wrapped = function () {
    const before = new Map(PAYABLES.map(p => [p.id, { receipt: p.receipt, since: p.receiptPendingSince, remindAt: p.receiptRemindAt }]));
    const finish = () => {
      const today = remindToday();
      let changed = false;
      PAYABLES.forEach(p => {
        const was = before.get(p.id);
        if (p.receipt === '待補') {
          if (!was || was.receipt !== '待補') {
            if (!p.receiptPendingSince || (was && was.receipt !== '待補')) { p.receiptPendingSince = today; delete p.receiptRemindAt; changed = true; }
          } else if (!p.receiptPendingSince && was.since) {
            // 編輯時整筆換成新物件：保留原來的起算日和再提醒日期。
            p.receiptPendingSince = was.since;
            if (was.remindAt && !p.receiptRemindAt) p.receiptRemindAt = was.remindAt;
            changed = true;
          }
        } else if (p.receiptPendingSince || p.receiptRemindAt) {
          delete p.receiptPendingSince; delete p.receiptRemindAt; changed = true;
        }
      });
      if (changed) { saveData(); if (typeof updateRemindNavBadges === 'function') updateRemindNavBadges(); }
    };
    const result = fn.apply(this, arguments);
    if (result && typeof result.then === 'function') return result.then(r => { finish(); return r; });
    finish();
    return result;
  };
  wrapped.__remindReceiptWrapped = true;
  return wrapped;
}

// 這支檔案比應付、請款模組早載入，等所有 script 跑完再包（合作案、股東往來也各自包過 submitAddPayable，這裡包最外層）。
document.addEventListener('DOMContentLoaded', () => {
  window.submitAddPayable = remindWrapReceiptTracking(window.submitAddPayable);
  window.submitPayReq = remindWrapReceiptTracking(window.submitPayReq);
});
