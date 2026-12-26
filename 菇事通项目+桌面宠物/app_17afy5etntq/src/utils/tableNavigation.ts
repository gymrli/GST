/**
 * 表格单元格键盘导航与复制粘贴工具
 *
 * 功能：
 *   1. Enter / ArrowDown：向下移动一格
 *   2. ArrowUp：向上移动一格
 *   3. ArrowLeft：向左移动（光标在文本开头时）
 *   4. ArrowRight：向右移动（光标在文本末尾时）
 *   5. Ctrl+C：复制当前单元格全部内容
 *   6. Ctrl+V：粘贴到当前单元格（替换全部内容）
 *
 * 使用方式：
 *   onKeyDown={(e) => handleCellKeyDown(e, (val) => handleChange(row, col, val))}
 */

// 模块级剪贴板（作为系统剪贴板的兜底）
let internalClipboard = '';

/**
 * 处理表格单元格的键盘事件
 *
 * @param e        键盘事件
 * @param onChange 值变更回调（用于粘贴时更新 React state）
 */
export function handleCellKeyDown(
  e: React.KeyboardEvent<HTMLInputElement>,
  onChange?: (value: string) => void
): void {
  const input = e.currentTarget;

  // === Ctrl+C：复制当前单元格全部内容 ===
  if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
    // 如果有选中文本，走浏览器默认行为；否则复制整个单元格值
    if (input.selectionStart === input.selectionEnd) {
      internalClipboard = input.value;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(input.value).catch(() => {});
      }
      e.preventDefault();
    }
    return;
  }

  // === Ctrl+V：粘贴到当前单元格 ===
  if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
    e.preventDefault();
    // 优先读取系统剪贴板，失败时用内部剪贴板
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard
        .readText()
        .then((text) => {
          if (onChange) {
            onChange(text);
          } else {
            input.value = text;
          }
        })
        .catch(() => {
          if (onChange) {
            onChange(internalClipboard);
          } else {
            input.value = internalClipboard;
          }
        });
    } else {
      if (onChange) {
        onChange(internalClipboard);
      } else {
        input.value = internalClipboard;
      }
    }
    return;
  }

  // === Enter / ArrowDown：向下移动 ===
  if (e.key === 'Enter' || e.key === 'ArrowDown') {
    e.preventDefault();
    focusAdjacentCell(input, 'down');
    return;
  }

  // === ArrowUp：向上移动 ===
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    focusAdjacentCell(input, 'up');
    return;
  }

  // === ArrowLeft：光标在开头时向左移动 ===
  if (
    e.key === 'ArrowLeft' &&
    input.selectionStart === 0 &&
    input.selectionEnd === 0
  ) {
    e.preventDefault();
    focusAdjacentCell(input, 'left');
    return;
  }

  // === ArrowRight：光标在末尾时向右移动 ===
  if (
    e.key === 'ArrowRight' &&
    input.selectionStart === input.value.length &&
    input.selectionEnd === input.value.length
  ) {
    e.preventDefault();
    focusAdjacentCell(input, 'right');
    return;
  }
}

/**
 * 将焦点移动到相邻的单元格
 *
 * 通过 DOM 查找同一 <table> > <tbody> 中的相邻 <td> > <input>
 */
function focusAdjacentCell(
  currentInput: HTMLInputElement,
  direction: 'up' | 'down' | 'left' | 'right'
): void {
  const table = currentInput.closest('table');
  if (!table) return;

  const currentTd = currentInput.closest('td');
  const currentTr = currentTd?.closest('tr');
  if (!currentTd || !currentTr) return;

  const tbody = table.querySelector('tbody');
  if (!tbody) return;

  const allRows = Array.from(tbody.querySelectorAll('tr'));
  const rowIndex = allRows.indexOf(currentTr);
  if (rowIndex === -1) return;

  const allCellsInRow = Array.from(currentTr.querySelectorAll('td'));
  const colIndex = allCellsInRow.indexOf(currentTd);
  if (colIndex === -1) return;

  let targetInput: HTMLInputElement | null = null;

  if (direction === 'down' || direction === 'up') {
    const newRow = rowIndex + (direction === 'down' ? 1 : -1);
    if (newRow >= 0 && newRow < allRows.length) {
      const targetCells = Array.from(allRows[newRow].querySelectorAll('td'));
      if (colIndex < targetCells.length) {
        targetInput = targetCells[colIndex].querySelector('input');
      }
    }
  } else {
    const newCol = colIndex + (direction === 'right' ? 1 : -1);
    if (newCol >= 0 && newCol < allCellsInRow.length) {
      targetInput = allCellsInRow[newCol].querySelector('input');
    }
  }

  if (targetInput) {
    targetInput.focus();
    targetInput.select();
  }
}
