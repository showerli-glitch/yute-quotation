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

// 營業稅
const vat = await page.evaluate(() => {
  RECEIVABLES.push({ id: rvNextId++, case: 'YT-QA-2026-070', item: 'QA九月', invoiceAmt: 1050000, invoiceDate: '2026-09-05', receivableAmt: 1050000, status: 'pending' });
  RECEIVABLES.push({ id: rvNextId++, case: 'YT-QA-2026-070', item: 'QA十一月', invoiceAmt: 210000, invoiceDate: '2026-11-05', receivableAmt: 210000, status: 'pending' });
  const before = cashVatRows('2026-11-30').map(r => [r.period, Math.round(r.owed)]);
  TAX_LIABILITIES.push({ id: 'qa-vat-1', taxType: '營業稅', period: '2026-09~10', amount: 10000, status: 'paid' });
  const after = cashVatRows('2026-11-30').map(r => [r.period, Math.round(r.owed), Math.round(r.reserve)]);
  return { before, after };
});
const sepBefore = vat.before.find(r => r[0] === '2026-09~10');
const novAfter = vat.after.find(r => r[0] === '2026-11~12');
check('還沒登錄繳納的期別：照預留（9–10 月含 QA 發票 105 萬 → 至少 25,000）', !!sepBefore && sepBefore[1] >= 25000, vat.before);
check('登錄繳納 10,000 後：9–10 月不再列「還要繳」（以前會剩預留−已繳）；11–12 月照預留', !vat.after.some(r => r[0] === '2026-09~10') && !!novAfter && novAfter[1] === novAfter[2] && novAfter[1] >= 5000, vat.after);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
