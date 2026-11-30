// 資金試算：還沒發的薪資、還沒付的費用墊支 (claude/cash-payroll-expense)。
// 公司每月 5 號付上個月薪水、每月 10 號付上個月的費用墊支；薪資單和費用申請沒有「已付」狀態，照日期判斷。
// 薪資：發薪日還沒到的月份，有薪資單照實領、沒有的照上個月預估；彭、連、李鎮宇不算。
// 費用：已核准且付款日還沒到的＋待審核的；李鎮宇自己的不扣。
// Mock cloud only; never touches production.
//
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-cash-payroll-expense.mjs <label> <rootDir> <port> <out.json>
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp } = H;

H.setScenario('A-owner(shower)');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-11-30T15:00:00+08:00') });
const page = await openApp(ctx);
page.on('dialog', d => d.accept());

const res = await page.evaluate(() => {
  const net = { baseSalary: 40000, laborInsurance: 1000, healthInsurance: 500 };
  // QA 員工：10 月有薪資單、11 月還沒建；QA 員工乙：11 月已經建好
  PAYROLL.push({ person: 'qa_a', month: '2026-10', ...net, yearEndBonus: 0 });
  PAYROLL.push({ person: 'qa_b', month: '2026-10', baseSalary: 30000 });
  PAYROLL.push({ person: 'qa_b', month: '2026-11', baseSalary: 31000, overtimePay: 2000 });
  PAYROLL.push({ person: 'peng', month: '2026-10', baseSalary: 35000 });
  const mk = (id, person, personName, month, amount, status) => ({ id, person, personName, month, date: `${month}-15`, caseKey: '固定開銷', caseName: '固定開銷', item: 'QA', amount, status, category: '雜支' });
  EXPENSES.push(mk(990001, 'qa_a', 'QA員工', '2026-11', 1200, 'approved'));   // 12/10 才付 → 算
  EXPENSES.push(mk(990002, 'qa_a', 'QA員工', '2026-10', 800, 'approved'));    // 11/10 已付 → 不算
  EXPENSES.push(mk(990003, 'lien', '連星羽', '2026-11', 500, 'pending'));     // 待審核 → 算
  EXPENSES.push(mk(990004, 'shower', '李鎮宇', '2026-11', 9000, 'approved')); // 自己的 → 不扣
  const pay = d => cashPayrollDue(d).filter(w => w.person.startsWith('qa_')).map(w => [w.person, w.month, w.amount, w.estimated]);
  const exp = d => { const r = cashExpenseDue(d); return { rows: r.rows.filter(e => e.id >= 990000).map(e => e.id), own: r.own.filter(e => e.id >= 990000).map(e => e.id) }; };
  const r = cashCompute();
  const wl = r.lines.find(l => l.label.startsWith('還沒發的薪資'));
  const el = r.lines.find(l => l.label.startsWith('還沒付的費用墊支'));
  return { nov30: pay('2026-11-30'), dec06: pay('2026-12-06'), dec03: pay('2026-12-03'), pengIn: cashPayrollDue('2026-11-30').some(w => w.person === 'peng'),
    expNov30: exp('2026-11-30'), expDec11: exp('2026-12-11'), wl: wl && { amount: wl.amount, detail: wl.detail }, el: el && { amount: el.amount, detail: el.detail },
    wlSum: cashPayrollDue('2026-11-30').reduce((s, w) => s + w.amount, 0), elSum: cashExpenseDue('2026-11-30').rows.reduce((s, e) => s + (Number(e.amount) || 0), 0) };
});
check('11/30：11 月薪資還沒發（12/5 發）。乙有薪資單照實領 33,000；甲還沒建，照 10 月預估 38,500', JSON.stringify(res.nov30) === JSON.stringify([['qa_a', '2026-11', 38500, true], ['qa_b', '2026-11', 33000, false]]), res.nov30);
check('彭、連的薪資不算（從分潤扣）', !res.pengIn);
check('12/3：11 月（12/5 發）和 12 月都還沒發；12/6：11 月已發，只剩 12 月', res.dec03.filter(x => x[1] === '2026-11').length === 2 && res.dec03.filter(x => x[1] === '2026-12').length === 2 && res.dec06.every(x => x[1] === '2026-12') && res.dec06.length === 2, { dec03: res.dec03, dec06: res.dec06 });
check('費用墊支 11/30：11 月已核准（12/10 付）和待審核的算，10 月的（11/10 已付）不算，李鎮宇自己的不扣', JSON.stringify(res.expNov30.rows) === '[990001,990003]' && JSON.stringify(res.expNov30.own) === '[990004]', res.expNov30);
check('12/11：11 月已核准的已經付了，待審核的還在', JSON.stringify(res.expDec11.rows) === '[990003]', res.expDec11);
check('資金試算多兩行：還沒發的薪資、還沒付的費用墊支，金額等於上面加總，說明寫付款日和李鎮宇自己的不扣', !!res.wl && res.wl.amount === Math.round(res.wlSum) && res.wl.detail.includes('每月 5 號') && !!res.el && res.el.amount === Math.round(res.elSum) && res.el.detail.includes('每月 10 號') && res.el.detail.includes('李鎮宇自己的') && res.el.detail.includes('連星羽（待審核） $500'), { wl: res.wl, el: res.el });
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
