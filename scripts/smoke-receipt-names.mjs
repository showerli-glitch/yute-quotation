// 單據檔名 (claude/receipt-file-names)：手機照片上傳後檔名是一串亂碼（UUID），看不出是誰的單據。
// 現在預設「廠商_上傳日期」，單據視窗勾「這次上傳的是發票」就加「_發票」，同一筆重複加 _2、_3；
// 單據視窗和應付「設定附件連結」每個單據旁有「改檔名」，雲端硬碟的檔名一起改；也有「刪除」(claude/receipt-delete)。
// Mock cloud and mock Drive only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-receipt-names.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, nav, clearToasts } = H;

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const img = name => ({ name, type: 'image/png', b64: PNG });

H.setScenario('desktop-names(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-03T16:55:00+08:00') });
const page = await openApp(ctx);
let promptText = '';
let confirmYes = true;
page.on('dialog', d => { if (d.type() === 'prompt') d.accept(promptText); else if (d.type() === 'confirm' && !confirmYes) d.dismiss(); else d.accept(); });

const drop = (sel, files) => page.evaluate(({ sel, files }) => {
  const el = document.querySelector(sel);
  const dt = new DataTransfer();
  files.forEach(f => dt.items.add(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: f.type })));
  el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
}, { sel, files });
const idle = async () => { await page.waitForFunction(() => !receiptBusy, null, { timeout: 15000 }); await page.waitForTimeout(200); };

await nav(page, 'payable');
const pid = await page.evaluate(() => { const id = pyNextId++; PAYABLES.push({ id, case: '', caseName: '', vendor: '簡秋隆', summary: '木工工資加五金、便當', amount: 18554, wantDate: '2026-12-03', status: 'approved', person: '李鎮宇', invoice: '無', receipt: '無', invoiceLink: '', receiptLink: '', bank: '', transferDate: '', doneDate: '' }); renderPayable(); receiptOpenAttachModal('PAYABLES', id); return id; });
const Z = '#rc-modal-drop .rc-drop';
const box = await page.evaluate(() => ({ visible: !document.getElementById('rc-modal-invoice-wrap').hidden, checked: document.getElementById('rc-modal-invoice').checked, note: document.querySelector('#modal-attachments .rc-note').innerText }));
check('單據視窗有「這次上傳的是發票」勾選（預設不勾），說明寫檔名自動用廠商_上傳日期', box.visible && !box.checked && box.note.includes('廠商_上傳日期'), box);

await drop(Z, [img('8A282CE9-A2C3-46CF-9976-CD120519DD07.png'), img('IMG_4005.png')]);
await page.click(Z);
await idle();
const n1 = H.state.driveFiles.map(f => f.name);
const atts1 = await page.evaluate(id => PAYABLES.find(p => p.id === id).attachments.map(a => a.name), pid);
check('拖兩張手機照片：雲端硬碟檔名是「簡秋隆_20261203.jpg」「簡秋隆_20261203_2.jpg」，不是亂碼', JSON.stringify(n1) === '["簡秋隆_20261203.jpg","簡秋隆_20261203_2.jpg"]' && JSON.stringify(atts1) === JSON.stringify(n1), { n1, atts1 });

await page.check('#rc-modal-invoice');
await drop(Z, [{ name: 'scan.pdf', type: 'application/pdf', b64: btoa('%PDF-1.4 test') }]);
await idle();
check('勾「這次上傳的是發票」再拖 PDF：檔名「簡秋隆_20261203_發票.pdf」', H.state.driveFiles.at(-1)?.name === '簡秋隆_20261203_發票.pdf', H.state.driveFiles.map(f => f.name));

const list = await page.evaluate(() => [...document.querySelectorAll('#rc-modal-list .rc-att')].map(r => ({ text: r.innerText, rename: !!r.querySelector('.rc-att-rename') })));
check('單據視窗每個單據旁都有「改檔名」', list.length === 3 && list.every(x => x.rename && x.text.includes('改檔名')), list);

await clearToasts(page);
promptText = '簡秋隆_木工工資12月.jpg';
await page.locator('#rc-modal-list .rc-att-rename').first().click();
await page.waitForFunction(id => PAYABLES.find(p => p.id === id).attachments[0].name !== '簡秋隆_20261203.jpg', pid, { timeout: 5000 });
const r1 = await page.evaluate(id => ({ name: PAYABLES.find(p => p.id === id).attachments[0].name, shown: document.querySelector('#rc-modal-list .rc-att a').innerText, toast: window.__toasts.at(-1),
  audit: AUDIT_LOGS.some(a => a.targetId === String(id) && String(a.targetLabel || '').includes('單據改檔名')) }), pid);
