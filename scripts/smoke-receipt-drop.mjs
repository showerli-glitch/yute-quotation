// 電腦版單據拖拉框 (claude/desktop-receipt-drop)：廠商請款申請、設定附件連結、單據視窗都有一個虛線框，
// 照片／PDF 拖進去或點框選檔案就上傳到本人的單據資料夾。還沒連線雲端硬碟時，拖進去的檔案先留在框裡，按一下框才連線並上傳。
// Mock cloud and mock Drive only; never touches production.
//
// Setup (outside the repo):  mkdir /tmp/ops-smoke && cd /tmp/ops-smoke && npm i playwright-core
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-receipt-drop.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady, waitSynced, clearToasts, nav } = H;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SHOWER_FOLDER = '1DqA3iYqYfR2fH69RTLm6IolCSD_ZESMu';
const img = name => ({ name, type: 'image/png', b64: PNG });

H.setScenario('desktop-drop(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T10:00:00+08:00') });
const page = await openApp(ctx);
let promptText = 'https://drive.google.com/file/d/link1/view';
page.on('dialog', d => { if (d.type() === 'prompt') d.accept(promptText); else d.accept(); });

// Fires dragover + drop with real File objects on the element (or the page body).
const drop = (sel, files) => page.evaluate(({ sel, files }) => {
  const el = document.querySelector(sel);
  const dt = new DataTransfer();
  files.forEach(f => dt.items.add(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: f.type })));
  const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt });
  el.dispatchEvent(over);
  const overClass = el.classList.contains('rc-drop-over');
  const effect = dt.dropEffect;
  const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
  el.dispatchEvent(ev);
  return { prevented: ev.defaultPrevented, overPrevented: over.defaultPrevented, overClass, effect };
}, { sel, files });
const idle = async () => { await page.waitForFunction(() => !receiptBusy, null, { timeout: 15000 }); await page.waitForTimeout(150); };
const zoneText = sel => page.evaluate(sel => document.querySelector(sel)?.innerText.replace(/\s+/g, ' ').trim(), sel);

// ── 廠商請款申請 ──
await nav(page, 'payreq');
await page.evaluate(() => openPayreqModal());
const Z = '#modal-payreq .rc-drop';
const look = await page.evaluate(Z => { const z = document.querySelector(Z); const cs = getComputedStyle(z); return { text: z.innerText, dashed: cs.borderTopStyle, visible: z.getBoundingClientRect().height > 30, link: !!document.querySelector('#modal-payreq .rc-drop-row button') }; }, Z);
check('請款視窗有虛線拖拉框（單據樣式表已載入）和「貼連結」', look.visible && look.dashed === 'dashed' && look.text.includes('把照片或 PDF 拖到這裡') && look.link, look);

await clearToasts(page);
const d1 = await drop(Z, [img('a.png'), img('b.png')]);
await page.waitForTimeout(200);
check('還沒連線雲端硬碟就拖兩張：拖到框上會亮起，檔案先留在框裡、沒有上傳', d1.prevented && d1.overClass && H.state.driveFiles.length === 0 && (await zoneText(Z)).includes('已收到 2 個檔案') && (await page.evaluate(() => window.__toasts.join('|'))).includes('請按框框連線雲端硬碟'), { d1, text: await zoneText(Z) });

await page.click(Z);
await page.waitForFunction(() => receiptPending.payreqDesk.length === 2, null, { timeout: 15000 });
await idle();
const up = H.state.driveFiles;
check('按一下框：連線後自動上傳那兩張（存本人資料夾、檔名帶時間）', up.length === 2 && up.every(f => f.parents.join() === SHOWER_FOLDER && /^20261130_\d{6}_[ab]\.jpg$/.test(f.name)) && (await zoneText(Z)).includes('把照片或 PDF 拖到這裡'), up.map(f => f.name));
check('框上方列出 2 個「送出後附上」，可以按 ✕ 拿掉', await (async () => {
  const n = await page.locator('#pr-atts .rc-att').count();
  const tag = await page.evaluate(() => document.getElementById('pr-atts').innerText);
  await page.locator('#pr-atts .rc-att button').first().click();
  return n === 2 && tag.includes('送出後附上') && (await page.locator('#pr-atts .rc-att').count()) === 1;
})());

