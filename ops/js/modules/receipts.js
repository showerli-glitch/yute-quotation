// RECEIPTS (單據). New feature, not extracted from the baseline.
// Photos and files are uploaded to the signed-in person's own folder in the shared drive (行政管理部 → 費用單據 →
// 費用單據個人拍照存檔區 → <name>費用單據); OPS stores only the links, as `attachments` on the request row
// (and fills the legacy `invoiceLink` of a pay request, which the payables screen already shows).
// The Drive permission is requested on demand (not at login), so only people who upload see the extra consent.
// No OCR in this version: amounts and vendors are typed by the person.

const RECEIPT_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const RECEIPT_PARENT_FOLDER = '1qmfkZ47Nya0PiY1SRBR3LwHCo75o5lFs';
const RECEIPT_FOLDERS = {
  shower: '1DqA3iYqYfR2fH69RTLm6IolCSD_ZESMu',
  lu_yanchen: '1_lP1JYUKFBxetz7uHDFQZLtmIUAj3cJz',
  nc: '1h2zruFXG5s-R5QufX0di26HagwAvcUm_',
  peng: '1dIKOwkoslvwT5T8ss2PQh9S-LWLIe78B',
  lien: '1YQ6D5zQDxaOb8Asdb9ycgkt7K_sFYeY3',
};
const RECEIPT_MAX_EDGE = 2000;
const RECEIPT_TOKEN_MS = 50 * 60 * 1000;

let receiptToken = '';
let receiptTokenAt = 0;
let receiptTokenClient = null;
let receiptBusy = false;
// Where the next picked files go: { kind: 'form', form: 'expense'|'payreq' } or { kind: 'row', collection, id }.
let receiptTarget = null;
const receiptPending = { expense: [], payreq: [], payreqDesk: [] };
// Runs once when the Drive consent succeeds (used by files dropped before Drive was connected).
let receiptAfterConnect = null;

function receiptFolderId() {
  return RECEIPT_FOLDERS[currentUser?.id] || '';
}

function receiptTokenValid() {
  return !!receiptToken && Date.now() - receiptTokenAt < RECEIPT_TOKEN_MS;
}

// Must run inside a tap: the Google consent popup is blocked otherwise.
function receiptConnect() {
  if (typeof google === 'undefined' || !google.accounts?.oauth2) { showToast('Google 登入元件尚未載入，請稍後再試', 'error'); return; }
  if (!receiptTokenClient) {
    receiptTokenClient = google.accounts.oauth2.initTokenClient({
      client_id: OPS_GOOGLE_CLIENT_ID,
      scope: RECEIPT_DRIVE_SCOPE,
      callback: resp => {
        const after = receiptAfterConnect;
        receiptAfterConnect = null;
        if (resp && resp.access_token) {
          receiptToken = resp.access_token;
          receiptTokenAt = Date.now();
          if (after) after(); else showToast('雲端硬碟已連線，請再按一次', 'success');
        } else {
          showToast('雲端硬碟授權失敗：' + ((resp && (resp.error_description || resp.error)) || '已取消'), 'error');
        }
      },
      error_callback: () => { receiptAfterConnect = null; showToast('雲端硬碟授權視窗被關閉或擋下', 'error'); },
    });
  }
  receiptTokenClient.requestAccessToken({ prompt: receiptToken ? '' : 'consent' });
}

// Runs `action` right away when connected, otherwise starts the consent flow and asks for one more tap.
function receiptWithDrive(action) {
  if (!currentUser) return;
  if (!receiptFolderId()) { showToast('您的單據資料夾尚未設定，請通知管理員', 'error'); return; }
  if (receiptTokenValid()) action(); else receiptConnect();
}

function receiptSafeName(name) {
  return String(name || 'photo').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
}

function receiptStamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function receiptCompress(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, RECEIPT_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => resolve(blob ? { blob, compressed: true } : { blob: file, compressed: false }), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve({ blob: file, compressed: false }); };
    img.src = url;
  });
}