check('按「改檔名」輸入新名字（含 .jpg 也只留一個副檔名）：系統和雲端硬碟都改成「簡秋隆_木工工資12月.jpg」，有修改紀錄', r1.name === '簡秋隆_木工工資12月.jpg' && r1.shown.includes('簡秋隆_木工工資12月.jpg') && H.state.driveFiles[0].name === '簡秋隆_木工工資12月.jpg' && r1.toast === '檔名已改 ✓' && r1.audit, r1);

await clearToasts(page);
await page.evaluate(id => { PAYABLES.find(p => p.id === id).attachments.push({ id: 'someone-else', name: '別人的檔.jpg', url: 'https://drive.google.com/file/d/someone-else/view' }); receiptRenderAttachModal(); }, pid);
promptText = '簡秋隆_收據';
await page.locator('#rc-modal-list .rc-att-rename').nth(3).click();
await page.waitForFunction(() => (window.__toasts || []).length > 0, null, { timeout: 5000 });
const r2 = await page.evaluate(id => ({ name: PAYABLES.find(p => p.id === id).attachments[3].name, toast: window.__toasts.at(-1) }), pid);
check('雲端硬碟沒有修改權限的檔：系統裡照樣改名，提醒雲端硬碟的檔名沒改到', r2.name === '簡秋隆_收據.jpg' && r2.toast.includes('雲端硬碟的檔名沒改到'), r2);

const reopen = await page.evaluate(id => { closeModal('modal-attachments'); receiptOpenAttachModal('PAYABLES', id); return document.getElementById('rc-modal-invoice').checked; }, pid);
check('重開單據視窗：「發票」勾選回到不勾', reopen === false);
await page.evaluate(() => closeModal('modal-attachments'));

const links = await page.evaluate(id => { openLinks(id); return document.querySelectorAll('#link-atts .rc-att-rename').length; }, pid);
check('應付「設定附件連結」裡的單據也能改檔名', links === 4, links);
await page.evaluate(() => closeModal('modal-links'));

const form = await page.evaluate(() => {
  openPayreqModal();
  document.getElementById('pr-vendor').value = 'V012 - 簡秋隆';
  const a = receiptNamesFor({ kind: 'form', form: 'payreqDesk' }, 2);
  document.getElementById('pr-vendor').value = '';
  const b = receiptNamesFor({ kind: 'form', form: 'payreqDesk' }, 1);
  closeModal('modal-payreq');
  return { a, b };
});
check('廠商請款申請表單：選了廠商就用廠商名（去掉代碼）；還沒選廠商的照舊用時間＋原檔名', JSON.stringify(form.a) === '["簡秋隆_20261203","簡秋隆_20261203_2"]' && JSON.stringify(form.b) === '[""]', form);
// Codex 審查補的 4 點
const codeFix = await page.evaluate(() => {
  VENDORS.push({ code: 'OT-010', name: '李媽媽（李秋惠）', trade: 'QA' });
  openPayreqModal();
  document.getElementById('pr-vendor').value = 'OT-010 - 李媽媽（李秋惠）';
  const a = receiptNamesFor({ kind: 'form', form: 'payreqDesk' }, 1);
  document.getElementById('pr-vendor').value = 'XY-9 - 沒建檔廠商';
  const b = receiptNamesFor({ kind: 'form', form: 'payreqDesk' }, 1);
  closeModal('modal-payreq');
  return { a, b };
});
check('廠商代碼有連字號（OT-010 - 李媽媽（李秋惠））：檔名只留廠商名', JSON.stringify(codeFix.a) === '["李媽媽（李秋惠）_20261203"]' && JSON.stringify(codeFix.b) === '["沒建檔廠商_20261203"]', codeFix);

const editDedupe = await page.evaluate(() => {
  const id = pyNextId++;
  PAYABLES.push({ id, case: '', vendor: '簡秋隆', summary: 'QA編輯', amount: 100, status: 'pending', person: '李鎮宇', attachments: [{ id: 'x1', name: '簡秋隆_20261203.jpg', url: 'u1' }] });
  openEditPayreqModal(id);
  document.getElementById('pr-vendor').value = '簡秋隆';
  const desk = receiptNamesFor({ kind: 'form', form: 'payreqDesk' }, 1);
  closeModal('modal-payreq');
  payreqEditId = null;
  mobilePrEditId = id;
  document.getElementById('m-pr-vendor').value = '簡秋隆';
  const phone = receiptNamesFor({ kind: 'form', form: 'payreq' }, 1);
  mobilePrEditId = null;
  return { desk, phone };
});
check('編輯已經有「簡秋隆_20261203.jpg」的請款：桌面和手機再上傳都變「_2」', JSON.stringify(editDedupe.desk) === '["簡秋隆_20261203_2"]' && JSON.stringify(editDedupe.phone) === '["簡秋隆_20261203_2"]', editDedupe);

