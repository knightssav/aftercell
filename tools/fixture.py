"""Create three numerically identical sheets from a stated fee policy.

No Aftercell code or inference output is used here. The third contract is a
negative control with fixed historical values where formulas would otherwise fit.
"""
from datetime import datetime
from pathlib import Path

from xlsxwriter import Workbook

path = Path(__file__).resolve().parents[1] / 'examples/two-contracts.xlsx'
events = [
    ('Austin',160,1800), ('Denver',245,2500), ('Seattle',130,1400),
    ('Chicago',310,3100), ('Atlanta',155,1200)
]
with Workbook(path) as book:
    book.set_properties({'created':datetime(2026,12,30), 'title':'Two contracts and one fixed report'})
    head = book.add_format({'bg_color':'#133F34','font_color':'white','bold':True,'valign':'vcenter','indent':1})
    currency = book.add_format({'num_format':'"$"#,##0.00'})
    for policy, name in enumerate(['Contract A','Contract B','History']):
        ws = book.add_worksheet(name)
        ws.set_column('A:G',18)
        ws.set_row(0,26)
        ws.freeze_panes(1,0)
        ws.write_row(0,0,['City','Tickets','Price','Sales','Venue fee','Costs','Payout'],head)
        for row,(city,tickets,costs) in enumerate(events,2):
            ws.write(f'A{row}',city)
            ws.write(f'B{row}',tickets)
            ws.write(f'C{row}',50,currency)
            ws.write(f'F{row}',costs,currency)
            def store(col,formula,amount):
                if policy == 2:
                    ws.write(f'{col}{row}',amount,currency)
                else:
                    ws.write_formula(f'{col}{row}',formula,currency,amount)
            store('D',f'=C{row}*B{row}',50*tickets)
            store('E',f'=10%*D{row}' if policy == 0 else f'=5*B{row}',5*tickets)
            store('G',f'=D{row}-(E{row}+F{row})',45*tickets-costs)
        ws.write('A7','Total')
        for col,total in [('B',1000),('D',50000),('E',5000),('F',10000),('G',35000)]:
            fmt = None if col == 'B' else currency
            if policy == 2:
                ws.write(f'{col}7',total,fmt)
            else:
                ws.write_formula(f'{col}7',f'=SUM({col}2:{col}6)',fmt,total)
