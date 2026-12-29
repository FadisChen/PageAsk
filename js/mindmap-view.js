// 心智圖的 SVG 繪製、縮放平移與匯出。
import { layoutMindmap, LINE_HEIGHT, wrapText } from "./mindmap-layout.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const FONT_FAMILY = '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
const PNG_MAX_SIDE = 8000;
const PNG_MAX_PIXELS = 16_700_000;

function measurer(size) {
  const context = document.createElement("canvas").getContext("2d");
  context.font = `${size}px ${FONT_FAMILY}`;
  return (text) => context.measureText(text).width;
}

function element(name, attributes = {}, text) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

// 黃金角分散色相，讓相鄰分支容易分辨。
const branchColor = (branch) => `hsl(${(branch * 137.5) % 360}, 55%, 42%)`;

function drawMap(layout) {
  const group = element("g", { "font-family": FONT_FAMILY, "font-size": 12, fill: "#18231f" });
  const boxes = new Map(layout.boxes.map((box) => [box.id, box]));
  for (const { from, to } of layout.edges) {
    const a = boxes.get(from);
    const b = boxes.get(to);
    const x1 = a.x + a.w;
    const y1 = a.y + a.h / 2;
    const y2 = b.y + b.h / 2;
    const middle = (x1 + b.x) / 2;
    group.append(element("path", {
      d: `M ${x1} ${y1} C ${middle} ${y1}, ${middle} ${y2}, ${b.x} ${y2}`,
      fill: "none", stroke: branchColor(b.branch), "stroke-width": 1.5, "stroke-opacity": 0.55,
    }));
  }
  for (const box of layout.boxes) {
    const root = !box.parentId;
    group.append(element("rect", {
      x: box.x, y: box.y, width: box.w, height: box.h, rx: 8,
      fill: root ? "#d8e8e1" : "#fffaf0", stroke: root ? "#173f3a" : branchColor(box.branch), "stroke-width": 1.5,
    }));
    const text = element("text", { "text-anchor": "middle" });
    box.lines.forEach((line, index) => {
      text.append(element("tspan", { x: box.x + box.w / 2, y: box.y + 6 + 13 + index * LINE_HEIGHT }, line));
    });
    group.append(text);
  }
  return group;
}

// 在 container 畫出心智圖，支援拖曳、滾輪與雙指縮放。
export function renderMindmap(container, record) {
  const layout = layoutMindmap(record.nodes, measurer(12));
  const svg = element("svg", { width: "100%", height: "100%", role: "img", "aria-label": `心智圖：${record.title}` });
  svg.append(drawMap(layout));
  container.replaceChildren(svg);

  const view = {};
  const apply = () => svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
  const fit = () => {
    Object.assign(view, { x: 0, y: 0, w: layout.width, h: layout.height });
    apply();
  };
  const toView = (clientX, clientY) => new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM().inverse());
  const zoom = (factor, clientX, clientY) => {
    const width = Math.min(layout.width * 4, Math.max(100, view.w * factor));
    const ratio = width / view.w;
    const point = toView(clientX, clientY);
    Object.assign(view, {
      x: point.x - (point.x - view.x) * ratio,
      y: point.y - (point.y - view.y) * ratio,
      w: width,
      h: view.h * ratio,
    });
    apply();
  };
  const pan = (from, to) => {
    const a = toView(from.x, from.y);
    const b = toView(to.x, to.y);
    view.x += a.x - b.x;
    view.y += a.y - b.y;
    apply();
  };

  const pointers = new Map();
  svg.addEventListener("pointerdown", (event) => {
    svg.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });
  svg.addEventListener("pointermove", (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, next);
    if (!other) return pan(previous, next);
    const before = Math.hypot(previous.x - other.x, previous.y - other.y);
    const after = Math.hypot(next.x - other.x, next.y - other.y);
    const centre = (point) => ({ x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 });
    pan(centre(previous), centre(next));
    if (before && after) zoom(before / after, centre(next).x, centre(next).y);
  });
  const release = (event) => pointers.delete(event.pointerId);
  svg.addEventListener("pointerup", release);
  svg.addEventListener("pointercancel", release);
  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    zoom(Math.exp(event.deltaY * 0.0015), event.clientX, event.clientY);
  }, { passive: false });

  fit();
  return { fit };
}

// 匯出用的完整 SVG（不受目前縮放影響）。
export function buildExportSvg(record, { includeSummary = true } = {}) {
  const layout = layoutMindmap(record.nodes, measurer(12));
  const width = Math.ceil(Math.max(layout.width, includeSummary ? 500 : 0));
  const lines = includeSummary && record.summary ? wrapText(record.summary, width - 32, measurer(15)) : [];
  const summaryHeight = lines.length ? lines.length * 24 + 24 : 0;
  const height = Math.ceil(summaryHeight + layout.height);
  const svg = element("svg", { xmlns: SVG_NS, width, height, viewBox: `0 0 ${width} ${height}` });
  svg.append(element("rect", { width, height, fill: "#ffffff" }));
  if (lines.length) {
    const text = element("text", { "font-family": FONT_FAMILY, "font-size": 15, fill: "#18231f" });
    lines.forEach((line, index) => text.append(element("tspan", { x: 16, y: 30 + index * 24 }, line)));
    svg.append(text);
  }
  const map = drawMap(layout);
  map.setAttribute("transform", `translate(0, ${summaryHeight})`);
  svg.append(map);
  return { text: new XMLSerializer().serializeToString(svg), width, height };
}

export function svgBlob(record) {
  return new Blob([buildExportSvg(record).text], { type: "image/svg+xml;charset=utf-8" });
}

export function pngScale(width, height) {
  return Math.min(2, PNG_MAX_SIDE / width, PNG_MAX_SIDE / height, Math.sqrt(PNG_MAX_PIXELS / (width * height)));
}

export async function pngBlob(record) {
  const { text, width, height } = buildExportSvg(record, { includeSummary: false });
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = pngScale(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(width * scale);
    canvas.height = Math.floor(height * scale);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("圖片太大，無法產生 PNG，請改下載 SVG。");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