async function receiptUploadFile(file, baseName = '') {
  const folder = receiptFolderId();
  let blob = file;
  let name = receiptSafeName(file.name || 'photo.jpg');
  let type = file.type || 'application/octet-stream';
  if (/^image\//.test(type)) {
    const out = await receiptCompress(file);
    blob = out.blob;
    if (out.compressed) { type = 'image/jpeg'; name = name.replace(/\.[^.]+$/, '') + '.jpg'; }
  }
  // 有廠商／項目可用就叫「廠商_日期（_發票）」，不用手機給的亂碼檔名；副檔名照實際檔案。
  const ext = (name.match(/\.[^.]+$/) || [''])[0];
  const metadata = { name: baseName ? receiptSafeName(baseName) + ext : receiptStamp() + '_' + name, parents: [folder] };
  const boundary = 'ops' + Math.random().toString(36).slice(2);
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${boundary}--`,
  ]);
  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,mimeType', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + receiptToken, 'Content-Type': 'multipart/related; boundary=' + boundary },
    body,
  });
  if (res.status === 401) { receiptToken = ''; throw new Error('授權已過期，請再按一次連線'); }
  if (!res.ok) throw new Error('上傳失敗（' + res.status + '）');
  const data = await res.json();
  return { id: data.id, name: data.name, url: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`, at: new Date().toISOString(), by: currentUser?.name || '' };
}

async function receiptUploadMany(files, target = null) {
  const list = [...files];
  const done = [];
  const names = receiptNamesFor(target, list.length);
  receiptBusy = true;
  receiptRenderBusy();
  try {
    for (let i = 0; i < list.length; i += 1) {
      showToast(`上傳單據 ${i + 1}/${list.length}…`);
      done.push(await receiptUploadFile(list[i], names[i]));
    }
    if (list.length) showToast(`已上傳 ${list.length} 個單據 ✓`, 'success');
  } catch (e) {
    showToast(String(e && e.message || e), 'error');
  } finally {
    receiptBusy = false;
    receiptRenderBusy();
  }
  return done;
}

function receiptRenderBusy() {
  document.querySelectorAll('[data-receipt-busy]').forEach(el => { el.disabled = receiptBusy; });
  receiptRenderDropZones();
}

// Called by the hidden file inputs.
async function receiptFilesChosen(input) {
  const files = [...(input.files || [])];
  input.value = '';
  if (!files.length || !receiptTarget) return;
  const target = receiptTarget;
  const uploaded = await receiptUploadMany(files, target);
  if (uploaded.length) receiptDeliver(target, uploaded);
}

function receiptDeliver(target, atts) {
  if (target.kind === 'inbox') {
    if (typeof mobileLoadInbox === 'function') mobileLoadInbox();
  } else if (target.kind === 'form') {
    receiptPending[target.form].push(...atts);
    if (typeof mobileRenderAttachChips === 'function') mobileRenderAttachChips();
    receiptRenderFormList();
  } else if (target.kind === 'row') {
    const row = receiptRow(target.collection, target.id);
    if (!row) { showToast('找不到要加單據的紀錄', 'error'); return; }
    receiptApplyTo(row, atts);
    saveData();
    receiptRefreshViews();
  }
}

function receiptRow(collection, id) {
  const list = collection === 'EXPENSES' ? EXPENSES : collection === 'PAYABLES' ? PAYABLES : [];
  return list.find(r => Number(r.id) === Number(id));
}

function receiptApplyTo(row, atts) {
  if (!row || !atts.length) return;
  row.attachments = [...(Array.isArray(row.attachments) ? row.attachments : []), ...atts];
  if ('invoiceLink' in row && !row.invoiceLink) row.invoiceLink = atts[0].url;
  touchRowMeta(row);
}

function receiptCanAttach(collection, row) {
  if (!row || !currentUser) return false;
  if (collection === 'EXPENSES') return expCanManageAll() || (row.person === currentUser.id && ['pending', 'rejected'].includes(row.status));
  return canManage('payreq') || (['pending', 'rejected'].includes(row.status) && (row.person === currentUser.name || row.person === currentUser.id));
}

