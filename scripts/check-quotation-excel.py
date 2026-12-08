"""Checks the two workbooks saved by scripts/smoke-quotation-excel.mjs (needs openpyxl).
Usage: python3 scripts/check-quotation-excel.py <outDir>
"""
import json, re, sys, os, unicodedata
import openpyxl, zipfile

out = sys.argv[1]
exp = json.load(open(os.path.join(out, 'expected.json'), encoding='utf-8'))
fails = 0
def check(name, ok, detail=''):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)))
    if not ok: fails += 1

# ── 匯出 Excel（與 PDF 同版面）──
wb = openpyxl.load_workbook(os.path.join(out, 'quote.xlsx'))
check('匯出 Excel 有「報價單」「明細表」兩頁', wb.sheetnames == ['報價單', '明細表'], wb.sheetnames)
ws = wb['報價單']
cells = {c.value: c for row in ws.iter_rows() for c in row if isinstance(c.value, str)}
check('抬頭公司名 12pt 粗體', cells['宇德室內裝修股份有限公司'].font.b and cells['宇德室內裝修股份有限公司'].font.sz == 12)
t = cells.get('工 程 報 價 單')
check('標題紅色 16pt 置中', t is not None and t.font.color.rgb == 'FFC0392B' and t.font.sz == 16 and t.alignment.horizontal == 'center')
imgs = [n for n in zipfile.ZipFile(os.path.join(out, 'quote.xlsx')).namelist() if n.startswith('xl/media/') and not n.endswith('/')]
check('有公司標誌圖片', len(imgs) == 1, imgs)
head = [c for c in ws.iter_rows() if c[0].value == '項次'][0]
check('表頭灰底框線', head[0].fill.fgColor.rgb == 'FFEBEBEB' and head[0].border.left.style == 'thin' and [c.value for c in head] == ['項次', '名稱與說明', '單位', '預估數量', '單　價', '複　價', '備　註'])
hr = head[0].row
for i, s in enumerate(exp['sections']):
    row = [c.value for c in ws[hr + 1 + i]][:6]
    check(f'報價單第 {i+1} 大項 {s["cat"]} 金額同 PDF', row[1] == s['cat'] and row[4] == s['total'] and row[5] == s['total'], row)
mg = [r for r in ws.iter_rows() if isinstance(r[1].value, str) and r[1].value.startswith('監工管理費')]
check('監工管理費列存在', len(mg) == 1)
def find_row(ws, label):
    for r in ws.iter_rows():
        if r[0].value == label: return r
tot = find_row(ws, '合　計'); tax = find_row(ws, '營業稅5%'); grand = find_row(ws, '總　金　額')
check('合計／稅／總金額同 PDF', tot[5].value == exp['beforeTax'] and tax[5].value == exp['tax'] and grand[5].value == exp['total'], (tot[5].value, tax[5].value, grand[5].value, exp))
check('總金額 12pt 粗體上下粗線', grand[5].font.sz == 12 and grand[5].font.b and grand[5].border.top.style == 'medium' and grand[5].border.bottom.style == 'medium')
check('金額千分位格式', tot[5].number_format == '#,##0')
rem = [c.value for r in ws.iter_rows() for c in r if isinstance(c.value, str) and re.match(r'^\d+\. ', c.value)]
check('備註跟報價單設定的一樣', rem == [f'{i+1}. {t}' for i, t in enumerate([x for x in exp['remarks'] if x.strip()])], rem)
check('A4 直式、縮成一頁寬', ws.page_setup.paperSize == 9 and ws.page_setup.orientation == 'portrait' and ws.sheet_properties.pageSetUpPr.fitToPage)

ws = wb['明細表']
check('明細表每頁重複抬頭', ws.print_title_rows in ('1:4', '$1:$4'), ws.print_title_rows)
t = [c for r in ws.iter_rows() for c in r if c.value == '報 價 明 細 表']
check('明細表紅色標題', t and t[0].font.color.rgb == 'FFC0392B')
for i, s in enumerate(exp['sections']):
    hdr = [r for r in ws.iter_rows() if isinstance(r[0].value, str) and r[0].value.endswith('、' + s['cat'])][0][0].row
    items = [[c.value if c.value != '' else None for c in ws[hdr + 2 + k]][:7] for k in range(len(s['items']))]
    want = [[k + 1, it['name'], it['unit'], it['qty'], it['price'], it['amt'], it['note'] or None] for k, it in enumerate(s['items'])]
    check(f'明細 {s["cat"]} 每列同 PDF', items == want, (items, want))
    sub = [c.value for c in ws[hdr + 2 + len(s['items'])]]
    check(f'明細 {s["cat"]} 小計', sub[0] == '小　計' and sub[5] == s['total'], sub)

