// QUOTATION SELECTION SUM (new code, not extracted from the baseline). Like a spreadsheet: click a 複價 to add
// or remove it, drag across 複價 to select a run of rows, Shift+click to select from the last clicked row.
// The total stays in a bar fixed to the bottom of the window, so it is visible wherever the page is scrolled.
// It also fixes the yellow highlight: rows marked 已審閱 (green, declared later in quotation.css with
// !important) used to hide the selected colour.
// Hooks only: selectRow, updateSelectionSum and renderQuote are replaced or wrapped; quote.js is unchanged.
(function qssInit() {
  const style = document.createElement('style');
  style.textContent = `
.quote-row.selected,.quote-row.selected.reviewed{background:#ffe082!important;border-left:4px solid #f5a623!important}
.quote-row.selected:hover,.quote-row.selected.reviewed:hover{background:#ffd54f!important}
.quote-row .row-amount{user-select:none;-webkit-user-select:none}
body.qss-dragging,body.qss-dragging *{user-select:none!important;-webkit-user-select:none!important;cursor:cell!important}
#selectionSumBlock{display:none!important}
#qssBar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:900;display:none;align-items:center;gap:14px;
  padding:8px 10px 8px 16px;background:#fffbf0;border:1px solid #f5c518;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.18);
  font-size:13px;color:#555;white-space:nowrap}
#qssBar.show{display:flex}
#qssBar b{font-size:17px;color:#c0392b}
#qssBar button{font-size:12px;padding:4px 10px;border:1px solid #e0c060;border-radius:6px;background:#fff;color:#7a5c00;cursor:pointer}
body.qss-bar-on,body.qss-bar-on .panel-right{padding-bottom:72px}
@media print{#qssBar{display:none!important}body.qss-bar-on,body.qss-bar-on .panel-right{padding-bottom:0}}`;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.id = 'qssBar';
  bar.innerHTML = '<span id="qssCount"></span><span>加總：<b id="qssSum">$0</b></span>'
    + '<button type="button" id="qssClear" title="Esc 也可以清除">清除選取</button>';
  const mount = () => document.body.appendChild(bar);
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
  bar.querySelector('#qssClear').addEventListener('click', () => qssClear());

  const rowId = row => Number(row.dataset.id);  // ids are Date.now()+Math.random(): parseInt lost the fraction (the old yellow bug)
  const rows = () => [...document.querySelectorAll('.quote-row[data-id]')];
  const paint = () => rows().forEach(r => r.classList.toggle('selected', selectedRowIds.has(rowId(r))));

  let anchorId = null;   // last clicked row, for Shift+click
  let drag = null;       // {startId, add, base:Set, moved}

  function rangeIds(fromId, toId) {
    const ids = rows().map(rowId);
    let a = ids.indexOf(fromId), b = ids.indexOf(toId);
    if (a < 0 || b < 0) return [toId];
    if (a > b) [a, b] = [b, a];
    return ids.slice(a, b + 1);
  }
  function applyDrag(toId) {
    selectedRowIds.clear();
    drag.base.forEach(id => selectedRowIds.add(id));
    rangeIds(drag.startId, toId).forEach(id => drag.add ? selectedRowIds.add(id) : selectedRowIds.delete(id));
    paint();
    updateSelectionSum();
  }
  function qssClear() {
    selectedRowIds.clear();
    anchorId = null;
    paint();
    updateSelectionSum();
  }

  document.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const cell = e.target.closest && e.target.closest('.quote-row .row-amount');
    if (!cell) return;
    const id = rowId(cell.closest('.quote-row'));
    e.preventDefault();
    if (e.shiftKey && anchorId !== null) {
      rangeIds(anchorId, id).forEach(x => selectedRowIds.add(x));
      paint();
      updateSelectionSum();
      return;
    }
    drag = { startId: id, add: !selectedRowIds.has(id), base: new Set(selectedRowIds) };
    anchorId = id;
    document.body.classList.add('qss-dragging');
    applyDrag(id);
  });
  document.addEventListener('mousemove', e => {
    if (!drag) return;
    const row = document.elementFromPoint(e.clientX, e.clientY)?.closest('.quote-row[data-id]');
    if (row) applyDrag(rowId(row));
  });
  const endDrag = () => { if (drag) { drag = null; document.body.classList.remove('qss-dragging'); } };
  document.addEventListener('mouseup', endDrag);
  window.addEventListener('blur', endDrag);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && selectedRowIds.size) qssClear();
  });

  // The old inline onclick on 複價 would toggle a second time after mousedown; selection now happens on mousedown.
  window.selectRow = function () {};
  window.updateSelectionSum = function () {
    const live = new Set(quoteItems.map(i => i.id));
    [...selectedRowIds].forEach(id => { if (!live.has(id)) selectedRowIds.delete(id); });
    const sel = quoteItems.filter(i => selectedRowIds.has(i.id));
    const on = sel.length > 0;
    bar.classList.toggle('show', on);
    document.body.classList.toggle('qss-bar-on', on);
    if (!on) return;
    const sum = sel.reduce((s, i) => s + i.qty * i.price, 0);
    bar.querySelector('#qssSum').textContent = '$' + Math.round(sum).toLocaleString();
    bar.querySelector('#qssCount').textContent = `已選 ${sel.length} 項`;
  };
  // Re-rendering (qty/price edits, delete, search) keeps the selection; refresh the total with it.
  const originalRender = window.renderQuote;
  window.renderQuote = function () {
    const r = originalRender.apply(this, arguments);
    updateSelectionSum();
    return r;
  };
})();
