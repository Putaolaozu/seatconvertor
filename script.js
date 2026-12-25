(() => {
  const STORAGE_KEY = "classroom-seat-view-converter-v6";
  const MAX_SIZE = 20;
  const MAX_UNDO_STEPS = 100;

  let undoHistory = [],
    isComposingSeat = false,
    compositionUndoPending = false;
  let rows = 7,
    cols = 8,
    studentView = false,
    arrangeMode = false;

  const createDefaultAisleGaps = (columnCount) =>
    Array.from(
      { length: Math.max(0, columnCount - 1) },
      (_, i) => (i + 1) % 2 === 0,
    );

  const normalizeAisleGaps = (savedGaps, columnCount) => {
    const defaults = createDefaultAisleGaps(columnCount);
    return defaults.map((defaultValue, i) =>
      typeof savedGaps?.[i] === "boolean" ? savedGaps[i] : defaultValue,
    );
  };

  let seats = Array.from({ length: rows }, () => Array(cols).fill(""));
  let aisleGaps = createDefaultAisleGaps(cols);
  let leftExtraSeats = [];
  let rightExtraSeats = [];
  let doors = {
    "front-left": false,
    "front-right": false,
    "back-left": false,
    "back-right": false,
  };
  let unassigned = [],
    arrangeDrag = null,
    toastTimer = null;
  let selectionRange = null,
    lastFocusedCell = { r: 0, c: 0 };
  let marqueeStart = null,
    marqueeActive = false;

  const get = (id) => document.getElementById(id);
  const [
    table,
    rowsInput,
    colsInput,
    viewTitle,
    rotateLabel,
    topStageArea,
    bottomStageArea,
    seatCount,
    toast,
    arrangeBtn,
    undoBtn,
    waitingPanel,
    waitingList,
    waitingCount,
    waitingHint,
    customMenu,
    menuCopy,
    menuCut,
    menuPaste,
    leftExtraTop,
    rightExtraTop,
    leftExtraBottom,
    rightExtraBottom,
  ] = [
    "seatTable",
    "rowsInput",
    "colsInput",
    "viewTitle",
    "rotateLabel",
    "topStageArea",
    "bottomStageArea",
    "seatCount",
    "toast",
    "arrangeBtn",
    "undoBtn",
    "waitingPanel",
    "waitingList",
    "waitingCount",
    "waitingHint",
    "customMenu",
    "menuCopy",
    "menuCut",
    "menuPaste",
    "leftExtraTop",
    "rightExtraTop",
    "leftExtraBottom",
    "rightExtraBottom",
  ].map(get);
  const batchAddBtn = get("batchAddBtn");
  const batchModal = get("batchModal");
  const batchTextarea = get("batchTextarea");
  const batchImportBtn = get("batchImportBtn");
  const batchCloseBtn = get("batchCloseBtn");
  const clearWaitingBtn = get("clearWaitingBtn");
  const clearModal = get("clearModal");
  const confirmClearBtn = get("confirmClearBtn");
  const cancelClearBtn = get("cancelClearBtn");
  const shiftControls = get("shiftControls");

  const marqueeBox = document.createElement("div");
  marqueeBox.className = "marquee-box";
  document.body.appendChild(marqueeBox);

  const createRemoveSeatBtn = () =>
    get("tplRemoveSeatBtn").content.firstElementChild.cloneNode(true);
  const createCrossBtn = (className, title) => {
    const btn = get("tplCrossBtn").content.firstElementChild.cloneNode(true);
    btn.className = className;
    btn.title = title;
    return btn;
  };

  function createSeatEditor(name, dataset = {}, selected = false) {
    const editor = document.createElement("div");
    editor.className = `seat${name ? " has-text" : ""}${selected ? " range-selected" : ""}`;
    editor.spellcheck = false;
    Object.assign(editor.dataset, dataset);

    if (arrangeMode) {
      editor.contentEditable = "false";
      const label = document.createElement("span");
      label.className = "seat-label";
      label.textContent = name;
      editor.appendChild(label);
      if (name) editor.appendChild(createRemoveSeatBtn());
    } else {
      editor.contentEditable = "true";
      editor.textContent = name;
    }
    return editor;
  }

  const cleanText = (str) =>
    String(str ?? "")
      .replace(/[\\r\\n]/g, " ")
      .trim();
  const escapeHtml = (str) =>
    String(str).replace(
      /[&<>"']/g,
      (m) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#039;",
        })[m],
    );
  const isInSelection = (r, c) =>
    selectionRange &&
    r >= selectionRange.top &&
    r <= selectionRange.bottom &&
    c >= selectionRange.left &&
    c <= selectionRange.right;
  const selectedAreaSize = () =>
    selectionRange
      ? (selectionRange.bottom - selectionRange.top + 1) *
        (selectionRange.right - selectionRange.left + 1)
      : 1;
  const getRangeSize = (range) => ({
    rows: range.bottom - range.top + 1,
    cols: range.right - range.left + 1,
  });
  const getStartCoords = () =>
    selectionRange
      ? { r: selectionRange.top, c: selectionRange.left }
      : document.activeElement?.closest?.(".seat")
        ? {
            r: Number(document.activeElement.dataset.r),
            c: Number(document.activeElement.dataset.c),
          }
        : lastFocusedCell;

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2000);
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          rows,
          cols,
          seats,
          aisleGaps,
          leftExtraSeats,
          rightExtraSeats,
          doors,
          studentView,
          unassigned,
        }),
      );
    } catch (_) {}
  }

  const getSnapshot = () => ({
    rows,
    cols,
    seats: seats.map((r) => [...r]),
    aisleGaps: [...aisleGaps],
    leftExtraSeats: [...leftExtraSeats],
    rightExtraSeats: [...rightExtraSeats],
    doors: { ...doors },
    studentView,
    unassigned: [...unassigned],
    lastFocusedCell: { ...lastFocusedCell },
  });
  function updateUndoButton() {
    undoBtn.disabled = undoHistory.length === 0;
    undoBtn.title = undoBtn.disabled ? "暂无可撤销的操作" : "撤销（Ctrl+Z）";
  }

  function recordUndo() {
    const snapshot = getSnapshot();
    if (
      JSON.stringify(undoHistory[undoHistory.length - 1]) ===
      JSON.stringify(snapshot)
    )
      return;
    undoHistory.push(snapshot);
    if (undoHistory.length > MAX_UNDO_STEPS) undoHistory.shift();
    updateUndoButton();
  }

  function undo() {
    if (undoHistory.length === 0) return showToast("没有可撤销的操作");
    const s = undoHistory.pop();
    [
      rows,
      cols,
      studentView,
      seats,
      leftExtraSeats,
      rightExtraSeats,
      unassigned,
    ] = [
      s.rows,
      s.cols,
      s.studentView,
      s.seats.map((r) => [...r]),
      [...(s.leftExtraSeats || [])],
      [...(s.rightExtraSeats || [])],
      [...s.unassigned],
    ];
    doors = {
      "front-left": false,
      "front-right": false,
      "back-left": false,
      "back-right": false,
      ...(s.doors || {}),
    };
    aisleGaps = normalizeAisleGaps(s.aisleGaps, cols);
    lastFocusedCell = {
      r: Math.max(0, Math.min(rows - 1, s.lastFocusedCell?.r ?? 0)),
      c: Math.max(0, Math.min(cols - 1, s.lastFocusedCell?.c ?? 0)),
    };
    selectionRange = arrangeDrag = marqueeStart = null;
    marqueeActive = false;
    marqueeBox.classList.remove("show");
    customMenu.classList.remove("show");
    document.body.classList.remove("dragging-seats", "dragging-arrangement");
    render();
    if (!arrangeMode) focusCell(lastFocusedCell.r, lastFocusedCell.c);
    showToast("已撤销");
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!saved || !Array.isArray(saved.seats)) return;
      rows = Math.max(1, Math.min(MAX_SIZE, Number(saved.rows) || 7));
      cols = Math.max(1, Math.min(MAX_SIZE, Number(saved.cols) || 8));
      seats = Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) =>
          cleanText(saved.seats?.[r]?.[c]),
        ),
      );
      aisleGaps = normalizeAisleGaps(saved.aisleGaps, cols);
      studentView = Boolean(saved.studentView);
      unassigned = Array.isArray(saved.unassigned)
        ? saved.unassigned.map(cleanText).filter(Boolean)
        : [];
      leftExtraSeats = Array.isArray(saved.leftExtraSeats)
        ? saved.leftExtraSeats.map(cleanText)
        : [];
      rightExtraSeats = Array.isArray(saved.rightExtraSeats)
        ? saved.rightExtraSeats.map(cleanText)
        : [];
      if (saved.doors && typeof saved.doors === "object")
        doors = { ...doors, ...saved.doors };
    } catch (_) {}
  }

  function renderWaitingArea() {
    waitingPanel.hidden = !arrangeMode && unassigned.length === 0;
    waitingCount.textContent = `${unassigned.length} 人`;
    waitingHint.textContent = arrangeMode
      ? "拖动学生到其他座位可交换位置；拖到空座位可直接安排，也可点右上角 — 暂时移出（支持多选批量互换/暂存）。"
      : "学生暂存在这里。点击“调整座位”后，可将学生拖回座位。";
    waitingList.replaceChildren();

    if (unassigned.length === 0) {
      const empty = document.createElement("div");
      empty.className = "waiting-empty";
      empty.textContent = arrangeMode
        ? "把学生拖到这里暂时待分配"
        : "暂无待分配学生";
      waitingList.appendChild(empty);
      return;
    }

    unassigned.forEach((name, index) => {
      const item = document.createElement("div");
      item.className = "waiting-item";
      item.dataset.index = index;
      const label = document.createElement("span");
      label.className = "waiting-item-label";
      label.textContent = name;
      item.appendChild(label);
      item.appendChild(createCrossBtn("remove-waiting-item", "删除此名字"));
      waitingList.appendChild(item);
    });
  }

  function render() {
    rowsInput.value = rows;
    colsInput.value = cols;
    viewTitle.textContent = studentView ? "学生视角" : "教师视角";
    rotateLabel.textContent = studentView ? "恢复视角" : "旋转 180°";
    arrangeBtn.textContent = arrangeMode ? "完成调整" : "调整座位";
    arrangeBtn.setAttribute("aria-pressed", arrangeMode);
    arrangeBtn.classList.toggle("primary", arrangeMode);
    document.body.classList.toggle("arranging-seats", arrangeMode);
    board.classList.toggle("student-view", studentView);
    board.querySelectorAll(".classroom-door").forEach((btn) => {
      const active = Boolean(doors[btn.dataset.door]);
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
      btn.title = active ? "取消教室门" : "点击添加教室门";
    });
    topStageArea.hidden = !studentView;
    bottomStageArea.hidden = studentView;
    shiftControls.hidden = !arrangeMode;
    seatCount.textContent = `${rows} 行 × ${cols} 列 · 共 ${rows * cols} 座位`;
    table.style.minWidth = `${Math.max(850, cols * 78)}px`;

    const createAisleCell = (tagName, boundary, withButton = false) => {
      const cell = document.createElement(tagName);
      const isOpen = Boolean(aisleGaps[boundary]);
      cell.className = `aisle-col ${isOpen ? "is-open" : "is-closed"}`;
      if (withButton) {
        cell.classList.add("aisle-control-cell");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "aisle-toggle-btn";
        button.dataset.boundary = boundary;
        button.title = isOpen ? "取消此处过道" : "在此处增加过道";
        button.setAttribute("aria-label", button.title);
        button.setAttribute("aria-pressed", String(isOpen));
        const icon = document.createElement("span");
        icon.className = `aisle-toggle-icon ${isOpen ? "aisle-icon-close" : "aisle-icon-open"}`;
        icon.setAttribute("aria-hidden", "true");
        button.appendChild(icon);
        cell.appendChild(button);
      }
      return cell;
    };

    const thead = document.createElement("thead");
    const controlRow = document.createElement("tr");
    controlRow.className = "aisle-control-row";
    controlRow.appendChild(document.createElement("th"));
    for (let c = 0; c < cols; c++) {
      controlRow.appendChild(document.createElement("th"));
      if (c < cols - 1) controlRow.appendChild(createAisleCell("th", c, true));
    }
    thead.appendChild(controlRow);

    const headerRow = document.createElement("tr");
    headerRow.appendChild(document.createElement("th"));
    for (let c = 0; c < cols; c++) {
      const th = document.createElement("th");
      th.textContent = `第${studentView ? cols - c : c + 1}列`;
      headerRow.appendChild(th);
      if (c < cols - 1) headerRow.appendChild(createAisleCell("th", c));
    }
    thead.appendChild(headerRow);

    const tbody = document.createElement("tbody");
    for (let r = 0; r < rows; r++) {
      const tr = document.createElement("tr");
      const rowHead = document.createElement("th");
      rowHead.textContent = `第${studentView ? r + 1 : rows - r}行`;
      tr.appendChild(rowHead);
      for (let c = 0; c < cols; c++) {
        const td = document.createElement("td");
        const editor = createSeatEditor(
          seats[r][c],
          { r, c },
          isInSelection(r, c),
        );
        td.appendChild(editor);
        tr.appendChild(td);
        if (c < cols - 1) tr.appendChild(createAisleCell("td", c));
      }
      tbody.appendChild(tr);
    }
    table.replaceChildren(thead, tbody);

    const renderExtraGroup = (groupEl, list, side) => {
      groupEl.replaceChildren();
      if (list.length === 0) return;
      list.forEach((name, index) => {
        const wrapper = document.createElement("div");
        wrapper.className = "extra-seat-wrapper";
        const editor = createSeatEditor(name, { side, index });
        wrapper.appendChild(editor);
        if (!name && !arrangeMode) {
          wrapper.appendChild(
            createCrossBtn("remove-extra-seat", "删除此特座姓名框"),
          );
        }
        groupEl.appendChild(wrapper);
      });
    };

    if (studentView) {
      renderExtraGroup(leftExtraTop, leftExtraSeats, "left");
      renderExtraGroup(rightExtraTop, rightExtraSeats, "right");
      leftExtraBottom.replaceChildren();
      rightExtraBottom.replaceChildren();
    } else {
      renderExtraGroup(leftExtraBottom, leftExtraSeats, "left");
      renderExtraGroup(rightExtraBottom, rightExtraSeats, "right");
      leftExtraTop.replaceChildren();
      rightExtraTop.replaceChildren();
    }
    renderWaitingArea();
    saveState();
    updateUndoButton();
  }

  function resizeGrid(newRows, newCols) {
    const nextRows = Math.max(1, Math.min(MAX_SIZE, Math.floor(newRows || 1)));
    const nextCols = Math.max(1, Math.min(MAX_SIZE, Math.floor(newCols || 1)));
    if (nextRows === rows && nextCols === cols) return render();
    recordUndo();
    selectionRange = null;

    const rowDiff = nextRows - rows;
    let nextSeats = seats.map((r) => [...r]);

    if (rowDiff > 0) {
      const emptyRows = Array.from({ length: rowDiff }, () =>
        Array(cols).fill(""),
      );
      nextSeats = studentView
        ? [...nextSeats, ...emptyRows]
        : [...emptyRows, ...nextSeats];
    } else if (rowDiff < 0) {
      const removeCount = Math.abs(rowDiff);
      nextSeats = studentView
        ? nextSeats.slice(0, nextRows)
        : nextSeats.slice(removeCount);
    }

    rows = nextRows;
    cols = nextCols;
    aisleGaps = normalizeAisleGaps(aisleGaps, cols);
    seats = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => nextSeats[r]?.[c] ?? ""),
    );
    render();
  }

  function focusCell(r, c, preserveRange = false) {
    if (r < 0 || c < 0 || r >= rows || c >= cols) return;
    if (!preserveRange && selectionRange) {
      selectionRange = null;
      paintSelection();
    }
    const next = table.querySelector(`.seat[data-r="${r}"][data-c="${c}"]`);
    if (next) {
      next.focus();
      const range = document.createRange();
      range.selectNodeContents(next);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function pasteMatrix(startR, startC, matrix) {
    if (!matrix.length) return;
    recordUndo();
    const [pRows, pCols] = [
      matrix.length,
      Math.max(1, ...matrix.map((l) => l.length)),
    ];
    const targetRows = Math.min(MAX_SIZE, Math.max(rows, startR + pRows));
    const targetCols = Math.min(MAX_SIZE, Math.max(cols, startC + pCols));

    if (targetRows !== rows || targetCols !== cols) {
      seats = Array.from({ length: targetRows }, (_, r) =>
        Array.from({ length: targetCols }, (_, c) => seats[r]?.[c] ?? ""),
      );
      rows = targetRows;
      cols = targetCols;
      aisleGaps = normalizeAisleGaps(aisleGaps, cols);
    }

    matrix.forEach((line, r) =>
      line.forEach((val, c) => {
        if (startR + r < rows && startC + c < cols)
          seats[startR + r][startC + c] = cleanText(val);
      }),
    );

    selectionRange = null;
    render();
    focusCell(
      Math.min(rows - 1, startR + pRows - 1),
      Math.min(cols - 1, startC + pCols - 1),
    );
    showToast(`已粘贴 ${pRows} 行 × ${pCols} 列`);
  }

  function paintSelection() {
    table.querySelectorAll(".seat").forEach((cell) => {
      cell.classList.toggle(
        "range-selected",
        isInSelection(Number(cell.dataset.r), Number(cell.dataset.c)),
      );
    });
  }

  const getSelectedTextContent = () => {
    if (!selectionRange) {
      const active = document.activeElement?.closest?.(".seat");
      return active
        ? (seats[Number(active.dataset.r)]?.[Number(active.dataset.c)] ?? "")
        : "";
    }
    return Array.from(
      { length: selectionRange.bottom - selectionRange.top + 1 },
      (_, i) => {
        const r = selectionRange.top + i;
        return Array.from(
          { length: selectionRange.right - selectionRange.left + 1 },
          (_, j) => seats[r]?.[selectionRange.left + j] ?? "",
        ).join("\\t");
      },
    ).join("\\n");
  };

  const getSelectedHtmlContent = () => {
    const range = selectionRange || {
      top: lastFocusedCell.r,
      bottom: lastFocusedCell.r,
      left: lastFocusedCell.c,
      right: lastFocusedCell.c,
    };
    let html = "<table><tbody>";
    for (let r = range.top; r <= range.bottom; r++) {
      html += "<tr>";
      for (let c = range.left; c <= range.right; c++)
        html += `<td>${escapeHtml(seats[r]?.[c] ?? "")}</td>`;
      html += "</tr>";
    }
    return html + "</tbody></table>";
  };

  batchAddBtn.addEventListener("click", () => {
    batchTextarea.value = "";
    batchModal.hidden = false;
    batchTextarea.focus();
  });

  batchCloseBtn.addEventListener("click", () => {
    batchModal.hidden = true;
  });

  batchImportBtn.addEventListener("click", () => {
    const text = batchTextarea.value;
    if (!text.trim()) return showToast("请输入或粘贴名单");
    const names = text
      .replace(/\\r\\n?/g, "\\n")
      .split("\\n")
      .map(cleanText)
      .filter(Boolean);
    if (names.length === 0) return showToast("没有检测到有效姓名");
    recordUndo();
    unassigned.push(...names);
    batchModal.hidden = true;
    render();
    showToast(`成功导入 ${names.length} 人到待分配区`);
  });

  const closeClearModal = () => {
    clearModal.hidden = true;
  };
  clearWaitingBtn.addEventListener("click", () => {
    if (unassigned.length === 0) return showToast("待分配区已经是空的");
    clearModal.hidden = false;
  });
  cancelClearBtn.addEventListener("click", closeClearModal);
  clearModal.addEventListener("click", (e) => {
    if (e.target === clearModal) closeClearModal();
  });
  confirmClearBtn.addEventListener("click", () => {
    closeClearModal();
    recordUndo();
    unassigned = [];
    render();
    showToast("已清空待分配区");
  });

  waitingList.addEventListener("click", (e) => {
    const removeBtn = e.target.closest(".remove-waiting-item");
    if (!removeBtn) return;
    const item = removeBtn.closest(".waiting-item");
    if (!item) return;
    const index = Number(item.dataset.index);
    if (isNaN(index)) return;
    recordUndo();
    const removedName = unassigned.splice(index, 1)[0];
    render();
    showToast(`已移除：${removedName}`);
  });

  table.addEventListener("click", (e) => {
    const toggleButton = e.target.closest(".aisle-toggle-btn");
    if (!toggleButton) return;
    e.preventDefault();
    const boundary = Number(toggleButton.dataset.boundary);
    if (!Number.isInteger(boundary) || boundary < 0 || boundary >= cols - 1)
      return;
    recordUndo();
    aisleGaps[boundary] = !aisleGaps[boundary];
    selectionRange = null;
    render();
    showToast(aisleGaps[boundary] ? "已增加过道" : "已取消过道");
  });

  table.addEventListener("focusin", (e) => {
    const editor = e.target.closest(".seat");
    if (editor)
      lastFocusedCell = {
        r: Number(editor.dataset.r),
        c: Number(editor.dataset.c),
      };
  });

  table.addEventListener("compositionstart", (e) => {
    if (!arrangeMode && e.target.closest(".seat")) {
      isComposingSeat = true;
      compositionUndoPending = true;
      recordUndo();
    }
  });
  table.addEventListener("compositionend", () => (isComposingSeat = false));
  table.addEventListener(
    "beforeinput",
    (e) => {
      if (
        arrangeMode ||
        isComposingSeat ||
        e.isComposing ||
        e.inputType === "historyUndo" ||
        e.inputType === "historyRedo" ||
        compositionUndoPending
      )
        return;
      if (e.target.closest(".seat")) recordUndo();
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === "z"
      ) {
        e.preventDefault();
        e.stopPropagation();
        undo();
        return;
      }
      if (e.key === "Escape") {
        if (!batchModal.hidden) {
          batchModal.hidden = true;
          return;
        }
        if (!clearModal.hidden) {
          closeClearModal();
          return;
        }
        if (selectionRange) {
          e.preventDefault();
          selectionRange = null;
          paintSelection();
          showToast("已取消多选");
        }
      }
    },
    true,
  );

  undoBtn.addEventListener("click", undo);

  table.addEventListener("input", (e) => {
    if (arrangeMode) return;
    const editor = e.target.closest(".seat");
    if (!editor) return;
    const [r, c] = [Number(editor.dataset.r), Number(editor.dataset.c)];
    seats[r][c] = cleanText(editor.textContent);
    if (compositionUndoPending && !isComposingSeat)
      compositionUndoPending = false;
    editor.classList.toggle("has-text", Boolean(seats[r][c]));
    lastFocusedCell = { r, c };
    if (selectionRange) {
      selectionRange = null;
      paintSelection();
    }
    saveState();
  });

  rowsInput.addEventListener("change", () => resizeGrid(rowsInput.value, cols));
  colsInput.addEventListener("change", () => resizeGrid(rows, colsInput.value));

  document.addEventListener(
    "paste",
    (e) => {
      if (arrangeMode) return;
      const active =
        document.activeElement?.closest?.(".seat") ||
        table.querySelector(
          `.seat[data-r="${lastFocusedCell.r}"][data-c="${lastFocusedCell.c}"]`,
        );
      const clipboard = e.clipboardData;
      if ((!active && !selectionRange) || !clipboard) return;
      e.preventDefault();
      e.stopImmediatePropagation();

      let matrix = [];
      const htmlText = clipboard.getData("text/html");
      if (htmlText?.includes("<table")) {
        try {
          new DOMParser()
            .parseFromString(htmlText, "text/html")
            .querySelectorAll("tr")
            .forEach((tr) => {
              const rowData = Array.from(tr.querySelectorAll("td, th"), (c) =>
                c.textContent.trim(),
              );
              if (rowData.length) matrix.push(rowData);
            });
        } catch (_) {}
      }

      if (!matrix.length) {
        const text = clipboard.getData("text/plain");
        if (text) {
          const lines = text.replace(/\\r\\n?/g, "\\n").split("\\n");
          if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
          matrix = lines.map((l) => l.split("\\t").map((x) => x.trim()));
        }
      }
      if (!matrix.length) return;

      const { r: startR, c: startC } = getStartCoords();
      if (
        selectionRange &&
        selectedAreaSize() > 1 &&
        matrix.length === 1 &&
        matrix[0].length === 1
      ) {
        const val = matrix[0][0],
          range = { ...selectionRange };
        recordUndo();
        let count = 0;
        for (let r = range.top; r <= range.bottom; r++) {
          for (let c = range.left; c <= range.right; c++) {
            if (r < rows && c < cols) {
              seats[r][c] = val;
              count++;
            }
          }
        }
        selectionRange = null;
        render();
        focusCell(range.top, range.left);
        return showToast(`已向 ${count} 个座位填入`);
      }
      pasteMatrix(startR, startC, matrix);
    },
    true,
  );

  document.addEventListener("copy", (e) => {
    if (arrangeMode) return;
    const active =
      document.activeElement?.closest?.(".seat") ||
      table.querySelector(
        `.seat[data-r="${lastFocusedCell.r}"][data-c="${lastFocusedCell.c}"]`,
      );
    if (!selectionRange && !active) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", getSelectedTextContent());
    e.clipboardData.setData("text/html", getSelectedHtmlContent());
    showToast("已复制所选座位");
  });

  document.addEventListener("cut", (e) => {
    if (arrangeMode) return;
    const active =
      document.activeElement?.closest?.(".seat") ||
      table.querySelector(
        `.seat[data-r="${lastFocusedCell.r}"][data-c="${lastFocusedCell.c}"]`,
      );
    if (!selectionRange && !active) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", getSelectedTextContent());
    const range = selectionRange || {
      top: Number(active.dataset.r),
      bottom: Number(active.dataset.r),
      left: Number(active.dataset.c),
      right: Number(active.dataset.c),
    };
    recordUndo();
    for (let r = range.top; r <= range.bottom; r++)
      for (let c = range.left; c <= range.right; c++) seats[r][c] = "";
    selectionRange = null;
    render();
    focusCell(range.top, range.left);
    showToast("已剪切所选座位");
  });

  table.addEventListener("keydown", (e) => {
    if (arrangeMode) return;
    const editor = e.target.closest(".seat");
    if (!editor) return;
    const [r, c] = [Number(editor.dataset.r), Number(editor.dataset.c)];
    if (
      selectionRange &&
      selectedAreaSize() > 1 &&
      ["Delete", "Backspace"].includes(e.key)
    ) {
      e.preventDefault();
      recordUndo();
      for (let rr = selectionRange.top; rr <= selectionRange.bottom; rr++) {
        for (let cc = selectionRange.left; cc <= selectionRange.right; cc++)
          seats[rr][cc] = "";
      }
      const [top, left] = [selectionRange.top, selectionRange.left];
      selectionRange = null;
      render();
      focusCell(top, left);
      return showToast("已清空所选座位");
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      focusCell(Math.min(rows - 1, r + 1), c);
    } else if (e.key === "Tab") {
      e.preventDefault();
      const next = Math.max(
        0,
        Math.min(
          rows * cols - 1,
          e.shiftKey ? r * cols + c - 1 : r * cols + c + 1,
        ),
      );
      focusCell(Math.floor(next / cols), next % cols);
    }
  });

  // 全局矩形框选辅助
  const isMarqueeBlockedTarget = (el) =>
    Boolean(
      el?.closest?.(
        "button, input, textarea, select, a, .modal-overlay, .custom-context-menu, .waiting-panel, .toolbar, .shift-controls, .remove-seat, .remove-extra-seat",
      ),
    );

  function updateMarqueeSelection(rect) {
    let minR = Infinity,
      maxR = -Infinity,
      minC = Infinity,
      maxC = -Infinity;
    table.querySelectorAll(".seat").forEach((cell) => {
      const b = cell.getBoundingClientRect();
      const hit = !(
        b.right < rect.left ||
        b.left > rect.right ||
        b.bottom < rect.top ||
        b.top > rect.bottom
      );
      if (hit) {
        const r = Number(cell.dataset.r),
          c = Number(cell.dataset.c);
        minR = Math.min(minR, r);
        maxR = Math.max(maxR, r);
        minC = Math.min(minC, c);
        maxC = Math.max(maxC, c);
      }
    });
    selectionRange = Number.isFinite(minR)
      ? { top: minR, left: minC, bottom: maxR, right: maxC }
      : null;
    paintSelection();
  }

  arrangeBtn.addEventListener("click", () => {
    arrangeMode = !arrangeMode;
    arrangeDrag = marqueeStart = null;
    marqueeActive = false;
    marqueeBox.classList.remove("show");
    document.body.classList.remove("dragging-seats", "dragging-arrangement");
    customMenu.classList.remove("show");
    render();
    showToast(
      arrangeMode
        ? "已进入调整模式：拖多选区可批量互换/暂存，拖空白或任意处可拉框（Esc 取消）"
        : "已完成座位调整",
    );
  });

  const board = table.closest(".board");

  function getSeatVal(location) {
    if (location.type === "seat") return seats[location.r]?.[location.c] ?? "";
    if (location.type === "extra") {
      const list = location.side === "left" ? leftExtraSeats : rightExtraSeats;
      return list[location.index] ?? "";
    }
    return "";
  }

  function setSeatVal(location, value) {
    if (location.type === "seat") seats[location.r][location.c] = value;
    if (location.type === "extra") {
      const list = location.side === "left" ? leftExtraSeats : rightExtraSeats;
      list[location.index] = value;
    }
  }

  function moveToWaiting(location) {
    const name = getSeatVal(location);
    if (!name) return;
    recordUndo();
    setSeatVal(location, "");
    unassigned.push(name);
    selectionRange = null;
    render();
    showToast(`${name} 已移至待分配区`);
  }

  function moveRangeToWaiting(range) {
    if (!range) return;
    const names = [];
    for (let r = range.top; r <= range.bottom; r++) {
      for (let c = range.left; c <= range.right; c++) {
        const name = seats[r]?.[c];
        if (name) names.push(name);
      }
    }
    if (!names.length) return showToast("所选区域没有可暂存的学生");
    recordUndo();
    for (let r = range.top; r <= range.bottom; r++) {
      for (let c = range.left; c <= range.right; c++) seats[r][c] = "";
    }
    unassigned.push(...names);
    selectionRange = null;
    render();
    showToast(`已将 ${names.length} 名学生移至待分配区`);
  }

  function swapRangeWithTarget(srcRange, targetTop, targetLeft) {
    const { rows: h, cols: w } = getRangeSize(srcRange);
    if (
      targetTop < 0 ||
      targetLeft < 0 ||
      targetTop + h > rows ||
      targetLeft + w > cols
    ) {
      return showToast("目标区域超出座位边界，已取消互换");
    }
    if (targetTop === srcRange.top && targetLeft === srcRange.left) return;

    const srcSnapshot = Array.from({ length: h }, (_, i) =>
      Array.from(
        { length: w },
        (_, j) => seats[srcRange.top + i][srcRange.left + j],
      ),
    );
    const tgtSnapshot = Array.from({ length: h }, (_, i) =>
      Array.from({ length: w }, (_, j) => seats[targetTop + i][targetLeft + j]),
    );

    recordUndo();
    for (let i = 0; i < h; i++) {
      for (let j = 0; j < w; j++) {
        seats[targetTop + i][targetLeft + j] = srcSnapshot[i][j];
        seats[srcRange.top + i][srcRange.left + j] = tgtSnapshot[i][j];
      }
    }
    selectionRange = {
      top: targetTop,
      left: targetLeft,
      bottom: targetTop + h - 1,
      right: targetLeft + w - 1,
    };
    render();
    showToast(`已批量互换 ${h} × ${w} 区域座位`);
  }

  function removeExtraSeat(side, index) {
    if (arrangeMode) return;
    const list = side === "left" ? leftExtraSeats : rightExtraSeats;
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return;
    recordUndo();
    list.splice(index, 1);
    render();
    showToast("已删除特座姓名框");
  }

  board.addEventListener("click", (e) => {
    const doorBtn = e.target.closest(".classroom-door");
    if (doorBtn) {
      const key = doorBtn.dataset.door;
      recordUndo();
      doors[key] = !doors[key];
      render();
      showToast(
        doors[key]
          ? `已添加${key.startsWith("front") ? "前门" : "后门"}`
          : "已取消教室门",
      );
      return;
    }
    const addButton = e.target.closest(".stage-add-btn");
    if (addButton) {
      addExtraSeat(addButton.dataset.side);
      return;
    }

    const extraRemoveButton = e.target.closest(".remove-extra-seat");
    if (extraRemoveButton) {
      e.preventDefault();
      e.stopPropagation();
      const editor = extraRemoveButton
        .closest(".extra-seat-wrapper")
        ?.querySelector(".seat");
      if (editor)
        removeExtraSeat(editor.dataset.side, Number(editor.dataset.index));
      return;
    }

    const removeButton = e.target.closest(".remove-seat");
    if (!removeButton || !arrangeMode) return;
    e.preventDefault();
    e.stopPropagation();

    const editor = removeButton.closest(".seat");
    if (!editor) return;
    if (!editor.dataset.side && selectionRange && selectedAreaSize() > 1) {
      const r = Number(editor.dataset.r),
        c = Number(editor.dataset.c);
      if (isInSelection(r, c)) {
        moveRangeToWaiting(selectionRange);
        return;
      }
    }
    const location = editor.dataset.side
      ? {
          type: "extra",
          side: editor.dataset.side,
          index: Number(editor.dataset.index),
        }
      : {
          type: "seat",
          r: Number(editor.dataset.r),
          c: Number(editor.dataset.c),
        };
    moveToWaiting(location);
  });

  const beginArrangeDrag = (e, source, el) => {
    if (!arrangeMode || !el || (e.button !== undefined && e.button !== 0))
      return;
    if (e.target.closest(".remove-waiting-item")) return;
    arrangeDrag = {
      source,
      element: el,
      startX: e.clientX,
      startY: e.clientY,
      started: false,
      target: null,
    };
  };

  board.addEventListener("pointerdown", (e) => {
    if (!arrangeMode || e.target.closest(".remove-seat")) return;
    const editor = e.target.closest(".seat");
    if (!editor || !board.contains(editor)) return;

    if (!editor.dataset.side && selectionRange && selectedAreaSize() > 1) {
      const r = Number(editor.dataset.r),
        c = Number(editor.dataset.c);
      if (isInSelection(r, c)) {
        beginArrangeDrag(
          e,
          {
            type: "range",
            range: { ...selectionRange },
            anchorR: r,
            anchorC: c,
          },
          editor,
        );
        return;
      }
    }

    if (editor.dataset.side) {
      const side = editor.dataset.side,
        index = Number(editor.dataset.index);
      const list = side === "left" ? leftExtraSeats : rightExtraSeats;
      if (list[index])
        beginArrangeDrag(e, { type: "extra", side, index }, editor);
      return;
    }

    if (seats[editor.dataset.r]?.[editor.dataset.c]) {
      beginArrangeDrag(
        e,
        {
          type: "seat",
          r: Number(editor.dataset.r),
          c: Number(editor.dataset.c),
        },
        editor,
      );
    }
  });

  waitingList.addEventListener("pointerdown", (e) => {
    if (!arrangeMode) return;
    const item = e.target.closest(".waiting-item");
    if (item && waitingList.contains(item)) {
      beginArrangeDrag(
        e,
        { type: "waiting", index: Number(item.dataset.index) },
        item,
      );
    }
  });

  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || isMarqueeBlockedTarget(e.target)) return;
    const seatEl = e.target.closest(".seat");
    if (seatEl && !seatEl.dataset.side) {
      const r = Number(seatEl.dataset.r),
        c = Number(seatEl.dataset.c);
      lastFocusedCell = { r, c };
      // 调整模式下点在已有选区内：走整块拖拽；点在已有姓名的单格上且不在选区内：走单格拖拽
      if (
        arrangeMode &&
        selectionRange &&
        selectedAreaSize() > 1 &&
        isInSelection(r, c)
      )
        return;
      if (arrangeMode && seats[r]?.[c]) return;
    }
    marqueeStart = { x: e.clientX, y: e.clientY };
    marqueeActive = false;
  });

  function cleanArrangeDrag(commit = false) {
    document.body.classList.remove("dragging-arrangement");
    board
      .querySelectorAll(
        ".dragging-seat, .range-dragging, .drop-target, .drop-target-range",
      )
      .forEach((el) => {
        el.classList.remove(
          "dragging-seat",
          "range-dragging",
          "drop-target",
          "drop-target-range",
        );
      });
    waitingList
      .querySelectorAll(".dragging-seat")
      .forEach((el) => el.classList.remove("dragging-seat"));
    waitingPanel.classList.remove("drop-target", "drop-target-range");

    if (arrangeDrag) {
      const drag = arrangeDrag;
      arrangeDrag = null;
      if (commit && drag.started && drag.target)
        performArrangeDrop(drag.source, drag.target);
    }
  }

  document.addEventListener(
    "pointermove",
    (e) => {
      if (arrangeDrag && arrangeMode && !(e.buttons & 1)) {
        cleanArrangeDrag(false);
      }

      if (arrangeDrag && arrangeMode) {
        if (
          !arrangeDrag.started &&
          Math.hypot(
            e.clientX - arrangeDrag.startX,
            e.clientY - arrangeDrag.startY,
          ) < 6
        )
          return;
        if (!arrangeDrag.started) {
          arrangeDrag.started = true;
          marqueeStart = null;
          marqueeActive = false;
          marqueeBox.classList.remove("show");
          document.body.classList.add("dragging-arrangement");
          if (arrangeDrag.source.type === "range") {
            const { range } = arrangeDrag.source;
            for (let r = range.top; r <= range.bottom; r++) {
              for (let c = range.left; c <= range.right; c++) {
                const cell = table.querySelector(
                  `.seat[data-r="${r}"][data-c="${c}"]`,
                );
                if (cell) cell.classList.add("range-dragging");
              }
            }
          } else {
            arrangeDrag.element.classList.add("dragging-seat");
          }
        }
        e.preventDefault();

        board
          .querySelectorAll(".drop-target, .drop-target-range")
          .forEach((el) =>
            el.classList.remove("drop-target", "drop-target-range"),
          );
        waitingPanel.classList.remove("drop-target", "drop-target-range");
        arrangeDrag.target = null;

        const under = document.elementFromPoint(e.clientX, e.clientY);
        const targetSeat = under?.closest?.(".seat");

        if (arrangeDrag.source.type === "range") {
          const { range, anchorR, anchorC } = arrangeDrag.source;
          const { rows: h, cols: w } = getRangeSize(range);
          if (targetSeat && table.contains(targetSeat)) {
            const top = Number(targetSeat.dataset.r) - (anchorR - range.top);
            const left = Number(targetSeat.dataset.c) - (anchorC - range.left);
            const valid =
              top >= 0 && left >= 0 && top + h <= rows && left + w <= cols;
            for (let r = top; r < top + h; r++) {
              for (let c = left; c < left + w; c++) {
                const cell = table.querySelector(
                  `.seat[data-r="${r}"][data-c="${c}"]`,
                );
                if (cell)
                  cell.classList.add(
                    valid ? "drop-target" : "drop-target-range",
                  );
              }
            }
            arrangeDrag.target = { type: "rangeTarget", top, left };
          } else if (under && waitingPanel.contains(under)) {
            waitingPanel.classList.add("drop-target-range");
            arrangeDrag.target = { type: "waiting" };
          }
          return;
        }

        if (targetSeat && board.contains(targetSeat)) {
          targetSeat.classList.add("drop-target");
          arrangeDrag.target = targetSeat.dataset.side
            ? {
                type: "extra",
                side: targetSeat.dataset.side,
                index: Number(targetSeat.dataset.index),
              }
            : {
                type: "seat",
                r: Number(targetSeat.dataset.r),
                c: Number(targetSeat.dataset.c),
              };
        } else if (
          (arrangeDrag.source.type === "seat" ||
            arrangeDrag.source.type === "extra") &&
          under &&
          waitingPanel.contains(under)
        ) {
          waitingPanel.classList.add("drop-target");
          arrangeDrag.target = { type: "waiting" };
        }
        return;
      }

      if (!marqueeStart || !(e.buttons & 1)) return;
      const dx = e.clientX - marqueeStart.x,
        dy = e.clientY - marqueeStart.y;
      if (!marqueeActive && Math.hypot(dx, dy) < 5) return;
      marqueeActive = true;
      document.body.classList.add("dragging-seats");
      window.getSelection()?.removeAllRanges();

      const left = Math.min(marqueeStart.x, e.clientX);
      const top = Math.min(marqueeStart.y, e.clientY);
      const width = Math.abs(dx),
        height = Math.abs(dy);
      Object.assign(marqueeBox.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      marqueeBox.classList.add("show");
      updateMarqueeSelection({
        left,
        top,
        right: left + width,
        bottom: top + height,
      });
    },
    { passive: false },
  );

  document.addEventListener("pointerup", (e) => {
    if (arrangeDrag) cleanArrangeDrag(true);
    if (marqueeStart) {
      document.body.classList.remove("dragging-seats");
      marqueeBox.classList.remove("show");
      if (!marqueeActive && selectionRange && !e.target.closest(".seat")) {
        selectionRange = null;
        paintSelection();
      }
      marqueeStart = null;
      marqueeActive = false;
    }
  });

  document.addEventListener("pointercancel", () => {
    cleanArrangeDrag(false);
    document.body.classList.remove("dragging-seats");
    marqueeBox.classList.remove("show");
    marqueeStart = null;
    marqueeActive = false;
  });

  function performArrangeDrop(source, target) {
    if (source.type === "range") {
      if (target.type === "waiting") return moveRangeToWaiting(source.range);
      if (target.type === "rangeTarget")
        return swapRangeWithTarget(source.range, target.top, target.left);
      return;
    }
    selectionRange = null;

    if (source.type === "seat" || source.type === "extra") {
      const srcName = getSeatVal(source);
      if (!srcName) return;
      if (target.type === "waiting") {
        recordUndo();
        setSeatVal(source, "");
        unassigned.push(srcName);
        render();
        return showToast(`${srcName} 已移至待分配区`);
      }
      if (target.type === "seat" || target.type === "extra") {
        const isSame =
          source.type === target.type &&
          (source.type === "seat"
            ? source.r === target.r && source.c === target.c
            : source.side === target.side && source.index === target.index);
        if (!isSame) {
          const tgtName = getSeatVal(target);
          recordUndo();
          setSeatVal(source, tgtName);
          setSeatVal(target, srcName);
          render();
          return showToast(tgtName ? "已交换两名学生的座位" : "已移动到空座位");
        }
      }
    }

    if (
      source.type === "waiting" &&
      (target.type === "seat" || target.type === "extra")
    ) {
      const srcName = unassigned[source.index];
      if (srcName === undefined) return;
      const displaced = getSeatVal(target);
      recordUndo();
      setSeatVal(target, srcName);
      unassigned.splice(source.index, 1);
      if (displaced) unassigned.push(displaced);
      render();
      showToast(
        displaced ? "已安排学生，原座位学生移至待分配区" : "已安排学生到座位",
      );
    }
  }

  get("printBtn").addEventListener("click", () => window.print());
  get("rotateBtn").addEventListener("click", () => {
    recordUndo();
    seats.reverse().forEach((row) => row.reverse());
    aisleGaps.reverse();
    const temp = leftExtraSeats.reverse();
    leftExtraSeats = rightExtraSeats.reverse();
    rightExtraSeats = temp;
    selectionRange = null;
    studentView = !studentView;
    render();
  });

  table.addEventListener("contextmenu", (e) => {
    if (arrangeMode) return e.preventDefault();
    const editor = e.target.closest(".seat");
    if (!editor) return;
    e.preventDefault();
    const [r, c] = [Number(editor.dataset.r), Number(editor.dataset.c)];
    if (!isInSelection(r, c)) {
      selectionRange = null;
      paintSelection();
      focusCell(r, c);
    }
    customMenu.style.top = `${Math.min(e.clientY, window.innerHeight - 150)}px`;
    customMenu.style.left = `${Math.min(e.clientX, window.innerWidth - 150)}px`;
    customMenu.classList.add("show");
  });

  document.addEventListener("click", () => customMenu.classList.remove("show"));

  menuCopy.addEventListener("click", async () => {
    customMenu.classList.remove("show");
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([getSelectedTextContent()], {
            type: "text/plain",
          }),
          "text/html": new Blob([getSelectedHtmlContent()], {
            type: "text/html",
          }),
        }),
      ]);
    } catch (_) {
      await navigator.clipboard.writeText(getSelectedTextContent());
    }
    showToast("已复制所选座位");
  });

  menuCut.addEventListener("click", async () => {
    customMenu.classList.remove("show");
    try {
      await navigator.clipboard.writeText(getSelectedTextContent());
    } catch (_) {}
    const range = selectionRange || {
      top: lastFocusedCell.r,
      bottom: lastFocusedCell.r,
      left: lastFocusedCell.c,
      right: lastFocusedCell.c,
    };
    recordUndo();
    for (let r = range.top; r <= range.bottom; r++)
      for (let c = range.left; c <= range.right; c++) seats[r][c] = "";
    selectionRange = null;
    render();
    focusCell(range.top, range.left);
    showToast("已剪切所选座位");
  });

  menuPaste.addEventListener("click", async () => {
    customMenu.classList.remove("show");
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const lines = text.replace(/\\r\\n?/g, "\\n").split("\\n");
      if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
      const matrix = lines.map((l) => l.split("\\t").map((x) => x.trim()));
      const { r: startR, c: startC } = getStartCoords();
      pasteMatrix(startR, startC, matrix);
    } catch (_) {
      showToast("粘贴失败，请使用 Ctrl+V");
    }
  });

  const addExtraSeat = (side) => {
    recordUndo();
    if (side === "left") leftExtraSeats.push("");
    else rightExtraSeats.push("");
    render();
    showToast("已添加讲台旁特座");
  };

  function shiftSeats(direction) {
    if (!arrangeMode || rows <= 0 || cols <= 0) return;
    recordUndo();
    if (direction === "up") seats.push(seats.shift());
    else if (direction === "down") seats.unshift(seats.pop());
    else if (direction === "left")
      for (let r = 0; r < rows; r++) seats[r].push(seats[r].shift());
    else if (direction === "right")
      for (let r = 0; r < rows; r++) seats[r].unshift(seats[r].pop());
    selectionRange = null;
    render();
    const labelMap = { up: "向上", down: "向下", left: "向左", right: "向右" };
    showToast(`已整班${labelMap[direction]}轮换`);
  }

  shiftControls.addEventListener("click", (e) => {
    const btn = e.target.closest(".shift-btn");
    if (btn) shiftSeats(btn.dataset.shift);
  });

  document.addEventListener("input", (e) => {
    const seatEl = e.target.closest(".extra-seat-wrapper .seat");
    if (!seatEl) return;
    const side = seatEl.dataset.side,
      index = Number(seatEl.dataset.index);
    const val = cleanText(seatEl.textContent);
    if (side === "left") leftExtraSeats[index] = val;
    if (side === "right") rightExtraSeats[index] = val;
    seatEl.classList.toggle("has-text", Boolean(val));
    const wrapper = seatEl.closest(".extra-seat-wrapper");
    const existingRm = wrapper.querySelector(".remove-extra-seat");
    if (val && existingRm) existingRm.remove();
    else if (!val && !existingRm && !arrangeMode)
      wrapper.appendChild(
        createCrossBtn("remove-extra-seat", "删除此特座姓名框"),
      );
    saveState();
  });

  const syncWideLayout = (() => {
    const wideLayoutColsInput = document.getElementById("colsInput");
    const wideLayoutPage = document.querySelector(".page");
    function updateWideLayout() {
      const currentCols = Number(wideLayoutColsInput.value) || cols || 1;
      wideLayoutPage.classList.toggle("wide-layout", currentCols > 8);
    }
    wideLayoutColsInput.addEventListener("input", updateWideLayout);
    wideLayoutColsInput.addEventListener("change", updateWideLayout);
    return updateWideLayout;
  })();

  loadState();
  render();
  syncWideLayout();
})();