function receiptRefreshViews() {
  if (typeof renderExpense === 'function') renderExpense();
  if (typeof renderPayreq === 'function') renderPayreq();
  if (typeof renderPayable === 'function') renderPayable();
  if (typeof mobileRenderOwnPage === 'function' && typeof MOBILE_OWN_PAGES !== 'undefined' && MOBILE_OWN_PAGES.includes(currentPage)) mobileRenderOwnPage(currentPage);
  receiptRenderAttachModal();
  receiptRenderLinksModal();
}

// ── pickers (all start from a tap) ──
function receiptPick(target, mode) {
  receiptTarget = target;
  receiptWithDrive(() => {
    const input = document.getElementById(mode === 'camera' ? 'receipt-file-camera' : 'receipt-file-any');
    if (input) input.click();
  });
}

function receiptAddLink(target) {
  const url = (window.prompt('貼上單據連結（雲端硬碟或其他網址）', '') || '').trim();
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) { showToast('連結必須以 http:// 或 https:// 開頭', 'error'); return; }
  receiptDeliver(target, [{ id: '', name: '連結', url, at: new Date().toISOString(), by: currentUser?.name || '' }]);
}

function receiptAttachmentEls(row) {
  const wrap = document.createElement('div');
  wrap.className = 'rc-links';
  (Array.isArray(row?.attachments) ? row.attachments : []).forEach(a => {
    const link = document.createElement('a');
    link.href = a.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = '📎 ' + (a.name || '單據');
    wrap.appendChild(link);
  });
  return wrap;
}

// ── attachments modal for an existing row (desktop and phone) ──
let receiptModalTarget = null;

function receiptOpenAttachModal(collection, id) {
  const row = receiptRow(collection, id);
  if (!row) return;
  receiptModalTarget = { collection, id };
  receiptClearQueued('attach-modal');
  const inv = document.getElementById('rc-modal-invoice'); if (inv) inv.checked = false;
  openModal('modal-attachments');
  receiptRenderAttachModal();
}

function receiptRenderAttachModal() {
  const modal = document.getElementById('modal-attachments');
  if (!modal || !modal.classList.contains('open') || !receiptModalTarget) return;
  const row = receiptRow(receiptModalTarget.collection, receiptModalTarget.id);
  if (!row) return;
  const label = receiptModalTarget.collection === 'EXPENSES' ? (row.item || '') : ((row.vendor || '') + '・' + (row.summary || ''));
  document.getElementById('rc-modal-summary').textContent = label;
  const list = document.getElementById('rc-modal-list');
  list.textContent = '';
  const atts = Array.isArray(row.attachments) ? row.attachments : [];
  const can = receiptCanAttach(receiptModalTarget.collection, row);
  if (!atts.length) { const e = document.createElement('div'); e.className = 'rc-empty'; e.textContent = '還沒有單據'; list.appendChild(e); }
  const { collection, id } = receiptModalTarget;
  atts.forEach((a, i) => list.appendChild(receiptAttRow(a, null, '', can ? () => receiptRenameAttachment(collection, id, i) : null, can ? () => receiptDeleteAttachment(collection, id, a.id || a.url) : null)));
  const inv = document.getElementById('rc-modal-invoice-wrap');
  if (inv) inv.hidden = !can;
  document.getElementById('rc-modal-actions').hidden = !can;
  const drop = document.getElementById('rc-modal-drop');
  if (drop) drop.hidden = !can;
}

function receiptModalPick(mode) {
  if (!receiptModalTarget) return;
  const target = { kind: 'row', ...receiptModalTarget };
  if (mode === 'link') receiptAddLink(target); else receiptPick(target, mode);
}


// ── drop zones (desktop): drag photos／PDFs onto a dashed box, or click it to pick files ──
// <div class="rc-drop" data-rc-drop="NAME"> in index.html; NAME picks where the files go (receiptDropTarget).
// A drop is not a "tap" for the browser, so when Drive is not connected yet the files wait in the box
// and the next click on the box opens the Google consent, then uploads them.
let receiptQueued = null; // { zone, target, files }

