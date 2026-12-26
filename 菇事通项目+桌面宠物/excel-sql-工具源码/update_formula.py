import openpyxl

wb = openpyxl.load_workbook('在职人员明细表-信息完整版.xlsm', keep_vba=True)
ws = wb['人员总表-合成']

# 清空A2以下所有数据（保留表头）
for row in range(2, ws.max_row + 1):
    for col in range(1, ws.max_column + 1):
        ws.cell(row=row, column=col).value = None

# 动态数组公式：按目录表顺序汇总所有部门子表数据
# 1. 从目录表B列获取所有表名
# 2. 排除非部门的3张表
# 3. 用REDUCE逐表VSTACK合并数据（A2:K500，11列数据）
# 4. 过滤空行（按姓名列即第2列）
# 5. 重新生成连续序号
formula = (
    "=LET("
    "allSheets,FILTER(目录!B2:B200,目录!B2:B200<>\"\"),"
    "exclude,{\"间接生产员工-透视表\",\"人员统计-透视表\",\"人员总表-合成\"},"
    "deptSheets,FILTER(allSheets,ISNA(XMATCH(allSheets,exclude))),"
    "raw,REDUCE({\"\",\"\",\"\",\"\",\"\",\"\",\"\",\"\",\"\",\"\",\"\"},deptSheets,"
    "LAMBDA(acc,sheet,VSTACK(acc,INDIRECT(\"'\"&sheet&\"'!A2:K500\")))),"
    "data,FILTER(raw,INDEX(raw,0,2)<>\"\"),"
    "seq,SEQUENCE(ROWS(data)),"
    "result,HSTACK(seq,DROP(data,,1)),"
    "result"
    ")"
)

ws['A2'] = formula

print('公式已写入A2单元格')
print('公式长度:', len(formula))
print('公式前100字符:', formula[:100])

wb.save('在职人员明细表-信息完整版.xlsm')
print('文件已保存')
