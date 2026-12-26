import openpyxl

wb = openpyxl.load_workbook('在职人员明细表-信息完整版.xlsm', keep_vba=True)
ws = wb['人员总表-合成']

# 清空A2的旧公式
ws['A2'].value = None

# 清空A2以下所有数据
for row in range(2, ws.max_row + 1):
    for col in range(1, ws.max_column + 1):
        ws.cell(row=row, column=col).value = None

print('已清空人员总表-合成表的数据和公式')

# 验证
print('A2值:', ws['A2'].value)
print('最大行:', ws.max_row)

wb.save('在职人员明细表-信息完整版.xlsm')
print('文件已保存')