function receiptDropTarget(zone) {
  if (zone === 'payreq-form') return { kind: 'form', form: 'payreqDesk' };
  if (zone === 'attach-modal') return receiptModalTarget ? { kind: 'row', ...receiptModalTarget } : null;
  if (zone === 'links-modal') return typeof pyLinkTarget !== 'undefined' && pyLinkTarget ? { kind: 'row', collection: 'PAYABLES', id: pyLinkTarget.id } : null;
  return null;
}

function receiptAcceptable(file) {
  return /^image\//.test(file.type || '') || file.type === 'application/pdf' || /\.(pdf|jpe?g|png|gif|webp|heic|heif)$/i.test(file.name || '');
}

async function receiptSendFiles(target, files) {
  const uploaded = await receiptUploadMany(files, target);
  if (uploaded.length) receiptDeliver(target, uploaded);
}

function receiptDropFiles(zone, fileList) {
  const target = receiptDropTarget(zone);
  if (!target || !currentUser) return;
  if (receiptBusy) { showToast('單據還在上傳中，請稍候', 'warning'); return; }
  const files = [...(fileList || [])];
  const ok = files.filter(receiptAcceptable);
  if (!ok.length) { if (files.length) showToast('只能上傳照片或 PDF', 'error'); return; }
  if (ok.length < files.length) showToast(`略過 ${files.length - ok.length} 個不是照片或 PDF 的檔案`, 'warning');
  if (!receiptFolderId()) { showToast('您的單據資料夾尚未設定，請通知管理員', 'error'); return; }
  if (receiptTokenValid()) { receiptQueued = null; receiptRenderDropZones(); receiptSendFiles(target, ok); return; }
  receiptQueued = { zone, target, files: ok };
  receiptRenderDropZones();
  showToast(`已收到 ${ok.length} 個檔案，請按框框連線雲端硬碟後上傳`);
}

function receiptDropClick(zone) {
  if (receiptBusy) return;
  const target = receiptDropTarget(zone);
  if (!target) return;
  if (receiptQueued && receiptQueued.zone === zone) {
    if (receiptTokenValid()) { const q = receiptQueued; receiptQueued = null; receiptRenderDropZones(); receiptSendFiles(q.target, q.files); return; }
    receiptAfterConnect = () => { const q = receiptQueued; receiptQueued = null; receiptRenderDropZones(); if (q) receiptSendFiles(q.target, q.files); };
    receiptConnect();
    return;
  }
  receiptPick(target, 'any');
}

function receiptRenderDropZones() {
  document.querySelectorAll('.rc-drop[data-rc-drop]').forEach(el => {
    const zone = el.dataset.rcDrop;
    const queued = receiptQueued && receiptQueued.zone === zone ? receiptQueued.files.length : 0;
    el.classList.toggle('rc-drop-busy', receiptBusy);
    el.classList.toggle('rc-drop-queued', !!queued && !receiptBusy);
    let title = '把照片或 PDF 拖到這裡';
    let sub = '或點這裡選檔案（可一次選多個）';
    if (receiptBusy) { title = '上傳中…'; sub = '請稍候，完成後會列在上面'; }
    else if (queued) { title = `已收到 ${queued} 個檔案，還沒上傳`; sub = '按這裡連線雲端硬碟後開始上傳'; }
    const t = el.querySelector('.rc-drop-title'); if (t) t.textContent = title;
    const s = el.querySelector('.rc-drop-sub'); if (s) s.textContent = sub;
  });
}

// Dropped files that miss the box must not replace the page (the browser would open the photo and lose the form).
(function receiptBindDropZones() {
  const zoneOf = e => (e.target && e.target.closest ? e.target.closest('.rc-drop[data-rc-drop]') : null);
  const hasFiles = e => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  document.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    const zone = zoneOf(e);
    document.querySelectorAll('.rc-drop-over').forEach(el => { if (el !== zone) el.classList.remove('rc-drop-over'); });
    if (!zone && e.defaultPrevented) return; // another drop box (e.g. 問題回報) handles it
    e.preventDefault();
    e.dataTransfer.dropEffect = zone ? 'copy' : 'none';
    if (zone) zone.classList.add('rc-drop-over');
  });
  document.addEventListener('dragleave', e => {
    const zone = zoneOf(e);
    if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('rc-drop-over');
  });
  document.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    document.querySelectorAll('.rc-drop-over').forEach(el => el.classList.remove('rc-drop-over'));
    const zone = zoneOf(e);
    if (!zone && e.defaultPrevented) return;
    e.preventDefault();
    if (zone) receiptDropFiles(zone.dataset.rcDrop, e.dataTransfer.files);
  });
  document.addEventListener('click', e => {
    const zone = zoneOf(e);
    if (zone) receiptDropClick(zone.dataset.rcDrop);
  });
  document.addEventListener('keydown', e => {
    const zone = zoneOf(e);
    if (zone && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); receiptDropClick(zone.dataset.rcDrop); }
  });
})();

