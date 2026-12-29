// 心智圖的節點驗證與樹狀版面。storage.js 會載入它（background 也因此載入），所以這裡不可 import 其他模組。
export const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function validateNodes(nodes) {
  const invalid = (reason) => new Error(`模型回傳的心智圖格式錯誤（${reason}），請重試。`);
  if (!Array.isArray(nodes) || !nodes.length) throw invalid("沒有節點");

  const byId = new Map();
  nodes.forEach((node, index) => {
    const id = String(node?.id || "").trim();
    const label = String(node?.label || "").replace(/\s+/g, " ").replace(CONTROL_CHARS, "").trim();
    if (!id || !label) throw invalid("節點缺少 id 或文字");
    if (byId.has(id)) throw invalid("節點 id 重複");
    byId.set(id, { id: `n${index}`, parent: String(node.parentId || "").trim(), label });
  });
  for (const node of byId.values()) {
    if (node.parent && !byId.has(node.parent)) throw invalid("父節點不存在");
  }

  const safe = new Set();
  for (const startId of byId.keys()) {
    const path = new Set();
    for (let id = startId; id && !safe.has(id); id = byId.get(id).parent) {
      if (path.has(id)) throw invalid("節點關係形成循環");
      path.add(id);
    }
    for (const id of path) safe.add(id);
  }

  return [...byId.values()].map((node) => ({
    id: node.id,
    parentId: node.parent ? byId.get(node.parent).id : "",
    label: node.label,
  }));
}

// 以詞為單位換行；中日韓文字逐字可斷，超過一行的長詞才從中切開。
export function wrapText(text, maxWidth, measure) {
  const lines = [];
  const fits = (value) => measure(value.trimEnd()) <= maxWidth;
  for (const paragraph of String(text).split("\n")) {
    let line = "";
    const tokens = paragraph.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]|[^\s\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+\s*|\s+/g) || [];
    for (const token of tokens) {
      if (line && !fits(line + token)) {
        lines.push(line.trimEnd());
        line = "";
      }
      if (fits(line + token)) {
        line += token;
        continue;
      }
      for (const char of token) {
        if (line && !fits(line + char)) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export const LINE_HEIGHT = 18;
const LABEL_MAX_WIDTH = 180;
const PADDING_X = 10;
const PADDING_Y = 6;
const GAP_X = 44;
const GAP_Y = 12;
const MARGIN = 16;

// 由左到右的樹（或森林）。nodes 必須是 validateNodes 的回傳值。
export function layoutMindmap(nodes, measure) {
  const boxes = new Map(nodes.map((node) => {
    const lines = wrapText(node.label, LABEL_MAX_WIDTH, measure);
    return [node.id, {
      ...node,
      lines,
      w: Math.ceil(Math.max(...lines.map(measure))) + PADDING_X * 2,
      h: lines.length * LINE_HEIGHT + PADDING_Y * 2,
      children: [],
      branch: -1,
    }];
  }));
  const roots = [];
  for (const box of boxes.values()) {
    if (box.parentId) boxes.get(box.parentId).children.push(box);
    else roots.push(box);
  }

  const columnWidths = [];
  let branchCount = 0;
  // 子樹高度取自身與子節點合計的較大者，父節點比子樹高時也不會重疊。
  const measureTree = (box, depth, branch) => {
    box.depth = depth;
    box.branch = branch;
    columnWidths[depth] = Math.max(columnWidths[depth] || 0, box.w);
    for (const child of box.children) measureTree(child, depth + 1, depth === 0 ? branchCount++ : branch);
    box.childrenHeight = box.children.reduce((sum, child) => sum + child.treeHeight, 0)
      + GAP_Y * Math.max(0, box.children.length - 1);
    box.treeHeight = Math.max(box.h, box.childrenHeight);
  };
  for (const root of roots) measureTree(root, 0, -1);

  const columnX = [MARGIN];
  for (let depth = 1; depth < columnWidths.length; depth += 1) {
    columnX[depth] = columnX[depth - 1] + columnWidths[depth - 1] + GAP_X;
  }
  const place = (box, top) => {
    box.x = columnX[box.depth];
    box.y = top + (box.treeHeight - box.h) / 2;
    let childTop = top + (box.treeHeight - box.childrenHeight) / 2;
    for (const child of box.children) {
      place(child, childTop);
      childTop += child.treeHeight + GAP_Y;
    }
  };
  let top = MARGIN;
  for (const root of roots) {
    place(root, top);
    top += root.treeHeight + GAP_Y;
  }

  const list = [...boxes.values()];
  return {
    boxes: list.map(({ id, parentId, label, lines, x, y, w, h, branch }) => ({ id, parentId, label, lines, x, y, w, h, branch })),
    edges: list.filter((box) => box.parentId).map((box) => ({ from: box.parentId, to: box.id })),
    width: Math.max(...list.map((box) => box.x + box.w)) + MARGIN,
    height: top - GAP_Y + MARGIN,
  };
}
