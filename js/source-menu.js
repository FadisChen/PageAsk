// 閱讀來源的下拉選單：一顆「加入／更換來源」按鈕，點開後列出加入方式。
// 選單項目沿用各頁原本的按鈕與事件，這裡只負責開關、鍵盤操作與點外面關閉。
export function setupSourceMenu({ toggle, list }) {
  const items = () => [...list.querySelectorAll('[role="menuitem"]')].filter((item) => !item.disabled);

  function isOpen() {
    return !list.classList.contains("is-hidden");
  }

  function open({ focusFirst = false } = {}) {
    if (toggle.disabled || isOpen()) return;
    list.classList.remove("is-hidden");
    toggle.setAttribute("aria-expanded", "true");
    if (focusFirst) items()[0]?.focus();
  }

  function close({ restoreFocus = false } = {}) {
    if (!isOpen()) return;
    list.classList.add("is-hidden");
    toggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) toggle.focus();
  }

  toggle.addEventListener("click", () => (isOpen() ? close() : open()));
  toggle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    open({ focusFirst: true });
  });

  // 選了某個項目後先關閉選單，項目自己的 click handler 照常執行。
  list.addEventListener("click", (event) => {
    if (event.target.closest('[role="menuitem"]')) close();
  });
  list.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close({ restoreFocus: true });
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const enabled = items();
    if (!enabled.length) return;
    const index = enabled.indexOf(document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    enabled[(index + step + enabled.length) % enabled.length].focus();
  });

  document.addEventListener("pointerdown", (event) => {
    if (!toggle.contains(event.target) && !list.contains(event.target)) close();
  });
  document.addEventListener("focusin", (event) => {
    if (!toggle.contains(event.target) && !list.contains(event.target)) close();
  });

  return { open, close, isOpen };
}