// 單據（N） button on the desktop 廠商請款申請 lists.
function receiptPayreqAttachBtn(p) {
  const n = Array.isArray(p.attachments) ? p.attachments.length : 0;
  return n ? `<button class="btn btn-ghost btn-sm" style="font-size:10px" onclick="receiptOpenAttachModal('PAYABLES',${Number(p.id)})">單據（${n}）</button>` : '';
}

function receiptAttRow(a, onRemove, tag, onRename, onDelete) {
  const row = document.createElement('div');
  row.className = 'rc-att';
  const link = document.createElement('a');
  link.href = a.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
  link.textContent = '📎 ' + (a.name || '單據');
  row.appendChild(link);
  if (tag) { const t = document.createElement('span'); t.className = 'rc-att-tag'; t.textContent = tag; row.appendChild(t); }
  if (onRename) {
    const rn = document.createElement('button');
    rn.type = 'button'; rn.className = 'rc-att-rename'; rn.textContent = '改檔名'; rn.title = '改這個單據的檔名（雲端硬碟的檔名一起改）';
    rn.addEventListener('click', onRename);
    row.appendChild(rn);
  }
  if (onDelete) {
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'rc-att-delete'; del.textContent = '刪除'; del.title = '刪除這個單據（雲端硬碟的檔案移到垃圾桶，30 天內可還原）';
    del.addEventListener('click', onDelete);
    row.appendChild(del);
  }
  if (onRemove) {
    const rm = document.createElement('button');
    rm.type = 'button'; rm.textContent = '✕'; rm.title = '移除（雲端硬碟的檔案會留著）'; rm.setAttribute('aria-label', '移除單據');
    rm.addEventListener('click', onRemove);
    row.appendChild(rm);
  }
  return row;
}

// Desktop 廠商請款申請 form: files already on the row being edited, then the ones added in this form.
function receiptRenderFormList() {
  const box = document.getElementById('pr-atts');
  if (!box) return;
  box.textContent = '';
  const editing = typeof payreqEditId !== 'undefined' && payreqEditId ? PAYABLES.find(p => Number(p.id) === Number(payreqEditId)) : null;
  (Array.isArray(editing?.attachments) ? editing.attachments : []).forEach(a => box.appendChild(receiptAttRow(a, null, '已附')));
  receiptPending.payreqDesk.forEach((a, i) => box.appendChild(receiptAttRow(a, () => { receiptPending.payreqDesk.splice(i, 1); receiptRenderFormList(); }, '送出後附上')));
}

function receiptResetForm() {
  receiptPending.payreqDesk = [];
  receiptClearQueued('payreq-form');
  receiptRenderFormList();
}

// 設定附件連結 (payables ⋯): the row's 單據 plus a drop box; uploads are saved to the row right away.
function receiptRenderLinksModal() {
  const modal = document.getElementById('modal-links');
  if (!modal || !modal.classList.contains('open') || typeof pyLinkTarget === 'undefined' || !pyLinkTarget) return;
  const box = document.getElementById('link-atts');
  if (box) {
    box.textContent = '';
    const atts = Array.isArray(pyLinkTarget.attachments) ? pyLinkTarget.attachments : [];
    if (!atts.length) { const e = document.createElement('div'); e.className = 'rc-empty'; e.textContent = '還沒有單據'; box.appendChild(e); }
    const can = receiptCanAttach('PAYABLES', pyLinkTarget);
    atts.forEach((a, i) => box.appendChild(receiptAttRow(a, null, '', can ? () => receiptRenameAttachment('PAYABLES', pyLinkTarget.id, i) : null, can ? () => receiptDeleteAttachment('PAYABLES', pyLinkTarget.id, a.id || a.url) : null)));
  }
  const inv = document.getElementById('link-invoice');
  if (inv && !inv.value.trim() && pyLinkTarget.invoiceLink) inv.value = pyLinkTarget.invoiceLink;
  receiptRenderDropZones();
}

