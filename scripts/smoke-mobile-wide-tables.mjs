// 手機上的寬表格（2026-12-12，使用者：淨利潤儀表「手機版不管直式橫式，左右無法滑動，看不到右側的資料」）。
// 用手機直式、橫式打開每個頁面，找出寬過畫面、又被 overflow:hidden 外框裁掉、沒有可以左右捲動的容器的表格。
// Mock cloud only; never touches production.
//
// Setup (outside the repo):  mkdir /tmp/ops-smoke && cd /tmp/ops-smoke && npm i playwright-core
// Run:  PLAYWRIGHT_CORE=/tmp/ops-smoke/node_modules/playwright-core/index.mjs \
//         node scripts/smoke-mobile-wide-tables.mjs <label> <rootDir> <port> <out.json> [report|shotDir]
import { createHarness } from './smoke-lib.mjs';

const [label, rootDir, portArg, outJson, extra] = process.argv.slice(2);
const H = await createHarness({ label, rootDir, port: Number(portArg) });
const { check, newContext, openApp, waitReady } = H;
const NOW = new Date('2026-12-12T13:13:00+08:00');
const SIZES = { portrait: { width: 390, height: 844 }, landscape: { width: 844, height: 390 } };

// 回傳目前畫面上被裁掉、又不能捲動的表格。
const clippedTables = page => page.evaluate(() => {
  const out = [];
  const visibleEl = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  document.querySelectorAll('.page.active table').forEach(t => {
    if (!visibleEl(t)) return;
    const tw = t.getBoundingClientRect();
    for (let el = t.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const ox = cs.overflowX;
      if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 1) return; // 可以左右捲
      if (ox === 'hidden' || ox === 'clip') {
        const er = el.getBoundingClientRect();
        if (tw.right > er.right + 2 || tw.left < er.left - 2) {
          const where = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
          out.push({ where, tableW: Math.round(tw.width), boxW: Math.round(er.width) });
        }
        return;
      }
    }
    // 沒有裁切的祖先：整頁會撐寬（頁面本身可以捲，不算這個問題）
  });
  return out;
});

async function sweep(email, scenario, pages) {
  H.setScenario(scenario);
  const ctx = await newContext(email, { fixedTime: NOW });
  const page = await openApp(ctx);
  page.on('dialog', d => d.dismiss());
  const result = {};
  for (const [orient, size] of Object.entries(SIZES)) {
    await page.setViewportSize(size);
    await page.reload({ waitUntil: 'load' });
    await waitReady(page);
    const ids = pages || await page.evaluate(() => Object.keys(PAGE_TITLES).filter(id => { try { return canAccess(id); } catch (e) { return true; } }));
    for (const id of ids) {
      const ok = await page.evaluate(id => { try { navTo(id, document.getElementById('nav-' + id)); return currentPage === id; } catch (e) { return false; } }, id);
      if (!ok) continue;
      await page.waitForTimeout(150);
      const bad = await clippedTables(page);
      if (bad.length) result[`${orient}:${id}`] = bad;
    }
  }
  await ctx.close();
  return result;
}

const owner = await sweep('shower.li@yutesign.com', 'owner(shower)');
const partner = await sweep('peng@yutesign.com', 'partner(peng)');
if (extra === 'report') console.log(JSON.stringify({ owner, partner }, null, 1));
check('業主（李鎮宇）：手機直式、橫式所有頁面，沒有被裁掉又不能左右滑的表格', !Object.keys(owner).length, owner);
check('合夥人（彭俞豪）：手機直式、橫式所有頁面，沒有被裁掉又不能左右滑的表格', !Object.keys(partner).length, partner);

// 實際左右滑：合夥人在手機上打開淨利潤儀表，滑「個案淨利明細」，最右邊的欄位要看得到。
H.setScenario('partner-swipe(peng)');
{
  const ctx = await newContext('peng@yutesign.com', { fixedTime: NOW });
  const page = await openApp(ctx);
  for (const [orient, size] of Object.entries(SIZES)) {
    await page.setViewportSize(size);
    await page.reload({ waitUntil: 'load' });
    await waitReady(page);
    await page.evaluate(() => navTo('profitshare', document.getElementById('nav-profitshare')));
    await page.waitForTimeout(200);
    const box = await page.evaluateHandle(() => [...document.querySelectorAll('#ps-container div')].find(d => d.firstElementChild && d.firstElementChild.textContent.trim().startsWith('個案淨利明細') && d.querySelector('table')));
    await box.evaluate(b => b.querySelector('tbody tr').scrollIntoView({ block: 'center' }));
    const r = await box.evaluate(b => { const x = b.getBoundingClientRect(); const row = b.querySelector('tbody tr').getBoundingClientRect(); return { x: x.left + x.width / 2, y: row.top + row.height / 2, sw: b.scrollWidth, cw: b.clientWidth }; });
    await page.mouse.move(r.x, r.y);
    await page.mouse.wheel(400, 0);
    await page.waitForTimeout(300);
    const after = await box.evaluate(b => {
      const lastTh = [...b.querySelectorAll('thead th')].pop();
      const br = b.getBoundingClientRect(), lr = lastTh.getBoundingClientRect();
      const before = b.scrollLeft;
      b.scrollLeft = b.scrollWidth;
      const lr2 = lastTh.getBoundingClientRect();
      const firstTd = b.querySelector('tbody tr td'); const fr = firstTd.getBoundingClientRect();
      const nameStays = fr.left >= br.left - 1 && fr.left <= br.left + 2 && getComputedStyle(firstTd).backgroundColor !== 'rgba(0, 0, 0, 0)';
      return { nameStays, moved: before > 0, lastLabel: lastTh.textContent.trim(), lastVisibleAtEnd: lr2.right <= br.right + 1 && lr2.left >= br.left - 1, pageOverflow: document.documentElement.scrollWidth - innerWidth };
    });
    check(`${orient === 'portrait' ? '直式' : '橫式'}：「個案淨利明細」可以左右滑，滑到底看得到最右邊的「${after.lastLabel}」，個案名稱固定在左邊、整頁沒有被撐寬`, r.sw > r.cw && after.moved && after.nameStays && after.lastVisibleAtEnd && after.pageOverflow <= 0, { ...r, ...after });
    if (extra && extra !== 'report') {
      await box.evaluate(b => { b.scrollLeft = Math.round(b.scrollWidth / 2); });
      await page.screenshot({ path: `${extra}/profitshare-${orient}.png` });
    }
  }
  await ctx.close();
}

const fails = await H.finish(outJson);
process.exit(fails ? 1 : 0);