await page.evaluate(id => receiptOpenAttachModal('PAYABLES', id), pid);
await clearToasts(page);
promptText = '  .jpg ';
await page.locator('#rc-modal-list .rc-att-rename').nth(1).click();
await page.waitForFunction(() => (window.__toasts || []).length > 0, null, { timeout: 5000 });
const blank = await page.evaluate(id => ({ name: PAYABLES.find(p => p.id === id).attachments[1].name, toast: window.__toasts.at(-1) }), pid);
check('改檔名只輸入空白或副檔名：擋下（不會變成 photo.jpg）', blank.name === '簡秋隆_20261203_2.jpg' && blank.toast === '檔名不能空白' && H.state.driveFiles[1].name === '簡秋隆_20261203_2.jpg', blank);

await clearToasts(page);
promptText = '簡秋隆_換資料後';
const stale = await page.evaluate(async id => {
  const origFetch = window.fetch;
  window.fetch = async (...args) => {
    // 等雲端硬碟回應時，同事的更新把整筆換成新物件（跟 applyDataSnapshot 一樣）
    const i = PAYABLES.findIndex(p => p.id === id);
    PAYABLES[i] = JSON.parse(JSON.stringify(PAYABLES[i]));
    return origFetch(...args);
  };
  try {
    receiptRenameAttachment('PAYABLES', id, 1);
    for (let t = 0; t < 50 && !(window.__toasts || []).length; t++) await new Promise(r => setTimeout(r, 100));
  } finally { window.fetch = origFetch; }
  return { name: PAYABLES.find(p => p.id === id).attachments[1].name, toast: window.__toasts.at(-1) };
}, pid);
check('改檔名等雲端硬碟回應時整筆被同事的更新換掉：改到新的那一筆（存得進去），不是舊物件', stale.name === '簡秋隆_換資料後.jpg' && stale.toast === '檔名已改 ✓', stale);

// ── 刪除單據 (claude/receipt-delete) ──
const del0 = await page.evaluate(id => { receiptOpenAttachModal('PAYABLES', id); const rows = [...document.querySelectorAll('#rc-modal-list .rc-att')]; openLinks(id); const links = document.querySelectorAll('#link-atts .rc-att-delete').length; closeModal('modal-links'); receiptOpenAttachModal('PAYABLES', id); return { n: rows.length, del: rows.filter(r => r.querySelector('.rc-att-delete')).length, links }; }, pid);
check('單據視窗和應付「設定附件連結」每個單據旁都有「刪除」', del0.n >= 3 && del0.del === del0.n && del0.links === del0.n, del0);

confirmYes = false;
const before = await page.evaluate(id => PAYABLES.find(p => p.id === id).attachments.length, pid);
await page.locator('#rc-modal-list .rc-att-delete').first().click();
await page.waitForTimeout(300);
const kept = await page.evaluate(id => PAYABLES.find(p => p.id === id).attachments.length, pid);
check('按「刪除」再按取消：什麼都不動', kept === before && !H.state.driveFiles.some(f => f.trashed), { before, kept });

confirmYes = true;
await clearToasts(page);
const target = await page.evaluate(id => { const p = PAYABLES.find(p => p.id === id); p.invoiceLink = p.attachments[0].url; return { id: p.attachments[0].id, name: p.attachments[0].name, next: p.attachments[1].url }; }, pid);
await page.locator('#rc-modal-list .rc-att-delete').first().click();
await page.waitForFunction(() => (window.__toasts || []).length > 0, null, { timeout: 10000 });
const d1 = await page.evaluate(({ id, name }) => { const p = PAYABLES.find(p => p.id === id); return { n: p.attachments.length, gone: !p.attachments.some(a => a.name === name), invoiceLink: p.invoiceLink, shown: document.getElementById('rc-modal-list').innerText, toast: window.__toasts.at(-1), audit: AUDIT_LOGS.some(a => a.targetId === String(id) && String(a.targetLabel || '').includes('刪除單據')) }; }, { id: pid, name: target.name });
const f1 = H.state.driveFiles.find(f => f.id === target.id);
check('確認刪除：系統裡移除（畫面也不見），雲端硬碟檔案移到垃圾桶，有修改紀錄，請款單連結改指下一個單據',
  d1.n === before - 1 && d1.gone && !d1.shown.includes(target.name) && f1?.trashed === true && d1.toast.includes('垃圾桶') && d1.audit && d1.invoiceLink === target.next, { d1, f1 });

