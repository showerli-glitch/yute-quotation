// 淨利潤儀表：公司開銷與彭／連薪資扣抵的月份最多只算到當月（claude/profitshare-month-cap，2026-12-12）。
// 起因：預付「法律顧問費攤提」把 2027-01～2029-06 都建成開銷月份，儀表顯示「2026-04 ～ 2029-06」「39 個月公司開銷」，
// 還沒發生的攤提也被扣在這次分潤裡。Mock cloud only; never touches production.
//
// Setup (outside the repo):  mkdir /tmp/ops-smoke && cd /tmp/ops-smoke && npm i playwright-core
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-profitshare-month-cap.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp } = H;

// 在目前資料加上之後月份的攤提（跟正式資料的法律顧問費攤提同樣型態），回傳加之前／之後的結果。
const probe = page => page.evaluate(() => {
  const pick = () => { const d = psComputeData(); return { claim: d.claimMonths, months: d.ohMonths.filter(m => !m.historicalCaseCode).map(m => m.month), oh: Math.round(d.overheadTotal), net: Math.round(d.grandNet), rows: d.rows.map(r => ({ p: r.person, net: Math.round(r.net), salary: r.salary, note: r.note })) }; };
  const before = pick();
  const added = ['2027-01', '2027-03', '2029-06'];
  added.forEach(m => {
    if (!OVERHEAD[m]) OVERHEAD[m] = { fixed: OH_FIXED_CONFIG.map(() => 0), fixedNotes: OH_FIXED_CONFIG.map(() => ''), variable: [] };
    OVERHEAD[m].variable.push({ id: 990000 + Number(m.replace('-', '')), name: 'QA 攤提', amount: 2778, sourceType: 'prepaid_amortization' });
  });
  const after = pick();
  const available = psAvailableOverheadMonths();
  renderProfitShare();
  const html = document.getElementById('ps-container').innerHTML;
  mobileOpenProfitShare();
  const sub = [...document.querySelectorAll('#page-mprofitshare *')].map(e => e.childElementCount ? '' : e.textContent).find(t => /公司開銷 \d+ 個月/.test(t)) || '';
  return { now: currentMonthKey(), before, after, available, htmlHas2029: html.includes('2029'), sub };
});

H.setScenario('2026-12(shower)');
let ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-11T15:50:00+08:00') });
let page = await openApp(ctx);
let r = await probe(page);
check('可選的開銷月份最多到當月 2026-12', r.now === '2026-12' && r.available.length > 0 && r.available.every(m => m <= '2026-12'), r.available);
check('之後月份（2027-01、2027-03、2029-06）的攤提不算進這次的公司開銷，合計淨利不變', r.after.oh === r.before.oh && r.after.net === r.before.net && r.after.months.every(m => m <= '2026-12'), { before: r.before.oh, after: r.after.oh, months: r.after.months });
check('月份範圍字樣不會出現 2027 以後', !/20(2[7-9])/.test(r.after.claim) && !r.htmlHas2029, r.after.claim);
check('彭／連的薪資扣抵與備註月份不受影響、不寫到 2029', r.after.rows.filter(x => x.p === 'peng' || x.p === 'lien').every((x, i) => x.salary === r.before.rows.find(y => y.p === x.p).salary && !/2029/.test(x.note)), r.after.rows);
check('手機淨利潤摘要的「公司開銷 N 個月」只數到當月', r.sub.includes(`公司開銷 ${r.after.months.length} 個月`), { sub: r.sub, months: r.after.months.length });
await ctx.close();

// 時間到了 2027-03：2027-01、2027-03 的攤提才算進來，2029-06 仍然不算。
H.setScenario('2027-03(shower)');
ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2027-03-15T10:00:00+08:00') });
page = await openApp(ctx);
r = await probe(page);
const has = m => r.after.months.includes(m);
check('到了 2027-03：2027-01、2027-03 的攤提算進來（各 2,778），2029-06 不算', r.now === '2027-03' && has('2027-01') && has('2027-03') && !has('2029-06') && r.after.oh - r.before.oh === 2778 * 2, { diff: r.after.oh - r.before.oh, months: r.after.months.slice(-4) });
await ctx.close();

// 這個月結算（鎖到 2026-12）之後，下個月（2027-01）再看：從 2027-01 起算。
H.setScenario('2027-01 after 2026-12 settlement(shower)');
ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2027-01-12T10:00:00+08:00') });
page = await openApp(ctx);
const next = await page.evaluate(() => {
  if (!OVERHEAD['2027-01']) OVERHEAD['2027-01'] = { fixed: OH_FIXED_CONFIG.map(() => 0), fixedNotes: OH_FIXED_CONFIG.map(() => ''), variable: [] };
  ['2027-02', '2029-06'].forEach(m => { if (!OVERHEAD[m]) OVERHEAD[m] = { fixed: OH_FIXED_CONFIG.map(() => 0), fixedNotes: OH_FIXED_CONFIG.map(() => ''), variable: [{ id: 990100 + Number(m.slice(5)), name: 'QA 攤提', amount: 2778 }] }; });
  const months = [];
  for (let m = '2026-01'; m <= '2026-12'; m = `${m.slice(0, 4)}-${String(Number(m.slice(5)) + 1).padStart(2, '0')}`) months.push(m);
  PROFIT_SETTLEMENTS.push({ id: 'qa-2026-12', ohMonths: months.map(month => ({ month })) });
  const d = psComputeData();
  return { cutoff: psSettlementCutoffMonth(), available: psAvailableOverheadMonths(), claim: d.claimMonths };
});
check('這個月結算鎖到 2026-12，下個月看：從 2027-01 起算，只到當月 2027-01', next.cutoff === '2026-12' && JSON.stringify(next.available) === JSON.stringify(['2027-01']) && next.claim === '2027-01', next);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