await clearToasts(page);
await drop(Z, [{ name: 'notes.txt', type: 'text/plain', b64: btoa('hi') }]);
check('拖進不是照片或 PDF 的檔案：擋下、不上傳', (await page.evaluate(() => window.__toasts.at(-1))) === '只能上傳照片或 PDF' && H.state.driveFiles.length === 2);

await drop(Z, [{ name: 'quote.pdf', type: 'application/pdf', b64: btoa('%PDF-1.4 test') }]);
await idle();
check('已連線時拖 PDF：馬上上傳（不壓縮、保留 .pdf）', H.state.driveFiles.length === 3 && /_quote\.pdf$/.test(H.state.driveFiles[2].name) && (await page.locator('#pr-atts .rc-att').count()) === 2);

await page.click('#modal-payreq .rc-drop-row button');
check('貼連結也加進待附單據', (await page.evaluate(() => receiptPending.payreqDesk.map(a => a.url))).includes('https://drive.google.com/file/d/link1/view'));

const outside = await drop('#modal-payreq .modal-title', [img('miss.png')]);
await page.waitForTimeout(200);
check('拖到框外：不會開啟照片蓋掉表單，也不上傳', outside.prevented && H.state.driveFiles.length === 3 && (await page.evaluate(() => document.getElementById('modal-payreq').classList.contains('open'))));

const vendor = await page.evaluate(() => VENDORS[0]);
await page.fill('#pr-vendor', vendor.name);
await page.fill('#pr-amount', '19,176');
await page.fill('#pr-summary', '拖拉單據測試');
await page.fill('#pr-date', '2026-12-10');
await page.click('#pr-submit-btn');
const created = await page.evaluate(() => PAYABLES.find(p => p.summary === '拖拉單據測試'));
check('送出：3 個單據寫進這筆，請款單連結自動填第一個，表單待附清空', created && created.attachments.length === 3 && created.invoiceLink === created.attachments[0].url && /_b\.jpg$/.test(created.attachments[0].name) && (await page.evaluate(() => receiptPending.payreqDesk.length)) === 0, created);
await page.waitForTimeout(300);
check('廠商請款申請的待審核列表出現「單據（3）」按鈕', await page.evaluate(id => [...document.querySelectorAll('#payreq-pending-tbody button')].some(b => b.textContent === '單據（3）' && (b.getAttribute('onclick') || '').includes(`receiptOpenAttachModal('PAYABLES',${id})`)), created.id));

// 編輯：保留連結、看得到已附的、可再拖新的
await page.evaluate(id => { const r = PAYABLES.find(p => p.id === id); r.invoiceLink = 'https://drive.google.com/file/d/manual/view'; r.receiptLink = 'https://drive.google.com/file/d/inv/view'; openEditPayreqModal(id); }, created.id);
check('編輯視窗列出已附的 3 個（標示「已附」、不能刪）', await page.evaluate(() => { const rows = [...document.querySelectorAll('#pr-atts .rc-att')]; return rows.length === 3 && rows.every(r => r.innerText.includes('已附') && !r.querySelector('button')); }));
await drop(Z, [img('c.png')]);
await idle();
await page.waitForFunction(() => !payreqSubmitting, null, { timeout: 5000 }); // 上一筆送出後有 1.5 秒防連點
await page.click('#pr-submit-btn');
const edited = await page.evaluate(id => PAYABLES.find(p => p.id === id), created.id);
check('編輯後送出：多一張變 4 張，原本的請款單連結和發票連結都沒被清掉', edited.attachments.length === 4 && edited.invoiceLink === 'https://drive.google.com/file/d/manual/view' && edited.receiptLink === 'https://drive.google.com/file/d/inv/view', edited);

