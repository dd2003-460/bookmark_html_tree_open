/* Content Script: 悬浮球 + 抓取/选区/跳转 +（可选）自动抓取 */

(function () {
  if (window.__CTREE_INSTALLED__) return;
  window.__CTREE_INSTALLED__ = true;

  const CTREE_ANCHOR_ATTR = "data-ctree-anchor";
  let autoEnabled = false;
  let autoObserver = null;
  let lastAutoFingerprint = "";

  function nowId(prefix = "ct") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function safeText(el) {
    if (!el) return "";
    const t = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    return t;
  }

  function inferRole(el) {
    const roleAttr = el.getAttribute?.("data-message-author-role");
    if (roleAttr === "user") return "user";
    if (roleAttr === "assistant") return "assistant";
    if (roleAttr === "system") return "system";

    // ChatGPT: sometimes role is on a descendant
    const roleDesc = el.querySelector?.("[data-message-author-role]")?.getAttribute?.("data-message-author-role");
    if (roleDesc === "user") return "user";
    if (roleDesc === "assistant") return "assistant";
    if (roleDesc === "system") return "system";

    // Heuristic by aria-label or common text
    const aria = (el.getAttribute?.("aria-label") || "").toLowerCase();
    if (aria.includes("assistant")) return "assistant";
    if (aria.includes("user")) return "user";
    return "unknown";
  }

  // ---- Scraper instance (从独立模块中初始化) ----
  // 注入工具函数到 Scraper 模块
  // 根据加载的模块选择：优先使用已加载的模块
  let Scraper = null;
  if (typeof scraperFull !== "undefined" && scraperFull?.createScraper) {
    Scraper = scraperFull.createScraper({ safeText, inferRole, ensureAnchor });
  } else if (typeof scraperSimple !== "undefined" && scraperSimple?.createScraper) {
    Scraper = scraperSimple.createScraper({ safeText, inferRole, ensureAnchor });
  } else {
    // 如果两个都没加载，抛出错误便于调试
    console.error("ERR: Neither scraperFull nor scraperSimple module loaded. Check manifest.json content_scripts.js array.");
    Scraper = { scrape: () => [] };
  }

  function ensureAnchor(el) {
    if (!el || !el.setAttribute) return null;
    let a = el.getAttribute(CTREE_ANCHOR_ATTR);
    if (!a) {
      a = nowId("a");
      try {
        el.setAttribute(CTREE_ANCHOR_ATTR, a);
      } catch {
        // ignore
      }
    }
    return a;
  }

  function scrapeConversation() {
    const messages = Scraper.scrape();
    return {
      page: { url: location.href, title: document.title },
      messages
    };
  }

  function getSelection() {
    const sel = window.getSelection?.();
    const text = (sel && sel.toString ? sel.toString() : "").replace(/\s+/g, " ").trim();
    let anchor = null;
    try {
      const node = sel?.anchorNode;
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      if (el) anchor = ensureAnchor(el.closest?.(`[${CTREE_ANCHOR_ATTR}]`) || el);
    } catch {
      // ignore
    }
    return {
      text,
      anchor,
      page: { url: location.href, title: document.title }
    };
  }

  function highlightAndScrollToAnchor(anchor) {
    if (!anchor) return { ok: false, error: "No anchor" };
    const el = document.querySelector(`[${CTREE_ANCHOR_ATTR}="${CSS.escape(anchor)}"]`);
    if (!el) return { ok: false, error: "Anchor not found on page (页面可能刷新了)" };

    try {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.style.outline = "2px solid #7c3aed";
      el.style.outlineOffset = "4px";
      setTimeout(() => {
        el.style.outline = "";
        el.style.outlineOffset = "";
      }, 1600);
    } catch {
      // ignore
    }
    return { ok: true };
  }

  function findAndScrollByExcerpt(excerpt) {
    const ex = String(excerpt || "").replace(/\s+/g, " ").trim();
    if (!ex) return { ok: false, error: "No excerpt" };
    // Prefer chat message blocks
    const candidates = Array.from(document.querySelectorAll(`[${CTREE_ANCHOR_ATTR}]`));
    let best = null;
    let bestScore = 0;

    // Score by inclusion and length
    for (const el of candidates) {
      const text =
        safeText(el.querySelector?.(".markdown")) ||
        safeText(el.querySelector?.('[data-testid="message-text"]')) ||
        safeText(el);
      if (!text) continue;
      if (!text.includes(ex)) continue;
      const score = Math.min(text.length, 2000);
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }

    // If not found, try a shorter excerpt
    if (!best && ex.length > 40) {
      const shorter = ex.slice(0, 40);
      for (const el of candidates) {
        const text =
          safeText(el.querySelector?.(".markdown")) ||
          safeText(el.querySelector?.('[data-testid="message-text"]')) ||
          safeText(el);
        if (!text) continue;
        if (!text.includes(shorter)) continue;
        best = el;
        break;
      }
    }

    if (best) {
      const a = ensureAnchor(best);
      return highlightAndScrollToAnchor(a);
    }

    // Fallback for selection-created nodes: scan text nodes in body (limited work)
    try {
      const needle = ex.length > 120 ? ex.slice(0, 120) : ex;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let count = 0;
      while (walker.nextNode()) {
        count++;
        if (count > 5000) break;
        const node = walker.currentNode;
        const txt = String(node.nodeValue || "").replace(/\s+/g, " ").trim();
        if (!txt) continue;
        if (!txt.includes(needle)) continue;
        const el = node.parentElement;
        if (!el) continue;
        const a = ensureAnchor(el);
        return highlightAndScrollToAnchor(a);
      }
    } catch {
      // ignore
    }

    return { ok: false, error: "Excerpt not found on page" };
  }

  function sendAutoUpdateIfChanged() {
    if (!autoEnabled) return;
    const data = scrapeConversation();
    const fp = JSON.stringify({
      url: data.page.url,
      n: data.messages.length,
      tail: data.messages.slice(-3).map((m) => m.excerpt)
    });
    if (fp === lastAutoFingerprint) return;
    lastAutoFingerprint = fp;
    try {
      chrome.runtime.sendMessage({ type: "CTREE_TAB_PUSH", event: "AUTO_SCRAPE", data });
    } catch {
      // ignore
    }
  }

  function enableAutoScrape(enable) {
    autoEnabled = !!enable;
    if (!autoEnabled) {
      if (autoObserver) autoObserver.disconnect();
      autoObserver = null;
      return { ok: true, enabled: false };
    }

    if (autoObserver) autoObserver.disconnect();
    autoObserver = new MutationObserver(() => {
      // debounce-ish
      setTimeout(sendAutoUpdateIfChanged, 350);
    });
    autoObserver.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
    setTimeout(sendAutoUpdateIfChanged, 400);
    return { ok: true, enabled: true };
  }

  // --- Floating ball ---
  function createFab() {
    const existing = document.getElementById("ctree-fab");
    if (existing) return existing;

    const fab = document.createElement("div");
    fab.id = "ctree-fab";
    fab.setAttribute("role", "button");
    fab.setAttribute("title", "ChatTree：点击打开侧边栏；Shift+点击抓取");
    fab.textContent = "T";

    Object.assign(fab.style, {
      position: "fixed",
      right: "18px",
      bottom: "18px",
      width: "44px",
      height: "44px",
      borderRadius: "999px",
      background: "rgba(124,58,237,0.92)",
      color: "#fff",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial",
      fontWeight: "700",
      cursor: "pointer",
      zIndex: "2147483647",
      boxShadow: "0 10px 28px rgba(0,0,0,0.25)",
      userSelect: "none"
    });

    let dragging = false;
    let startX = 0, startY = 0;
    let startRight = 18, startBottom = 18;

    fab.addEventListener("pointerdown", (e) => {
      dragging = true;
      fab.setPointerCapture(e.pointerId);
      startX = e.clientX;
      startY = e.clientY;
      startRight = parseFloat(fab.style.right) || 18;
      startBottom = parseFloat(fab.style.bottom) || 18;
    });

    fab.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      fab.style.right = `${Math.max(6, startRight - dx)}px`;
      fab.style.bottom = `${Math.max(6, startBottom - dy)}px`;
    });

    fab.addEventListener("pointerup", (e) => {
      if (!dragging) return;
      dragging = false;
      try { fab.releasePointerCapture(e.pointerId); } catch {}
    });

    fab.addEventListener("click", (e) => {
      // 如果刚拖动过，click 可能仍会触发：做一个微小阈值保护
      if (dragging) return;
      if (e.shiftKey) {
        const data = scrapeConversation();
        try {
          chrome.runtime.sendMessage({ type: "CTREE_TAB_PUSH", event: "MANUAL_SCRAPE", data });
        } catch {}
        return;
      }
      try {
        chrome.runtime.sendMessage({ type: "CTREE_OPEN_SIDEPANEL" });
      } catch {}
    });

    document.documentElement.appendChild(fab);
    return fab;
  }

  // 某些页面（如 ChatGPT）会频繁重绘，尝试容错性地保持悬浮球存在
  try {
    createFab();
    const keepAlive = new MutationObserver(() => createFab());
    keepAlive.observe(document.documentElement || document.body, { childList: true, subtree: true });
  } catch {
    // ignore
  }

  // --- Message API ---
  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === "CTREE_PING") return sendResponse({ ok: true });

      if (msg?.type === "CTREE_GET_SELECTION") {
        return sendResponse({ ok: true, selection: getSelection() });
      }

      if (msg?.type === "CTREE_SCRAPE") {
        return sendResponse({ ok: true, data: scrapeConversation() });
      }

      if (msg?.type === "CTREE_JUMP_TO") {
        const anchor = msg?.anchor || null;
        const excerpt = msg?.excerpt || null;
        if (anchor) {
          const r = highlightAndScrollToAnchor(anchor);
          if (r.ok) return sendResponse(r);
        }
        if (excerpt) return sendResponse(findAndScrollByExcerpt(excerpt));
        return sendResponse({ ok: false, error: "No anchor/excerpt" });
      }

      if (msg?.type === "CTREE_ENABLE_AUTO_SCRAPE") {
        return sendResponse(enableAutoScrape(!!msg?.enable));
      }

      sendResponse({ ok: false, error: "Unknown message" });
      return true;  // 保持连接打开以处理异步响应
    });
  } catch {
    // ignore
  }
})();

