// 種子資料不再把改過的帳加回來＋已繳營業稅期別不再預留 (claude/seed-and-vat-fixes)。
// 1. ensureCodexSeedData 每次開頁都跑：以前用「個案＋日期＋金額…」比對種子，原始列改過（入帳、改日期）就對不上，
//    會再加一筆（正式資料的上洋鶯歌 #3721–3724、上洋嘉義 #2839）。現在同 id、同個案的原始列還在就不補。
// 2. 資金試算的預留營業稅：登錄過繳納的期別算已繳清（實繳＝銷項−進項），不再拿「預留−已繳」的差額當成還要繳。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-seed-and-vat.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady, waitSynced } = H;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T15:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());

const counts = () => page.evaluate(() => ({
  jiayi: RECEIVABLES.filter(r => r.case === 'YT-UPY-2025-001' && r.item === '保固保留款').map(r => r.id),
  ying: PAYABLES.filter(p => p.case === 'YT-UPY-2025-002' && p.vendor === '新財圓' && p.summary === '垃圾車及水泥').map(p => `${p.id}:${p.doneDate}`),
  yingAll: PAYABLES.filter(p => p.case === 'YT-UPY-2025-002').length,
  rvAll: RECEIVABLES.length, pyAll: PAYABLES.length,
}));
const c0 = await counts();
check('種子資料已在：上洋嘉義保固款 #12、上洋鶯歌新財圓垃圾車及水泥 #21 各一筆', JSON.stringify(c0.jiayi) === '[12]' && c0.ying.length === 1 && c0.ying[0].startsWith('21:'), c0);

// 跟正式資料一樣：保固款入帳、改掉種子裡打錯的年份
await page.evaluate(() => {
  const r = RECEIVABLES.find(x => x.id === 12);
  Object.assign(r, { collectAmt: 449990, collectDate: '2026-09-24', invoiceDate: '2026-08-07', invoiceNo: 'DR21779605', receivableAmt: 450000, status: 'collected', bank: '國泰' });
  const p = PAYABLES.find(x => x.id === 21);
  Object.assign(p, { doneDate: '2025-12-30', wantDate: '2025-12-30' });
  saveData();
});
await waitSynced(page);
for (let i = 0; i < 2; i++) { await page.reload({ waitUntil: 'load' }); await waitReady(page); }
const c1 = await counts();
check('改過的原始列重新開頁兩次：不會再多出一筆保固款或垃圾車及水泥', JSON.stringify(c1.jiayi) === '[12]' && JSON.stringify(c1.ying) === '["21:2025-12-30"]' && c1.yingAll === c0.yingAll && c1.rvAll === c0.rvAll && c1.pyAll === c0.pyAll, { c0, c1 });

// 直接再跑一次種子補齊（正式環境在開頁時、雲端資料蓋過來之前跑；有存檔就會一起寫回雲端）
await page.evaluate(() => ensureCodexSeedData());
const c2 = await counts();
check('直接再跑種子補齊：改過的原始列還在，就不再加一筆（以前會加回 #2839、#3721 這種重複帳）', JSON.stringify(c2.jiayi) === '[12]' && JSON.stringify(c2.ying) === '["21:2025-12-30"]' && c2.rvAll === c0.rvAll && c2.pyAll === c0.pyAll, { c0, c2 });

// 種子不再強制蓋掉已經改過的個案、應收：刪掉的固定稅額、改過的合約金額／狀態、填好的保固款發票日期都要留著
const kept = await page.evaluate(() => {
  const uni = CASES.find(c => c.code === 'YT-UNI-2026-001');
  const jia = CASES.find(c => c.code === 'YT-UPY-2025-001');
  const rv11 = RECEIVABLES.find(r => r.id === 11);
  if (!uni || !rv11) return { missing: true };
  delete uni.taxCostOverride; uni.amount = 3100000; uni.status = '完工'; uni.profitSplit = '三人';
  jia.retentionDue = '2027-01-31';
  rv11.invoiceDate = '2026-11-28'; rv11.invoiceNo = 'QA00000001';
  delete uni.reconciliationNote;
  ensureCodexSeedData();
  return { tax: uni.taxCostOverride, amount: uni.amount, status: uni.status, note: !!uni.reconciliationNote, due: jia.retentionDue, inv: [rv11.invoiceDate, rv11.invoiceNo, rv11.invoiceAmt] };
});
check('再跑種子：UNI 刪掉的固定稅額不會回來、改過的合約金額和狀態保留；空白欄位（備註）才補；保固款填好的發票日期、號碼和嘉義保固到期日保留', !kept.missing && kept.tax === undefined && kept.amount === 3100000 && kept.status === '完工' && kept.note === true && kept.due === '2027-01-31' && JSON.stringify(kept.inv) === JSON.stringify(['2026-11-28', 'QA00000001', 564000]), kept);