// Files waiting in a box belong to the row that was open when they were dropped; opening another row drops them.
function receiptClearQueued(zone) {
  if (receiptQueued && receiptQueued.zone === zone) receiptQueued = null;
  receiptRenderDropZones();
}

// ── 檔名：廠商（或費用項目）＋上傳當天日期，單據視窗勾「發票」就加「_發票」；同一筆重複就加 _2、_3 ──
function receiptWhoFor(target) {
  // 廠商選單的值是「代碼 - 名稱」（代碼可能有連字號，例如 OT-010）：對得到廠商就用名稱，對不到再去掉開頭的代碼。
  const strip = v => {
    const text = String(v || '').trim();
    const hit = (typeof VENDORS !== 'undefined' ? VENDORS : []).find(x => x && x.code && text === `${x.code} - ${x.name}`);
    return hit ? String(hit.name).trim() : text.replace(/^[A-Za-z0-9][A-Za-z0-9_-]*\s+-\s+/, '').trim();
  };
  const val = id => document.getElementById(id)?.value || '';
  if (!target) return '';
  if (target.kind === 'row') {
    const row = receiptRow(target.collection, target.id);
    return strip(row && (row.vendor || row.item || row.summary));
  }
  if (target.kind === 'form') {
    if (target.form === 'payreqDesk') return strip(val('pr-vendor'));
    if (target.form === 'payreq') return strip(val('m-pr-vendor'));
    if (target.form === 'expense') return strip(val('m-ex-item'));
  }
  return strip(currentUser?.name);
}

function receiptNamesFor(target, count) {
  const who = receiptWhoFor(target);
  if (!who) return Array(count).fill('');
  const modalOpen = document.getElementById('modal-attachments')?.classList.contains('open');
  const invoice = target?.kind === 'row' && modalOpen && !!receiptModalTarget && receiptModalTarget.collection === target.collection
    && Number(receiptModalTarget.id) === Number(target.id) && !!document.getElementById('rc-modal-invoice')?.checked;
  const base = `${who}_${localDateKey().replace(/-/g, '')}${invoice ? '_發票' : ''}`;
  // 同一筆已經有的單據也算：編輯中的請款（桌面 payreqEditId、手機 mobilePrEditId）原本附的加上這次待送出的。
  const editingId = target?.form === 'payreqDesk' ? (typeof payreqEditId !== 'undefined' ? payreqEditId : null)
    : target?.form === 'payreq' ? (typeof mobilePrEditId !== 'undefined' ? mobilePrEditId : null) : null;
  const editingAtts = editingId != null && editingId !== '' ? (PAYABLES.find(p => Number(p.id) === Number(editingId))?.attachments || []) : [];
  const existing = target?.kind === 'row' ? (receiptRow(target.collection, target.id)?.attachments || [])
    : target?.kind === 'form' ? [...editingAtts, ...(receiptPending[target.form] || [])] : [];
  const taken = new Set(existing.map(a => String(a.name || '').replace(/\.[^.]+$/, '')));
  const out = [];
  for (let i = 0, n = 1; out.length < count; n += 1) {
    const name = receiptSafeName(n === 1 ? base : `${base}_${n}`);
    if (!taken.has(name)) { taken.add(name); out.push(name); }
    if (n > 500) break;
  }
  while (out.length < count) out.push('');
  return out;
}

