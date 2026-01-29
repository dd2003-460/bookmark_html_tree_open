/* MV3 Service Worker: side panel behavior + message broker */

chrome.runtime.onInstalled.addListener(() => {
  // 点击扩展图标自动打开 Side Panel（Chrome 原生侧边栏）
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  try {
    await chrome.sidePanel.open({ tabId: tab.id });
  } catch {
    // ignore
  }
});

// pending jump after navigation
const pendingJumpByTabId = new Map();

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== "complete") return;
  const pending = pendingJumpByTabId.get(tabId);
  if (!pending) return;
  pendingJumpByTabId.delete(tabId);
  (async () => {
    const ready = await ensureContentScript(tabId);
    if (!ready) return;
    await sendToTab(tabId, pending);
  })();
});

function getActiveTab() {
  return new Promise((resolve) => {
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        resolve(tabs?.[0] ?? null);
      });
    } catch {
      resolve(null);
    }
  });
}

function getTab(tabId) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(tab ?? null);
      });
    } catch {
      resolve(null);
    }
  });
}

function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.toString();
  } catch {
    return url || "";
  }
}

function ensureContentScript(tabId) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, { type: "CTREE_PING" }, () => {
        if (!chrome.runtime.lastError) return resolve(true);
        chrome.scripting.executeScript({ target: { tabId }, files: ["contentScript.js"] }, () => {
          resolve(!chrome.runtime.lastError);
        });
      });
    } catch {
      resolve(false);
    }
  });
}

function sendToTab(tabId, payload) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, payload, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve({ ok: true, response });
        }
      });
    } catch (e) {
      resolve({ ok: false, error: String(e?.message || e) });
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    // Relay tab push events to extension pages (side panel)
    if (msg?.type === "CTREE_TAB_PUSH") {
      if (msg.__relayed) return sendResponse({ ok: true });
      try {
        chrome.runtime.sendMessage({ ...msg, __relayed: true });
      } catch {
        // ignore
      }
      return sendResponse({ ok: true });
    }

    // Content Script -> open side panel
    if (msg?.type === "CTREE_OPEN_SIDEPANEL") {
      const tabId = sender?.tab?.id;
      if (tabId) {
        try {
          await chrome.sidePanel.open({ tabId });
        } catch {
          // ignore
        }
      }
      return sendResponse({ ok: true });
    }

    // Side Panel -> get active tab
    if (msg?.type === "CTREE_PANEL_GET_ACTIVE_TAB") {
      const tab = await getActiveTab();
      return sendResponse({ ok: true, tab: tab ? { id: tab.id, url: tab.url, title: tab.title } : null });
    }

    // Side Panel -> forward to content script in active tab (or specified tab)
    if (msg?.type === "CTREE_PANEL_TO_TAB") {
      const tabId = msg?.tabId ?? (await getActiveTab())?.id;
      if (!tabId) return sendResponse({ ok: false, error: "No active tab" });

      // Special: jump may require navigating to another URL first
      const payload = msg?.payload ?? {};
      if (payload?.type === "CTREE_JUMP_TO" && payload?.url) {
        const tab = await getTab(tabId);
        const cur = normalizeUrl(tab?.url || "");
        const next = normalizeUrl(payload.url);
        if (cur && next && cur !== next) {
          pendingJumpByTabId.set(tabId, payload);
          try {
            chrome.tabs.update(tabId, { url: payload.url });
          } catch {
            pendingJumpByTabId.delete(tabId);
            return sendResponse({ ok: false, error: "Failed to navigate tab" });
          }
          return sendResponse({ ok: true, response: { ok: true, navigating: true } });
        }
      }

      const ready = await ensureContentScript(tabId);
      if (!ready) return sendResponse({ ok: false, error: "Content script not available (可能是 chrome:// 等受限页面)" });

      const result = await sendToTab(tabId, payload);
      return sendResponse(result);
    }

    // fallback
    return sendResponse({ ok: false, error: "Unknown message" });
  })();

  // keep SW alive for async response
  return true;
});