await clearToasts(page);
const linkRes = await page.evaluate(async id => {
  const p = PAYABLES.find(p => p.id === id);
  p.attachments.push({ id: '', name: '連結', url: 'https://example.com/x', at: '', by: '' });
  receiptRenderAttachModal();
  const n0 = p.attachments.length;
  receiptDeleteAttachment('PAYABLES', id, 'https://example.com/x');
  for (let t = 0; t < 50 && !(window.__toasts || []).length; t++) await new Promise(r => setTimeout(r, 100));
  return { n0, n1: PAYABLES.find(p => p.id === id).attachments.length, toast: window.__toasts.at(-1) };
}, pid);
check('刪除貼上的連結：只移除系統裡的連結', linkRes.n1 === linkRes.n0 - 1 && linkRes.toast === '單據已刪除 ✓', linkRes);

await clearToasts(page);
const shared = await page.evaluate(async id => {
  const p = PAYABLES.find(p => p.id === id);
  const att = p.attachments[0];
  const other = pyNextId++;
  PAYABLES.push({ id: other, case: '', vendor: 'QA別筆', summary: 'QA', amount: 1, status: 'approved', person: '李鎮宇', invoice: '有', receipt: '有', attachments: [{ ...att }] });
  receiptDeleteAttachment('PAYABLES', id, att.id || att.url);
  for (let t = 0; t < 50 && !(window.__toasts || []).length; t++) await new Promise(r => setTimeout(r, 100));
  return { driveId: att.id, toast: window.__toasts.at(-1), otherKeeps: PAYABLES.find(x => x.id === other).attachments.length };
}, pid);
const f2 = H.state.driveFiles.find(f => f.id === shared.driveId);
check('同一個檔案還掛在別筆紀錄：這筆移除，雲端硬碟檔案留著，別筆不受影響', !f2?.trashed && shared.otherKeeps === 1 && String(shared.toast).includes('雲端硬碟的檔案留著'), { shared, f2 });


// 別筆應付用網址（invoiceLink）連到同一個檔案：雲端硬碟檔案留著。
await clearToasts(page);
const byUrl = await page.evaluate(async id => {
  const p = PAYABLES.find(p => p.id === id);
  const idx = p.attachments.findIndex(a => a.id);
  const att = p.attachments[idx];
  const other = pyNextId++;
  PAYABLES.push({ id: other, case: '', vendor: 'QA網址', summary: 'QA', amount: 1, status: 'approved', person: '李鎮宇', invoice: '有', receipt: '有', invoiceLink: att.url, attachments: [] });
  receiptDeleteAttachment('PAYABLES', id, att.id || att.url);
  for (let t = 0; t < 50 && !(window.__toasts || []).length; t++) await new Promise(r => setTimeout(r, 100));
  return { driveId: att.id, toast: window.__toasts.at(-1) };
}, pid);
await page.waitForTimeout(1500);
const fUrl = H.state.driveFiles.find(f => f.id === byUrl.driveId);
check('別筆應付的發票連結（網址）連到同一個檔案：雲端硬碟檔案留著', !fUrl?.trashed && String(byUrl.toast).includes('雲端硬碟的檔案留著'), { byUrl, fUrl });
// 補一個新的雲端硬碟檔給下一個測試用（直接放進 mock 雲端硬碟並掛到這筆）
H.state.driveFiles.push({ id: 'drvOffline', name: '簡秋隆_離線測試.jpg', parents: [], size: 1, createdTime: '', mimeType: 'image/jpeg' });
await page.evaluate(id => { const p = PAYABLES.find(p => p.id === id); p.attachments.push({ id: 'drvOffline', name: '簡秋隆_離線測試.jpg', url: 'https://drive.google.com/file/d/drvOffline/view', at: '', by: '' }); saveData(); }, pid);
await page.waitForFunction(() => !opsCloudPendingSync, null, { timeout: 15000 });