# ── 詢價 Excel ──
wb = openpyxl.load_workbook(os.path.join(out, 'inquiry.xlsx'))
names = wb.sheetnames
check('詢價 Excel：總表＋每個大項一頁', names[0] == '總表' and len(names) == 1 + len(exp['sections']), names)
zh = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
for i, s in enumerate(exp['sections']):
    check(f'分頁名稱 {names[i+1]}', names[i + 1] == re.sub(r'[\\/?*\[\]:]', '、', unicodedata.normalize('NFKC', f'{zh[i]}-{s["cat"]}')) [:31] or names[i + 1] == ''.join('、' if re.match(r'[\\/?*\[\]:]', unicodedata.normalize('NFKC', ch)) else ch for ch in f'{zh[i]}-{s["cat"]}')[:31], names[i + 1])
f0 = wb['總表']
hr0 = [r for r in f0.iter_rows() if r[0].value == '項次'][0][0].row
for i, s in enumerate(exp['sections']):
    ws = wb[names[i + 1]]
    check(f'{names[i+1]} 每頁重複抬頭含欄名', ws.print_title_rows in ('1:5', '$1:$5'), ws.print_title_rows)
    hr = [r for r in ws.iter_rows() if r[0].value == '項次'][0][0].row
    first = hr + 1
    ok = True
    for k, it in enumerate(s['items']):
        r = first + k
        row = ws[r]
        if not (row[0].value == k + 1 and row[1].value == it['name'] and row[3].value == it['qty'] and row[4].value is None
                and row[5].value == f'=D{r}*E{r}' and row[4].fill.fgColor.rgb == 'FFFFF9C4'):
            ok = False; print('   ', [c.value for c in row])
    check(f'{names[i+1]} 單價空白、複價=數量×單價', ok)
    last = first + len(s['items']) - 1
    sub = ws[last + 1]
    check(f'{names[i+1]} 小計=SUM', sub[0].value == '小　計' and sub[5].value == f'=SUM(F{first}:F{last})', [c.value for c in sub])
    m = f0[hr0 + 1 + i]
    ref = "'" + names[i + 1].replace("'", "''") + "'"
    check(f'總表 {s["cat"]} 帶入分頁小計', m[1].value == s['cat'] and m[4].value == f'={ref}!F{last + 1}' and m[5].value == f'=D{hr0+1+i}*E{hr0+1+i}', [c.value for c in m])
last0 = hr0 + len(exp['sections'])
tot = find_row(f0, '合　計'); tax = find_row(f0, '營業稅5%'); grand = find_row(f0, '總　金　額')
check('總表合計=SUM、稅=ROUND 5%、總金額=合計+稅',
      tot[5].value == f'=SUM(F{hr0+1}:F{last0})' and tax[5].value == f'=ROUND(F{tot[0].row}*5%,0)' and grand[5].value == f'=F{tot[0].row}+F{tax[0].row}',
      (tot[5].value, tax[5].value, grand[5].value))
allvals = ' '.join(str(c.value) for ws in wb for r in ws.iter_rows() for c in r if c.value is not None)
check('詢價單不含我們的管理費等自家費用', '監工管理費' not in allvals and '清潔' not in allvals.split('總表')[0])

wb = openpyxl.load_workbook(os.path.join(out, 'inquiry-blank.xlsx'))
for name in wb.sheetnames[1:]:
    ws = wb[name]
    hr = [r for r in ws.iter_rows() if r[0].value == '項次'][0][0].row
    check(f'工程資料空白時 {name} 重複列只到欄名列（第 {hr} 列）', ws.print_title_rows in (f'1:{hr}', f'$1:${hr}'), ws.print_title_rows)

wb = openpyxl.load_workbook(os.path.join(out, 'quote.xlsx'))
def h(ws, text):
    for r in ws.iter_rows():
        for c in r:
            if c.value == text: return ws.row_dimensions[c.row].height
long_note = '這是一段很長的備註文字，用來確認匯出後列高會跟著變高，不會被裁切掉看不到內容'
long_cat = '大項備註也很長，需要換行顯示才看得完整的內容文字說明'
check('明細表長備註那一列自動加高', (h(wb['明細表'], long_note) or 0) >= 40, h(wb['明細表'], long_note))
check('報價單長大項備註那一列自動加高', (h(wb['報價單'], long_cat) or 0) >= 30, h(wb['報價單'], long_cat))

bad = [n for n in openpyxl.load_workbook(os.path.join(out, 'inquiry.xlsx')).sheetnames if re.search(r'[\\/?*\[\]:]', unicodedata.normalize('NFKC', n))]
check('分頁名稱沒有 Excel 不允許的字元（含全形）', not bad, bad)

print('ALL PASS' if not fails else f'{fails} FAIL')
sys.exit(1 if fails else 0)