// 營業稅
const vat = await page.evaluate(() => {
  RECEIVABLES.push({ id: rvNextId++, case: 'YT-QA-2026-070', item: 'QA九月', invoiceAmt: 1050000, invoiceDate: '2026-09-05', receivableAmt: 1050000, status: 'pending' });
  RECEIVABLES.push({ id: rvNextId++, case: 'YT-QA-2026-070', item: 'QA十一月', invoiceAmt: 210000, invoiceDate: '2026-11-05', receivableAmt: 210000, status: 'pending' });
  const before = cashVatRows('2026-11-10').map(r => [r.period, Math.round(r.owed)]);
  const lateNoRecord = cashVatRows('2026-11-30').some(r => r.period === '2026-09~10');
  TAX_LIABILITIES.push({ id: 'qa-vat-1', taxType: '營業稅', period: '2026-09~10', amount: 10000, status: 'paid' });
  const after = cashVatRows('2026-11-10').map(r => [r.period, Math.round(r.owed), Math.round(r.reserve)]);
  return { before, after, lateNoRecord };
});
const sepBefore = vat.before.find(r => r[0] === '2026-09~10');
const novAfter = vat.after.find(r => r[0] === '2026-11~12');
check('還沒到申報期限（11/10 看 9–10 月，11/15 申報）的期別照預留：含 QA 發票 105 萬 → 至少 25,000；已過期限的 5–6 月不列', !!sepBefore && sepBefore[1] >= 25000 && !vat.before.some(r => r[0] === '2026-05~06'), vat.before);
check('過了申報期限又沒有繳納紀錄（11/30 看 9–10 月）：當作進項比銷項多、不用繳，不再預留', vat.lateNoRecord === false, vat.lateNoRecord);
check('登錄繳納 10,000 後：9–10 月不再列「還要繳」（以前會剩預留−已繳）；11–12 月照預留', !vat.after.some(r => r[0] === '2026-09~10') && !!novAfter && novAfter[1] === novAfter[2] && novAfter[1] >= 5000, vat.after);

// 營所稅：今年全部發票（含稅）× 稅率 − 今年已繳；1–5 月還會算前一年
const it = await page.evaluate(() => {
  const inv = y => RECEIVABLES.filter(r => Number(r.invoiceAmt || 0) !== 0 && String(r.invoiceDate || '').startsWith(`${y}-`)).reduce((s, r) => s + Number(r.invoiceAmt), 0);
  const paidOf = y => TAX_LIABILITIES.filter(r => r.taxType === '營所稅' && r.status === 'paid' && String(r.period || '').startsWith(y)).reduce((s, r) => s + Number(r.amount), 0);
  const a = cashIncomeTax('2026-11-30');
  TAX_LIABILITIES.push({ id: 'qa-it-1', taxType: '營所稅', period: '2026', amount: 50000, status: 'paid' });
  const b = cashIncomeTax('2026-11-30');
  const may = cashIncomeTax('2027-03-01');
  TAX_LIABILITIES.splice(TAX_LIABILITIES.findIndex(r => r.id === 'qa-it-1'), 1);
  return { a: a.formal, expA: Math.max(0, inv('2026') * PS_TAX_RATE - paidOf('2026')), b: b.formal, years: a.rows.map(r => r.year), mayYears: may.rows.map(r => r.year), rate: PS_TAX_RATE };
});
check('營所稅＝今年發票（含稅）× 3% − 今年已繳；登錄暫繳 5 萬就少 5 萬；1–5 月也算前一年', Math.abs(it.a - it.expA) < 1 && it.rate === 0.03 && (it.a < 50000 ? it.b === 0 : Math.abs(it.a - it.b - 50000) < 1) && JSON.stringify(it.years) === '["2026"]' && JSON.stringify(it.mayYears) === '["2026","2027"]', it);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