// 雲端沒存成：雲端硬碟的檔案先不動；同步恢復後才移到垃圾桶。
await clearToasts(page);
const offline = await page.evaluate(id => { const p = PAYABLES.find(p => p.id === id); return { driveId: 'drvOffline', idx: p.attachments.findIndex(a => a.id === 'drvOffline') }; }, pid);
H.state.snapshotFail = true;
await page.evaluate(id => receiptDeleteAttachment('PAYABLES', id, 'drvOffline'), pid);
await page.waitForTimeout(6000);
const fOff = H.state.driveFiles.find(f => f.id === offline.driveId);
const offRow = await page.evaluate(({ id, d }) => !PAYABLES.find(p => p.id === id).attachments.some(a => a.id === d), { id: pid, d: offline.driveId });
check('刪除時雲端存不進去：系統裡已移除，但雲端硬碟的檔案先不動', offline.idx >= 0 && !!fOff && offRow && !fOff.trashed, { offline, offRow, fOff });
H.state.snapshotFail = false;
await page.evaluate(() => opsCloudRetrySyncNow());
await page.waitForFunction(() => (window.__toasts || []).some(t => t.includes('垃圾桶')), null, { timeout: 20000 }).catch(() => {});
const fOn = H.state.driveFiles.find(f => f.id === offline.driveId);
const cloudPay = H.state.cloud?.data?.PAYABLES || H.state.cloud?.PAYABLES; const cloudRow = (cloudPay ? Object.values(cloudPay) : []).find(p => p && p.id === pid);
check('同步恢復、雲端確定存好後：雲端硬碟的檔案才移到垃圾桶', fOn?.trashed === true && cloudRow && !(cloudRow.attachments ? Object.values(cloudRow.attachments) : []).some(a => a && a.id === offline.driveId), { fOn, hasCloudRow: !!cloudRow });

// 「設定附件連結」視窗：刪掉發票連結指向的單據後，欄位跟著換掉，按儲存不會寫回舊網址。
const linkModal = await page.evaluate(async id => {
  closeModal('modal-attachments');
  const p = PAYABLES.find(p => p.id === id);
  p.attachments.push({ id: '', name: '連結A', url: 'https://example.com/a', at: '', by: '' }, { id: '', name: '連結B', url: 'https://example.com/b', at: '', by: '' });
  p.invoiceLink = 'https://example.com/a';
  openLinks(id);
  const idx = p.attachments.findIndex(a => a.url === 'https://example.com/a');
  [...document.querySelectorAll('#link-atts .rc-att-delete')][idx].click();
  await new Promise(r => setTimeout(r, 300));
  const field = document.getElementById('link-invoice').value;
  saveLinks();
  return { field, saved: PAYABLES.find(p => p.id === id).invoiceLink };
}, pid);
// 「設定附件連結」開著時同事的更新把整筆換掉、單據順序也變了：按畫面上的 A 只刪 A，不會刪到別的。
const stale2 = await page.evaluate(async id => {
  closeModal('modal-links');
  const p = PAYABLES.find(p => p.id === id);
  p.attachments.push({ id: '', name: '連結C', url: 'https://example.com/c', at: '', by: '' }, { id: '', name: '連結D', url: 'https://example.com/d', at: '', by: '' });
  openLinks(id);
  const rows = [...document.querySelectorAll('#link-atts .rc-att')];
  const cBtn = rows.find(r => r.innerText.includes('連結C')).querySelector('.rc-att-delete');
  // 同事的更新：整筆換成新物件，而且 C、D 順序對調
  const i = PAYABLES.findIndex(x => x.id === id);
  const fresh = JSON.parse(JSON.stringify(PAYABLES[i]));
  const ci = fresh.attachments.findIndex(a => a.name === '連結C'), di = fresh.attachments.findIndex(a => a.name === '連結D');
  [fresh.attachments[ci], fresh.attachments[di]] = [fresh.attachments[di], fresh.attachments[ci]];
  PAYABLES[i] = fresh;
  cBtn.click();
  await new Promise(r => setTimeout(r, 300));
  const names = PAYABLES.find(x => x.id === id).attachments.map(a => a.name);
  const shown = document.getElementById('link-atts').innerText;
  closeModal('modal-links');
  return { names, cGone: !names.includes('連結C'), dKept: names.includes('連結D'), shownC: shown.includes('連結C'), targetFresh: pyLinkTarget === PAYABLES.find(x => x.id === id) };
}, pid);
check('「設定附件連結」開著時整筆被換掉、順序也變：按 C 只刪 C（D 還在），視窗跟著換成最新那筆', stale2.cGone && stale2.dKept && !stale2.shownC && stale2.targetFresh, stale2);

check('「設定附件連結」刪掉發票連結指向的單據：欄位改成下一個單據，按儲存不會寫回舊網址', linkModal.field !== 'https://example.com/a' && linkModal.saved !== 'https://example.com/a', linkModal);

await page.evaluate(() => closeModal('modal-attachments'));
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
