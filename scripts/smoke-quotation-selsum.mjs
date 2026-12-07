// Quotation selection sum (claude/quotation-selection-sum): click a 複價 to add/remove it, drag across 複價 to select
// a run, Shift+click for a range; the total sits in a bar fixed to the bottom of the window; rows marked 已審閱 still
// turn yellow when selected. Mock Google/Firebase only; never touches production or the real Drive.
//
// Setup (outside the repo):  mkdir /tmp/ops-smoke && cd /tmp/ops-smoke && npm i playwright-core
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-quotation-selsum.mjs <label> <rootDir> <port> <out.json> [screenshot.png]
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson, shot] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext } = H;
const ORIGIN = `http://127.0.0.1:${portArg}`;

H.setScenario('Q-selsum');
const ctx = await newContext('shower.li@yutesign.com', { fixedTime: new Date('2026-12-07T10:00:00+08:00') });
await ctx.addInitScript(() => {
  try { if (!localStorage.getItem('yutesign_session')) localStorage.setItem('yutesign_session', JSON.stringify({ email: 'shower.li@yutesign.com', loginTime: Date.now() })); } catch (e) {}
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('dialog', d => d.accept());
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
await page.waitForFunction(() => typeof renderQuote === 'function' && document.getElementById('mainApp')?.style.display !== 'none', null, { timeout: 15000 });
await page.waitForTimeout(400);

await page.evaluate(() => {
  quoteItems.length = 0;
  dbItems.slice(0, 30).forEach(it => addItem(it));
  renderQuote();
});
const state = () => page.evaluate(() => {
  const rows = [...document.querySelectorAll('.quote-row[data-id]')];
  const bar = document.getElementById('qssBar');
  const expect = quoteItems.filter(i => selectedRowIds.has(i.id)).reduce((s, i) => s + i.qty * i.price, 0);
  return {
    ids: rows.map(r => +r.dataset.id),
    selected: [...selectedRowIds],
    yellow: rows.filter(r => ['rgb(255, 224, 130)', 'rgb(255, 213, 79)'].includes(getComputedStyle(r).backgroundColor)).map(r => +r.dataset.id),
    barShown: getComputedStyle(bar).display !== 'none',
    barRect: bar.getBoundingClientRect().toJSON(),
    sumText: document.getElementById('qssSum').textContent,
    countText: document.getElementById('qssCount').textContent,
    expect: '$' + Math.round(expect).toLocaleString(),
    oldBlock: getComputedStyle(document.getElementById('selectionSumBlock')).display,
  };
});
const amt = i => page.locator('.quote-row[data-id] .row-amount').nth(i);

let s = await state();
check('沒選時下方加總列不顯示', !s.barShown && s.selected.length === 0, s);

await amt(0).click();
await amt(2).click();
await amt(4).click();
s = await state();
check('不按任何鍵，連續點三個複價可以跳著選', JSON.stringify(s.selected.sort()) === JSON.stringify([s.ids[0], s.ids[2], s.ids[4]].sort()), s);
check('選到的列都變黃色', s.yellow.length === 3 && s.selected.every(id => s.yellow.includes(id)), s);
check('下方加總列顯示且金額正確', s.barShown && s.sumText === s.expect && s.countText === '已選 3 項', s);
check('舊的「選取加總」方塊不再出現', s.oldBlock === 'none', s);

await amt(2).click();
s = await state();
check('再點一次已選的複價會取消', s.selected.length === 2 && !s.selected.includes(s.ids[2]) && s.sumText === s.expect, s);

// 捲到頁面最上面、最下面，加總列都固定在視窗底部
await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.panel-right').scrollTop = 0; });
const top = (await state()).barRect;
await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); const p = document.querySelector('.panel-right'); p.scrollTop = p.scrollHeight; });
const bottom = (await state()).barRect;
const lastVisible = await page.evaluate(() => {
  const p = document.querySelector('.panel-right'); p.scrollTop = p.scrollHeight;
  const rows = [...document.querySelectorAll('.quote-row[data-id]')];
  return rows[rows.length - 1].getBoundingClientRect().bottom <= document.getElementById('qssBar').getBoundingClientRect().top + 1;
});
check('捲到最底時，最後一列不會被加總列蓋住', lastVisible);
check('捲到最上或最下，加總列都固定在視窗底部看得到', top.bottom <= 900 && top.bottom > 800 && Math.abs(top.top - bottom.top) < 1, { top, bottom });

// 拖曳框選：從第 6 列拖到第 10 列
await page.evaluate(() => { document.getElementById('qssClear').click(); });
await amt(5).scrollIntoViewIfNeeded();
const b5 = await amt(5).boundingBox();
const b9 = await amt(9).boundingBox();
await page.mouse.move(b5.x + b5.width / 2, b5.y + b5.height / 2);
await page.mouse.down();
await page.mouse.move(b9.x + b9.width / 2, b9.y + b9.height / 2, { steps: 8 });
await page.mouse.up();
s = await state();
check('拖曳框選第 6～10 列，正好選到 5 列', JSON.stringify(s.selected.sort()) === JSON.stringify(s.ids.slice(5, 10).sort()) && s.countText === '已選 5 項' && s.sumText === s.expect, s);

// 框選後再點別的列，是加上去（跳著選），不是取代
await amt(0).click();
s = await state();
check('框選後再點別列會加進去', s.selected.length === 6 && s.selected.includes(s.ids[0]), s);

// Shift+點：從上次點的列選到這一列
await amt(12).click({ modifiers: ['Shift'] });
s = await state();
check('Shift+點選取從上次點的列到這一列', s.ids.slice(0, 13).every(id => s.selected.includes(id)) && s.sumText === s.expect, s);

// 已審閱（綠色）的列被選取時也要變黃色（滑鼠移開後再量，避免量到 hover 色）
await page.evaluate(() => { document.getElementById('qssClear').click(); reviewedIds.add(quoteItems[3].id); renderQuote(); });
const reviewedId = await page.evaluate(() => quoteItems[3].id);
const idx = (await state()).ids.indexOf(reviewedId);
await amt(idx).click();
await page.mouse.move(5, 5);
s = await state();
check('已審閱（綠色）的列選取後也會變黃色', s.yellow.includes(reviewedId), s);

// 改數量後加總跟著更新；刪掉已選的工項會從加總移除
await page.evaluate(id => { updateField(id, 'qty', 3); }, reviewedId);
s = await state();
check('改了已選工項的數量，加總立刻更新', s.sumText === s.expect && s.selected.includes(reviewedId), s);
if (shot) await page.screenshot({ path: shot });
await page.evaluate(id => { removeItem(id); }, reviewedId);
s = await state();
check('刪掉已選的工項後，加總列自動消失', !s.barShown && s.selected.length === 0, s);

// Esc 清除
await amt(1).click();
await page.keyboard.press('Escape');
s = await state();
check('按 Esc 清除選取', !s.barShown && s.selected.length === 0, s);

// 點輸入框不會選到列
await page.locator('.quote-row[data-id] input[type=number]').first().click();
s = await state();
check('點數量／單價輸入框不會選取', s.selected.length === 0, s);

check('沒有頁面錯誤', errors.length === 0, errors);
await ctx.close();

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