// ── 應付帳款「設定附件連結」 ──
await nav(page, 'payable');
const pid = await page.evaluate(() => { const id = pyNextId++; PAYABLES.push({ id, case: '', caseName: '', vendor: '宏冠測試', summary: '玻璃', amount: 1000, wantDate: '2026-12-01', status: 'approved', person: '李鎮宇', invoice: '有', receipt: '有', invoiceLink: '', receiptLink: '', bank: '', transferDate: '', doneDate: '' }); renderPayable(); return id; });
await page.evaluate(id => openLinks(id), pid);
const L = '#modal-links .rc-drop';
check('設定附件連結：有「單據」區塊（還沒有單據）和拖拉框', await page.evaluate(L => document.getElementById('link-atts').innerText.includes('還沒有單據') && !!document.querySelector(L), L));
await drop(L, [img('glass.png')]);
await idle();
const linked = await page.evaluate(id => ({ row: PAYABLES.find(p => p.id === id), input: document.getElementById('link-invoice').value, list: document.querySelectorAll('#link-atts .rc-att').length }), pid);
check('拖進來：直接附在這筆、列在視窗裡，空白的請款單連結自動帶入', linked.row.attachments?.length === 1 && linked.row.invoiceLink === linked.row.attachments[0].url && linked.input === linked.row.invoiceLink && linked.list === 1, linked);
await page.click('#modal-links button[onclick="saveLinks()"]');
check('按儲存連結不會把自動帶入的連結清掉', await page.evaluate(id => { const r = PAYABLES.find(p => p.id === id); return r.invoiceLink === r.attachments[0].url; }, pid));
check('應付帳款列出現「單據（1）」', await page.evaluate(id => [...document.querySelectorAll('#py-tbody button')].some(b => b.textContent === '單據（1）' && (b.getAttribute('onclick') || '').includes(`'PAYABLES',${id}`)), pid));

// 拖進去還沒上傳，就換開另一筆 → 不會傳到另一筆
await page.evaluate(() => { receiptToken = ''; });
await page.evaluate(id => openLinks(id), pid);
await drop(L, [img('wait.png')]);
check('未連線時拖進設定附件連結：先留在框裡', (await zoneText(L)).includes('已收到 1 個檔案'));
await page.evaluate(() => closeModal('modal-links'));
await page.evaluate(id => openLinks(id), created.id);
check('關掉再開另一筆：留著的檔案被清掉，不會附錯筆', (await zoneText(L)).includes('把照片或 PDF 拖到這裡') && (await page.evaluate(() => receiptQueued)) === null);
await page.evaluate(() => closeModal('modal-links'));

// ── 單據視窗（費用列的「單據」） ──
const eid = await page.evaluate(() => { const id = Math.max(0, ...EXPENSES.map(e => Number(e.id) || 0)) + 1; EXPENSES.push({ id, person: 'shower', date: '2026-11-28', month: '2026-11', item: '拖拉費用測試', amount: 500, category: '辦公用品', receipt: '收據', caseKey: '固定開銷', status: 'pending', note: '' }); return id; });
await page.evaluate(id => receiptOpenAttachModal('EXPENSES', id), eid);
check('單據視窗：電腦版看得到拖拉框', await page.evaluate(() => { const w = document.getElementById('rc-modal-drop'); return !w.hidden && w.getBoundingClientRect().height > 30; }));
await drop('#rc-modal-drop .rc-drop', [img('d.png')]);
await page.click('#rc-modal-drop .rc-drop');
await page.waitForFunction(id => (EXPENSES.find(e => e.id === id).attachments || []).length === 1, eid, { timeout: 15000 });
await idle();
check('單據視窗：拖進去、按框連線後附到這筆費用並列出', (await page.locator('#rc-modal-list a').count()) === 1);
await page.evaluate(() => closeModal('modal-attachments'));

// 問題回報的截圖拖拉框照常可用（全頁的防誤拖不能擋到它）
const fbReady = await page.evaluate(() => { initFeedbackScreenshotInput(); return !!document.getElementById('tf-shot-drop'); });
const fb = fbReady ? await drop('#tf-shot-drop', [img('shot.png')]) : null;
check('問題回報的截圖拖拉框照常可放（它自己的處理先跑、不被全頁防誤拖改掉）', !!fb && fb.overPrevented && fb.prevented && !fb.overClass, fb);

await waitSynced(page);
await page.reload({ waitUntil: 'load' }); await waitReady(page);
check('重新載入後單據仍在（雲端同步）', await page.evaluate(({ a, b }) => PAYABLES.find(p => p.id === a)?.attachments?.length === 4 && PAYABLES.find(p => p.id === b)?.attachments?.length === 1, { a: created.id, b: pid }));
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