// 改檔名：系統裡的名稱一定改；是雲端硬碟上傳的檔案，連雲端硬碟的檔名一起改（沒有權限改就只改系統裡的）。
function receiptRenameAttachment(collection, id, index) {
  const row = receiptRow(collection, id);
  const att = row && Array.isArray(row.attachments) ? row.attachments[index] : null;
  if (!att || !receiptCanAttach(collection, row)) return;
  const current = String(att.name || '');
  const ext = att.id ? (current.match(/\.[^.]+$/) || [''])[0] : '';
  const input = window.prompt('新的檔名（副檔名會自動保留）', ext ? current.slice(0, -ext.length) : current);
  if (input == null) return;
  const raw = String(input).trim().replace(new RegExp(ext.replace('.', '\\.') + '$', 'i'), '').trim();
  if (!raw) { showToast('檔名不能空白', 'error'); return; }
  const base = receiptSafeName(raw);
  const name = base + ext;
  if (name === current) return;
  const attKey = a => (a && (a.id || a.url)) || '';
  const key = attKey(att);
  const finish = (driveOk, why) => {
    // 等雲端硬碟授權／回應的時候，同事的更新可能已經把整筆資料換掉：重新找這一筆和這個單據再改。
    const cur = receiptRow(collection, id);
    const curAtt = cur && Array.isArray(cur.attachments) ? (cur.attachments.find(a => key && attKey(a) === key) || null) : null;
    if (!curAtt || !receiptCanAttach(collection, cur)) { showToast('這筆單據剛被別人改過，請重新開啟再改檔名', 'error'); receiptRefreshViews(); return; }
    const before = auditClone(cur);
    curAtt.name = name;
    touchRowMeta(cur);
    recordAuditLog('update', collection === 'EXPENSES' ? 'expense' : 'payable', cur.id, before, cur, { riskLevel: 'low', targetLabel: `單據改檔名：${current} → ${name}`, fields: ['attachments'] });
    saveData();
    receiptRefreshViews();
    showToast(driveOk ? '檔名已改 ✓' : `系統裡的檔名已改；雲端硬碟的檔名沒改到（${why}）`, driveOk ? 'success' : 'warning');
  };
  if (!att.id) { finish(true); return; }
  const rename = async () => {
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(att.id)}?supportsAllDrives=true&fields=id,name`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + receiptToken, 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ name }),
      });
      if (res.status === 401) receiptToken = '';
      finish(res.ok, res.ok ? '' : (res.status === 403 || res.status === 404 ? '沒有這個檔案的修改權限' : `錯誤 ${res.status}`));
    } catch (e) {
      finish(false, String(e && e.message || e));
    }
  };
  if (receiptTokenValid()) rename(); else { receiptAfterConnect = rename; receiptConnect(); }
}

// 刪除單據：系統裡立刻移除；是雲端硬碟上傳的檔案，等這次刪除確定存進雲端（OPS 正式資料）後，
// 再把檔案移到雲端硬碟垃圾桶（30 天內可還原）。雲端沒存成、或同一個檔案還掛在別筆紀錄上，就不動雲端硬碟。
const RECEIPT_TRASH_WAIT_MS = 120 * 1000;
// 任何一筆應付／費用／應收還用到這個雲端硬碟檔案（附件 id，或 invoiceLink、receiptLink、貼上的連結網址裡有這個檔案 id）就算使用中。
function receiptAttachmentInUse(snapshot, driveId) {
  if (!driveId) return false;
  const rows = key => { const v = snapshot?.[key]; return Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []); };
  return ['EXPENSES', 'PAYABLES', 'RECEIVABLES'].some(key => rows(key).some(r => {
    try { return JSON.stringify(r || {}).includes(driveId); } catch (e) { return true; }
  }));
}
// attKey：附件的雲端硬碟檔案 id（貼上的連結沒有 id，就用網址）。用它在最新資料裡找，不用畫面上的順序，
// 免得同事剛改過這筆、順序變了時刪到別的單據。
function receiptDeleteAttachment(collection, id, attKey) {
  const row = receiptRow(collection, id);
  const atts = row && Array.isArray(row.attachments) ? row.attachments : [];
  const index = attKey ? atts.findIndex(a => a && (a.id || a.url) === attKey) : -1;
  const att = index >= 0 ? atts[index] : null;
  // 「設定附件連結」視窗開著時收到雲端更新，pyLinkTarget 可能還指著舊物件：換成最新那筆。
  if (row && collection === 'PAYABLES' && typeof pyLinkTarget !== 'undefined' && pyLinkTarget && Number(pyLinkTarget.id) === Number(id) && pyLinkTarget !== row) pyLinkTarget = row;
  if (!att) { showToast('這個單據剛被別人改過或已經刪掉，請重新開啟再刪除', 'error'); receiptRefreshViews(); return; }
  if (!receiptCanAttach(collection, row)) return;
  const name = String(att.name || '單據');
  const msg = att.id
    ? `刪除單據「${name}」？\n\n系統裡會移除；雲端硬碟的檔案會移到垃圾桶，30 天內可以從雲端硬碟還原。`
    : `刪除單據連結「${name}」？\n\n系統裡會移除這個連結（連結指向的檔案不會動）。`;
  if (!window.confirm(msg)) return;
  const before = auditClone(row);
  row.attachments = row.attachments.filter((_, i) => i !== index);
  if (att.url && row.invoiceLink === att.url) row.invoiceLink = row.attachments[0]?.url || '';
  if (att.url && row.receiptLink === att.url) row.receiptLink = '';
  // 「設定附件連結」視窗開著時，欄位裡的舊網址也換掉，免得按「儲存」又寫回去。
  if (collection === 'PAYABLES' && typeof pyLinkTarget !== 'undefined' && pyLinkTarget && Number(pyLinkTarget.id) === Number(id)) {
    const inv = document.getElementById('link-invoice'); if (inv && att.url && inv.value.trim() === att.url) inv.value = row.invoiceLink || '';
    const rec = document.getElementById('link-receipt'); if (rec && att.url && rec.value.trim() === att.url) rec.value = '';
  }
  touchRowMeta(row);
  recordAuditLog('update', collection === 'EXPENSES' ? 'expense' : 'payable', row.id, before, row, { riskLevel: 'medium', targetLabel: `刪除單據：${name}`, fields: ['attachments'] });
  saveData();
  receiptRefreshViews();
  const localUse = () => receiptAttachmentInUse({ EXPENSES, PAYABLES, RECEIVABLES }, att.id);
  if (!att.id || localUse()) { showToast(att.id ? '單據已刪除 ✓（別筆紀錄還用到這個檔案，雲端硬碟的檔案留著）' : '單據已刪除 ✓', 'success'); return; }
  // 雲端已經存好、而且雲端資料裡也沒有任何紀錄再用到這個檔案。
  const cloudDone = () => !OPS_AUTH_ENFORCED || (!opsCloudPendingSync && !!opsCloudBaseSnapshot && !receiptAttachmentInUse(opsCloudBaseSnapshot, att.id));
  const trash = async () => {
    const start = Date.now();
    while (!cloudDone() && Date.now() - start < RECEIPT_TRASH_WAIT_MS) await new Promise(r => setTimeout(r, 1000));
    if (!cloudDone() || localUse()) {
      showToast(localUse() ? '單據已刪除 ✓（別筆紀錄還用到這個檔案，雲端硬碟的檔案留著）' : '系統裡的單據已刪除，但還沒同步到雲端；雲端硬碟的檔案先留著，沒有移到垃圾桶', 'warning');
      return;
    }
    let ok = false, why = '';
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(att.id)}?supportsAllDrives=true&fields=id,trashed`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + receiptToken, 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ trashed: true }),
      });
      if (res.status === 401) receiptToken = '';
      ok = res.ok;
      why = res.ok ? '' : (res.status === 403 || res.status === 404 ? '沒有這個檔案的刪除權限' : `錯誤 ${res.status}`);
    } catch (e) {
      why = String(e && e.message || e);
    }
    showToast(ok ? '單據已刪除 ✓（雲端硬碟的檔案在垃圾桶，30 天內可還原）' : `系統裡的單據已刪除；雲端硬碟的檔案沒移到垃圾桶（${why}）`, ok ? 'success' : 'warning');
  };
  // 雲端硬碟授權要在按鍵當下要（不然瀏覽器會擋彈出視窗），所以先要授權，再等雲端存好。
  if (receiptTokenValid()) trash(); else { receiptAfterConnect = trash; receiptConnect(); }
}
