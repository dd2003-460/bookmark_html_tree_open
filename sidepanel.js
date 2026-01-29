/* Side Panel UI (no framework): 对话树 CRUD + 持久化 + 抓取/选区 + 导入导出 */

(function () {
  const KEY = "ctree_state_v1";
  const META_KEY = "ctree_meta_v1";
  const VERSION = 1;

  const elSubtitle = document.getElementById("subtitle");
  const elModeChip = document.getElementById("modeChip");
  const elTree = document.getElementById("tree");
  const elTreeViewport = document.getElementById("treeViewport");
  const elDetail = document.getElementById("detail");
  const elToast = document.getElementById("toast");
  const elModalRoot = document.getElementById("modalRoot");

  const btnScrape = document.getElementById("btnScrape");
  const btnFromSelection = document.getElementById("btnFromSelection");
  const btnAddChild = document.getElementById("btnAddChild");
  const btnDeleteSelected = document.getElementById("btnDeleteSelected");
  const btnMoveSelected = document.getElementById("btnMoveSelected");
  const btnOpenFull = document.getElementById("btnOpenFull");
  const btnImport = document.getElementById("btnImport");
  const btnExport = document.getElementById("btnExport");
  const btnSettings = document.getElementById("btnSettings");
  const btnCollapseAll = document.getElementById("btnCollapseAll");
  const btnExpandAll = document.getElementById("btnExpandAll");
  const btnRename = document.getElementById("btnRename");
  const btnJump = document.getElementById("btnJump");
  const btnToggleDetail = document.getElementById("btnToggleDetail");
  const elDetailCard = document.getElementById("detailCard");

  const qs = new URLSearchParams(location.search);
  const MODE = (() => {
    if (qs.get("mode") === "demo") return "demo";
    const isExt = typeof chrome !== "undefined" && !!chrome.runtime?.id && location.protocol.startsWith("chrome-extension");
    return isExt ? "ext" : "local";
  })();
  elModeChip.textContent = MODE === "ext" ? "EXT" : MODE === "demo" ? "DEMO" : "LOCAL";

  function nowIso() {
    return new Date().toISOString();
  }
  function id(prefix = "n") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function clamp(s, n) {
    if (!s) return "";
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  }
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function readMeta() {
    try {
      const raw = localStorage.getItem(META_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }
  function writeMeta(next) {
    try {
      localStorage.setItem(META_KEY, JSON.stringify(next || {}));
    } catch {
      // ignore
    }
  }

  function getStorageBackend() {
    // demo/local always localStorage
    if (MODE !== "ext") return "localStorage";
    const meta = readMeta();
    return meta?.storageBackend === "localStorage" ? "localStorage" : "chrome";
  }

  // ---- Storage adapter ----
  async function storageGet(key) {
    const backend = getStorageBackend();
    if (backend === "chrome" && MODE === "ext" && chrome.storage?.local) {
      const res = await chrome.storage.local.get([key]);
      return res?.[key] ?? null;
    }
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async function storageSet(key, value) {
    const backend = getStorageBackend();
    if (backend === "chrome" && MODE === "ext" && chrome.storage?.local) {
      await chrome.storage.local.set({ [key]: value });
      return;
    }
    localStorage.setItem(key, JSON.stringify(value));
  }

  // ---- Messaging adapter ----
  const demoBridge = (() => {
    let seq = 1;
    const pending = new Map();

    function onMessage(ev) {
      const msg = ev.data;
      if (!msg || msg.__ctree !== true) return;
      if (msg.kind !== "RES") return;
      const p = pending.get(msg.reqId);
      if (!p) return;
      pending.delete(msg.reqId);
      p.resolve(msg.payload);
    }
    window.addEventListener("message", onMessage);

    function request(payload) {
      const reqId = `${Date.now()}_${seq++}`;
      const p = new Promise((resolve, reject) => pending.set(reqId, { resolve, reject }));
      window.parent.postMessage({ __ctree: true, kind: "REQ", reqId, payload }, "*");
      return p;
    }
    return { request };
  })();

  async function getActiveTab() {
    if (MODE !== "ext") return { id: null, url: null, title: "Demo/Local" };
    const res = await chrome.runtime.sendMessage({ type: "CTREE_PANEL_GET_ACTIVE_TAB" });
    return res?.tab ?? { id: null, url: null, title: null };
  }

  async function sendToTab(payload, tabId) {
    if (MODE === "ext") {
      const res = await chrome.runtime.sendMessage({ type: "CTREE_PANEL_TO_TAB", tabId, payload });
      return res;
    }
    if (MODE === "demo") {
      return demoBridge.request({ type: "PANEL_TO_PAGE", payload });
    }
    // local standalone: no page to talk to
    return { ok: false, error: "LOCAL 模式：没有网页上下文（请用 demo/index.html 或加载插件）" };
  }

  // ---- App state ----
  const state = {
    version: VERSION,
    rootId: "root",
    nodes: {},
    expanded: {},
    selectedId: "root",
    checked: {},
    detailVisible: true
  };

  // ---- Tree viewport pan (mouse drag) ----
  function attachTreePan() {
    if (!elTreeViewport) return;
    let panning = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    function shouldStartPan(e) {
      // allow pan when:
      // - middle button, or right button
      // - left button on empty area (not on a nodeRow / button / input)
      if (e.button === 1 || e.button === 2) return true;
      if (e.button !== 0) return false;
      if (e.target?.closest?.(".nodeRow")) return false;
      if (e.target?.closest?.("button,input,textarea,a,label")) return false;
      return true;
    }

    elTreeViewport.addEventListener("mousedown", (e) => {
      if (!shouldStartPan(e)) return;
      panning = true;
      startX = e.clientX;
      startY = e.clientY;
      startLeft = elTreeViewport.scrollLeft;
      startTop = elTreeViewport.scrollTop;
      elTreeViewport.style.cursor = "grabbing";
      try { e.preventDefault(); } catch {}
    });
    window.addEventListener("mousemove", (e) => {
      if (!panning) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      elTreeViewport.scrollLeft = startLeft - dx;
      elTreeViewport.scrollTop = startTop - dy;
    });
    window.addEventListener("mouseup", () => {
      if (!panning) return;
      panning = false;
      elTreeViewport.style.cursor = "";
    });
    // Ensure wheel ALWAYS scrolls this viewport (vertical by default, shift->horizontal),
    // and prevent outer containers stealing the wheel.
    elTreeViewport.addEventListener(
      "wheel",
      (e) => {
        const dx = e.deltaX || 0;
        const dy = e.deltaY || 0;
        if (e.shiftKey && dy) {
          elTreeViewport.scrollLeft += dy;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (dy) {
          elTreeViewport.scrollTop += dy;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (dx) {
          elTreeViewport.scrollLeft += dx;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { passive: false }
    );
  }

  function ensureInitialState() {
    if (!state.nodes[state.rootId]) {
      state.nodes[state.rootId] = {
        id: state.rootId,
        parentId: null,
        title: "对话树",
        content: "",
        children: [],
        source: null,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      state.expanded[state.rootId] = true;
    }
  }

  function getNode(id0) {
    return state.nodes[id0] || null;
  }

  function isDescendant(childId, ancestorId) {
    let cur = getNode(childId);
    while (cur && cur.parentId) {
      if (cur.parentId === ancestorId) return true;
      cur = getNode(cur.parentId);
    }
    return false;
  }

  function normalizeSelectionId(id0) {
    if (!id0 || !state.nodes[id0]) return state.rootId;
    return id0;
  }

  function addNode({ parentId, title, content, source }) {
    const pid = normalizeSelectionId(parentId);
    const parent = getNode(pid);
    if (!parent) return null;
    const nid = id("n");
    state.nodes[nid] = {
      id: nid,
      parentId: pid,
      title: title || "新分支",
      content: content || "",
      children: [],
      source: source || null,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    parent.children.push(nid);
    parent.updatedAt = nowIso();
    state.expanded[pid] = true;
    state.selectedId = nid;
    return nid;
  }

  function renameNode(nodeId, title) {
    const n = getNode(nodeId);
    if (!n) return false;
    n.title = title || n.title;
    n.updatedAt = nowIso();
    return true;
  }

  function updateNodeContent(nodeId, content) {
    const n = getNode(nodeId);
    if (!n) return false;
    n.content = content ?? "";
    n.updatedAt = nowIso();
    return true;
  }

  function removeSubtree(nodeId) {
    const n = getNode(nodeId);
    if (!n || nodeId === state.rootId) return false;

    // remove from parent children
    const p = getNode(n.parentId);
    if (p) p.children = p.children.filter((id1) => id1 !== nodeId);

    // remove descendants
    const stack = [nodeId];
    while (stack.length) {
      const curId = stack.pop();
      const cur = getNode(curId);
      if (!cur) continue;
      for (const c of cur.children || []) stack.push(c);
      delete state.nodes[curId];
      delete state.expanded[curId];
      delete state.checked[curId];
    }

    state.selectedId = state.rootId;
    return true;
  }

  function removeMany(ids) {
    const unique = Array.from(new Set(ids)).filter((x) => x && x !== state.rootId && !!state.nodes[x]);
    // prevent deleting parent and child both by processing deepest first
    unique.sort((a, b) => (isDescendant(a, b) ? -1 : isDescendant(b, a) ? 1 : 0));
    for (const nid of unique) {
      if (state.nodes[nid]) removeSubtree(nid);
    }
  }

  function detachFromParent(nodeId) {
    const n = getNode(nodeId);
    if (!n || !n.parentId) return;
    const p = getNode(n.parentId);
    if (!p) return;
    p.children = (p.children || []).filter((x) => x !== nodeId);
    p.updatedAt = nowIso();
  }

  function moveNodes(nodeIds, targetParentId) {
    const targetId = normalizeSelectionId(targetParentId);
    if (!state.nodes[targetId]) return { ok: false, error: "目标节点不存在" };

    const unique = Array.from(new Set(nodeIds || []))
      .filter((x) => x && x !== state.rootId && !!state.nodes[x])
      .filter((x) => x !== targetId);
    if (!unique.length) return { ok: false, error: "没有可移动的节点" };

    // prevent cycles: cannot move a node into itself/its descendants
    for (const nid of unique) {
      if (isDescendant(targetId, nid)) {
        return { ok: false, error: "不能把节点移动到自己的子树里" };
      }
    }

    // remove parent/child duplication by only moving top-most selections
    const topMost = unique.filter((nid) => !unique.some((other) => other !== nid && isDescendant(nid, other)));

    // detach then append
    for (const nid of topMost) detachFromParent(nid);
    const target = getNode(targetId);
    target.children = target.children || [];
    for (const nid of topMost) {
      state.nodes[nid].parentId = targetId;
      state.nodes[nid].updatedAt = nowIso();
      target.children.push(nid);
    }
    target.updatedAt = nowIso();
    state.expanded[targetId] = true;
    state.selectedId = targetId;
    return { ok: true, moved: topMost.length };
  }

  function toggleExpanded(nodeId) {
    state.expanded[nodeId] = !state.expanded[nodeId];
  }

  function setAllExpanded(expand) {
    for (const id0 of Object.keys(state.nodes)) state.expanded[id0] = !!expand;
  }

  function checkedIds() {
    return Object.keys(state.checked).filter((k) => state.checked[k]);
  }

  // ---- Persistence ----
  async function load() {
    const saved = await storageGet(KEY);
    if (saved && saved.version === VERSION && saved.nodes && saved.rootId) {
      state.version = saved.version;
      state.rootId = saved.rootId;
      state.nodes = saved.nodes;
      state.expanded = saved.expanded || {};
      state.selectedId = saved.selectedId || state.rootId;
      state.checked = saved.checked || {};
      state.detailVisible = saved.detailVisible !== false;
    }
    ensureInitialState();
  }

  let saveTimer = null;
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = null;
      await storageSet(KEY, {
        version: VERSION,
        rootId: state.rootId,
        nodes: state.nodes,
        expanded: state.expanded,
        selectedId: state.selectedId,
        checked: state.checked,
        detailVisible: state.detailVisible
      });
    }, 120);
  }

  // ---- Toast & Modals ----
  function toast(msg, ms = 2400, opts = {}) {
    elToast.textContent = msg;
    elToast.classList.add("show");
    if (opts.onClick) {
      elToast.style.cursor = "pointer";
      elToast.onclick = () => opts.onClick();
    } else {
      elToast.style.cursor = "";
      elToast.onclick = null;
    }
    setTimeout(() => elToast.classList.remove("show"), ms);
  }

  function closeModal() {
    elModalRoot.innerHTML = "";
  }

  function openModal(title, bodyEl) {
    closeModal();
    const backdrop = document.createElement("div");
    backdrop.className = "modalBackdrop";
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal();
    });
    const modal = document.createElement("div");
    modal.className = "modal";
    const header = document.createElement("div");
    header.className = "modalHeader";
    const t = document.createElement("div");
    t.className = "t";
    t.textContent = title;
    const closeBtn = document.createElement("button");
    closeBtn.className = "btn btnSmall";
    closeBtn.textContent = "关闭";
    closeBtn.onclick = closeModal;
    header.appendChild(t);
    header.appendChild(closeBtn);
    const body = document.createElement("div");
    body.className = "modalBody";
    body.appendChild(bodyEl);
    modal.appendChild(header);
    modal.appendChild(body);
    backdrop.appendChild(modal);
    elModalRoot.appendChild(backdrop);
  }

  function confirmModal(title, message) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `
        <div class="muted wrap">${message}</div>
        <div class="hr"></div>
        <div class="row">
          <button class="btn btnDanger" id="ok">确认</button>
          <button class="btn" id="cancel">取消</button>
        </div>
      `;
      openModal(title, wrap);
      wrap.querySelector("#ok").onclick = () => { closeModal(); resolve(true); };
      wrap.querySelector("#cancel").onclick = () => { closeModal(); resolve(false); };
    });
  }

  function promptModal(title, { label, placeholder, value, multiline } = {}) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      const lab = document.createElement("div");
      lab.className = "muted small";
      lab.textContent = label || "请输入";
      const input = multiline ? document.createElement("textarea") : document.createElement("input");
      if (!multiline) input.type = "text";
      input.placeholder = placeholder || "";
      input.value = value || "";
      input.style.marginTop = "8px";
      const row = document.createElement("div");
      row.className = "row";
      row.style.marginTop = "12px";
      const ok = document.createElement("button");
      ok.className = "btn btnPrimary";
      ok.textContent = "确定";
      const cancel = document.createElement("button");
      cancel.className = "btn";
      cancel.textContent = "取消";
      row.appendChild(ok);
      row.appendChild(cancel);
      wrap.appendChild(lab);
      wrap.appendChild(input);
      wrap.appendChild(row);
      openModal(title, wrap);
      setTimeout(() => input.focus(), 30);
      ok.onclick = () => { const v = input.value; closeModal(); resolve(v); };
      cancel.onclick = () => { closeModal(); resolve(null); };
    });
  }

  // ---- Rendering ----
  function renderTree() {
    elTree.innerHTML = "";
    const root = getNode(state.rootId);
    if (!root) return;

    const ul = document.createElement("ul");
    ul.appendChild(renderNodeLi(root.id));
    elTree.appendChild(ul);
  }

  function renderNodeLi(nodeId) {
    const n = getNode(nodeId);
    const li = document.createElement("li");
    if (!n) return li;

    const row = document.createElement("div");
    row.className = "nodeRow" + (state.selectedId === nodeId ? " selected" : "");
    row.setAttribute("draggable", nodeId !== state.rootId ? "true" : "false");
    row.dataset.nodeId = nodeId;

    const hasChildren = (n.children || []).length > 0;
    const twisty = document.createElement("div");
    twisty.className = "twisty" + (!hasChildren ? " hidden" : "");
    twisty.textContent = state.expanded[nodeId] ? "▾" : "▸";
    twisty.onclick = (e) => {
      e.stopPropagation();
      if (!hasChildren) return;
      toggleExpanded(nodeId);
      scheduleSave();
      renderTree();
    };

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!state.checked[nodeId];
    cb.onclick = (e) => e.stopPropagation();
    cb.onchange = () => {
      state.checked[nodeId] = cb.checked;
      scheduleSave();
    };

    const title = document.createElement("div");
    title.className = "title";
    title.textContent = n.title || "(未命名)";

    const meta = document.createElement("div");
    meta.className = "meta";
    const role = n.source?.role ? String(n.source.role) : "";
    meta.textContent = role ? role : "";

    row.onclick = () => {
      state.selectedId = nodeId;
      scheduleSave();
      renderTree();
      renderDetail();
    };

    // hover preview
    row.onmouseenter = () => showHover(nodeId);
    row.onmousemove = (e) => moveHover(e);
    row.onmouseleave = () => hideHover();

    // drag & drop move (drop onto a node => move under that node)
    row.ondragstart = (e) => {
      if (nodeId === state.rootId) return;
      row.classList.add("dragging");
      const checked = checkedIds();
      const moveIds = checked.includes(nodeId) ? checked : [nodeId];
      e.dataTransfer.effectAllowed = "move";
      try {
        e.dataTransfer.setData("text/plain", JSON.stringify({ type: "CTREE_MOVE", ids: moveIds }));
      } catch {
        // ignore
      }
    };
    row.ondragend = () => {
      row.classList.remove("dragging");
      cleanupDragOver();
    };
    row.ondragover = (e) => {
      e.preventDefault();
      row.classList.add("dragOver");
      e.dataTransfer.dropEffect = "move";
    };
    row.ondragleave = () => row.classList.remove("dragOver");
    row.ondrop = async (e) => {
      e.preventDefault();
      row.classList.remove("dragOver");
      let payload = null;
      try { payload = JSON.parse(e.dataTransfer.getData("text/plain") || ""); } catch {}
      if (payload?.type !== "CTREE_MOVE") return;
      const ids = payload.ids || [];
      const ok = await confirmModal("移动确认", `将移动 ${ids.length} 个节点到：\n「${n.title}」\n\n确定继续吗？`);
      if (!ok) return;
      const result = moveNodes(ids, nodeId);
      if (!result.ok) return toast(`移动失败：${result.error}`, 3600);
      // clear checks after move
      for (const k of Object.keys(state.checked)) state.checked[k] = false;
      scheduleSave();
      renderTree();
      renderDetail();
      toast(`已移动 ${result.moved} 个节点`);
    };

    row.appendChild(twisty);
    row.appendChild(cb);
    row.appendChild(title);
    if (meta.textContent) row.appendChild(meta);
    li.appendChild(row);

    if (hasChildren && state.expanded[nodeId]) {
      const ul = document.createElement("ul");
      for (const cid of n.children) ul.appendChild(renderNodeLi(cid));
      li.appendChild(ul);
    }
    return li;
  }

  function renderDetail() {
    const n = getNode(state.selectedId);
    if (!n) {
      elDetail.innerHTML = `<div class="muted">未选择节点</div>`;
      return;
    }

    const src = n.source || {};
    const url = src.url || "";
    const anchor = src.anchor || "";

    elDetail.innerHTML = "";

    // Transcript view for scraped conversations / turns:
    const transcriptEl = renderTranscriptIfPossible(n);
    if (transcriptEl) elDetail.appendChild(transcriptEl);
    const t = document.createElement("div");
    t.style.fontWeight = "800";
    t.textContent = n.title || "(未命名)";

    const info = document.createElement("div");
    info.className = "muted small";
    info.style.marginTop = "6px";
    info.innerHTML = `
      <div>创建：<span class="mono">${n.createdAt || ""}</span></div>
      <div>更新：<span class="mono">${n.updatedAt || ""}</span></div>
      ${url ? `<div>URL：<span class="mono">${clamp(url, 90)}</span></div>` : ""}
      ${anchor ? `<div>Anchor：<span class="mono">${anchor}</span></div>` : ""}
    `;

    const field = document.createElement("div");
    field.className = "field";
    const lab = document.createElement("label");
    lab.textContent = "内容（可编辑）";
    const ta = document.createElement("textarea");
    ta.value = n.content || "";
    const saveBtn = document.createElement("button");
    saveBtn.className = "btn btnSmall btnPrimary";
    saveBtn.textContent = "保存内容";
    saveBtn.onclick = async () => {
      const next = ta.value ?? "";
      if (next === (n.content || "")) return toast("内容未变化");
      const ok = await confirmModal("确认保存", "确定保存本次内容修改吗？");
      if (!ok) return;
      updateNodeContent(n.id, next);
      scheduleSave();
      toast("已保存");
      renderDetail();
    };
    field.appendChild(lab);
    field.appendChild(ta);
    field.appendChild(saveBtn);

    const row = document.createElement("div");
    row.className = "row";
    row.style.marginTop = "10px";
    const addChildBtn = document.createElement("button");
    addChildBtn.className = "btn btnSmall";
    addChildBtn.textContent = "新增子分支";
    addChildBtn.onclick = () => onAddChild();
    const fromSelBtn = document.createElement("button");
    fromSelBtn.className = "btn btnSmall btnGood";
    fromSelBtn.textContent = "从选中文本建分支";
    fromSelBtn.onclick = () => onFromSelection();
    row.appendChild(addChildBtn);
    row.appendChild(fromSelBtn);

    elDetail.appendChild(t);
    elDetail.appendChild(info);
    elDetail.appendChild(field);
    elDetail.appendChild(row);
  }

  function renderTranscriptIfPossible(node) {
    if (!node) return null;
    const kind = node?.source?.kind || "";
    const hasChildren = (node.children || []).length > 0;
    if (!hasChildren) return null;
    // show transcript for conversation root or turn node
    if (!(kind === "scrape" || kind === "turn")) return null;

    const wrap = document.createElement("div");
    wrap.className = "transcript";
    for (const cid of node.children) {
      const c = getNode(cid);
      if (!c) continue;
      const role = c?.source?.role || (c.title?.startsWith("用户") ? "user" : c.title?.startsWith("AI") ? "assistant" : "unknown");
      const bubble = document.createElement("div");
      bubble.className = "bubble " + (role === "user" ? "user" : role === "assistant" ? "assistant" : "");
      const r = document.createElement("div");
      r.className = "r";
      r.textContent = role === "user" ? "用户" : role === "assistant" ? "AI" : "内容";
      const t = document.createElement("div");
      t.className = "t";
      t.textContent = (c.content || "").trim() || "（空）";
      bubble.appendChild(r);
      bubble.appendChild(t);
      wrap.appendChild(bubble);
    }
    return wrap;
  }

  // ---- Import/Export ----
  function downloadJson(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 800);
  }

  function exportTree() {
    const payload = {
      version: VERSION,
      exportedAt: nowIso(),
      rootId: state.rootId,
      nodes: state.nodes
    };
    downloadJson(`chat-tree-${Date.now()}.json`, payload);
    toast("已导出 JSON");
  }

  async function importJsonObject(obj) {
    if (!obj || !obj.nodes || !obj.rootId) {
      toast("JSON 格式不正确");
      return;
    }
    const ok = await confirmModal("导入确认", "导入会覆盖当前数据（不可撤销）。确定继续吗？");
    if (!ok) return;
    state.rootId = obj.rootId;
    state.nodes = obj.nodes;
    state.expanded = { [state.rootId]: true };
    state.selectedId = state.rootId;
    state.checked = {};
    ensureInitialState();
    scheduleSave();
    renderTree();
    renderDetail();
    toast("导入完成");
  }

  async function importTextLines(text) {
    const lines = (text || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return toast("没有可导入的文本行");
    const pid = normalizeSelectionId(state.selectedId);
    for (const line of lines) {
      addNode({ parentId: pid, title: clamp(line, 40), content: line, source: { kind: "text_import" } });
    }
    scheduleSave();
    renderTree();
    renderDetail();
    toast(`已导入 ${lines.length} 行`);
  }

  // ---- Actions ----
  async function onScrape() {
    if (MODE === "local") {
      const data = {
        page: { url: "local://sidepanel", title: "本地模拟抓取" },
        messages: [
          { role: "user", text: "（模拟）用户：我想要一个对话树插件，侧边栏不被 CSP 影响。", anchor: null, excerpt: "（模拟）用户：我想要一个对话树插件…" },
          { role: "assistant", text: "（模拟）AI：用 Side Panel（chrome-extension://）最稳，天然绕开网页 CSP。", anchor: null, excerpt: "（模拟）AI：用 Side Panel 最稳…" },
          { role: "user", text: "（模拟）用户：需要从选中文本创建分支，并能导出 JSON。", anchor: null, excerpt: "（模拟）用户：需要从选中文本创建分支…" },
          { role: "assistant", text: "（模拟）AI：可以。并用 localStorage/chrome.storage.local 做持久化。", anchor: null, excerpt: "（模拟）AI：可以，并做持久化…" }
        ]
      };
      importScrapeAsConversation(data, { reason: "local_mock" });
      return;
    }
    toast("正在抓取…", 1200);
    const res = await sendToTab({ type: "CTREE_SCRAPE" });
    if (!res?.ok) {
      toast(`抓取失败：${res?.error || "未知错误"}`, 3600);
      return;
    }
    const data = res.response?.data || res.data; // ext vs demo shape
    if (!data?.messages?.length) {
      toast("未识别到对话内容（可换页面或用选中文本建分支）", 3600);
      return;
    }
    importScrapeAsConversation(data, { reason: "manual" });
  }

  function importScrapeAsConversation(data, { reason } = {}) {
    const pageTitle = data?.page?.title || "页面对话";
    const url = data?.page?.url || "";
    const convId = addNode({
      parentId: state.rootId,
      title: `${clamp(pageTitle, 28)} · ${new Date().toLocaleString()}`,
      content: url ? `来源：${url}` : "",
      source: { kind: "scrape", url, role: "conversation", reason }
    });
    if (!convId) return;
    // group by (user -> assistant) turns for cleaner tree
    const turns = [];
    let pendingUser = null;
    for (const m of data.messages || []) {
      if (m?.role === "user") {
        pendingUser = m;
        continue;
      }
      if (m?.role === "assistant" && pendingUser) {
        turns.push({ user: pendingUser, assistant: m });
        pendingUser = null;
        continue;
      }
      // non-paired or unknown
      if (pendingUser) turns.push({ single: pendingUser });
      pendingUser = null;
      turns.push({ single: m });
    }
    if (pendingUser) turns.push({ single: pendingUser });

    const pid = convId;
    let idx = 1;
    for (const t of turns) {
      if (t.user && t.assistant) {
        const q = t.user.text || "";
        const turnId = addNode({
          parentId: pid,
          title: `回合 ${idx++}：Q ${clamp(t.user.excerpt || q, 30)}`,
          content: "",
          source: { kind: "turn", url }
        });
        if (!turnId) continue;
        addNode({
          parentId: turnId,
          title: `用户：${clamp(t.user.excerpt || q, 28)}`,
          content: t.user.text || "",
          source: { kind: "scrape_message", url, anchor: t.user.anchor || null, role: "user", excerpt: t.user.excerpt || "" }
        });
        addNode({
          parentId: turnId,
          title: `AI：${clamp(t.assistant.excerpt || t.assistant.text || "", 28)}`,
          content: t.assistant.text || "",
          source: { kind: "scrape_message", url, anchor: t.assistant.anchor || null, role: "assistant", excerpt: t.assistant.excerpt || "" }
        });
      } else if (t.single) {
        addNode({
          parentId: pid,
          title: `${t.single.role === "user" ? "用户" : t.single.role === "assistant" ? "AI" : "消息"}：${clamp(t.single.excerpt || t.single.text || "", 26)}`,
          content: t.single.text || "",
          source: { kind: "scrape_message", url, anchor: t.single.anchor || null, role: t.single.role || "unknown", excerpt: t.single.excerpt || "" }
        });
      }
    }
    scheduleSave();
    renderTree();
    renderDetail();
    toast(`已抓取并生成 ${data.messages.length} 条节点`);
  }

  async function onFromSelection() {
    const res = await sendToTab({ type: "CTREE_GET_SELECTION" });
    if (!res?.ok) {
      // demo/local fallback: try current selection in panel itself
      let localSel = window.getSelection?.().toString?.().trim?.() || "";
      if (!localSel && MODE === "local") {
        const typed = await promptModal("本地模拟：输入要创建分支的文本", {
          label: "当前是 LOCAL 模式（未加载插件/无网页上下文）。你可以直接粘贴一段文本来创建分支：",
          placeholder: "粘贴或输入文本…",
          value: "",
          multiline: true
        });
        if (typed === null) return;
        localSel = (typed || "").trim();
      }
      if (!localSel) {
        toast(`获取选区失败：${res?.error || "未知错误"}`, 3600);
        return;
      }
      addNode({ parentId: state.selectedId, title: clamp(localSel, 40), content: localSel, source: { kind: "selection_local" } });
      scheduleSave();
      renderTree();
      renderDetail();
      toast("已创建分支（本地模拟）");
      return;
    }
    const selection = res.response?.selection || res.selection;
    const text = selection?.text || "";
    if (!text) {
      toast("当前网页没有选中文本（请先鼠标划选）", 3200);
      return;
    }
    const url = selection?.page?.url || "";
    addNode({
      parentId: state.selectedId,
      title: clamp(text, 40),
      content: text,
      source: { kind: "selection", url, anchor: selection.anchor || null }
    });
    scheduleSave();
    renderTree();
    renderDetail();
    toast("已从选中文本创建分支");
  }

  async function onAddChild() {
    const title = await promptModal("新增子分支", { label: "标题", placeholder: "例如：解释 / 反例 / 推导 / 下一步", value: "" });
    if (title === null) return;
    const content = await promptModal("新增子分支", { label: "内容（可选）", placeholder: "写下该分支的说明…", value: "", multiline: true });
    if (content === null) return;
    addNode({ parentId: state.selectedId, title: title.trim() || "新分支", content: content || "", source: { kind: "manual" } });
    scheduleSave();
    renderTree();
    renderDetail();
    toast("已新增子分支");
  }

  async function onDeleteSelected() {
    const ids = checkedIds();
    const targetIds = ids.length ? ids : (state.selectedId !== state.rootId ? [state.selectedId] : []);
    if (!targetIds.length) return toast("请先选择要删除的节点（勾选或点选非根节点）");

    const ok = await confirmModal("删除确认", `将删除 ${targetIds.length} 个节点及其所有子树，且不可撤销。确定继续吗？`);
    if (!ok) return;
    removeMany(targetIds);
    scheduleSave();
    renderTree();
    renderDetail();
    toast("已删除");
  }

  async function onRename() {
    if (!state.selectedId || state.selectedId === state.rootId) return toast("根节点不建议重命名（可在子节点操作）");
    const n = getNode(state.selectedId);
    const name = await promptModal("重命名", { label: "新标题", value: n?.title || "" });
    if (name === null) return;
    const next = name.trim() || n.title;
    const ok = await confirmModal("确认重命名", `确定将\n「${n.title}」\n重命名为\n「${next}」\n吗？`);
    if (!ok) return;
    renameNode(state.selectedId, next);
    scheduleSave();
    renderTree();
    renderDetail();
    toast("已重命名");
  }

  async function onJump() {
    const n = getNode(state.selectedId);
    const anchor = n?.source?.anchor;
    const url = n?.source?.url || "";
    const excerpt = n?.source?.excerpt || (n?.content ? String(n.content).slice(0, 120) : "");
    if (!anchor && !excerpt) return toast("该节点没有可跳转的定位信息（通常来自抓取或选区）", 3400);
    const res = await sendToTab({ type: "CTREE_JUMP_TO", anchor: anchor || null, url: url || null, excerpt: excerpt || null });
    if (!res?.ok) return toast(`跳转失败：${res?.error || "未知错误"}`, 3400);
    const inner = res.response || res;
    if (inner?.response?.navigating || inner?.navigating) {
      toast("正在切换到目标页面，加载完成后会自动定位…", 4200);
    } else {
      toast("已请求跳转（请看网页滚动/高亮）");
    }
  }

  async function onMoveSelected() {
    const ids = checkedIds();
    if (!ids.length) return toast("请先勾选要移动的节点（可多选）");
    const target = normalizeSelectionId(state.selectedId);
    const targetNode = getNode(target);
    const ok = await confirmModal("移动确认", `将移动 ${ids.length} 个节点到当前选中节点下：\n「${targetNode?.title || target}」\n\n确定继续吗？`);
    if (!ok) return;
    const result = moveNodes(ids, target);
    if (!result.ok) return toast(`移动失败：${result.error}`, 3600);
    for (const k of Object.keys(state.checked)) state.checked[k] = false;
    scheduleSave();
    renderTree();
    renderDetail();
    toast(`已移动 ${result.moved} 个节点`);
  }

  function setDetailVisible(v) {
    state.detailVisible = !!v;
    if (state.detailVisible) {
      elDetailCard?.classList.remove("collapsed");
      btnToggleDetail.textContent = "隐藏";
    } else {
      elDetailCard?.classList.add("collapsed");
      btnToggleDetail.textContent = "显示";
    }
    scheduleSave();
  }

  // hover card
  const hover = (() => {
    const el = document.createElement("div");
    el.className = "hoverCard";
    el.innerHTML = `<div class="t" id="t"></div><div class="c" id="c"></div>`;
    document.body.appendChild(el);
    const t = el.querySelector("#t");
    const c = el.querySelector("#c");
    let lastId = null;

    function show(nodeId) {
      const n = getNode(nodeId);
      if (!n) return;
      lastId = nodeId;
      t.textContent = n.title || "(未命名)";
      const txt = (n.content || "").trim();
      c.textContent = txt ? clamp(txt, 360) : (n.source?.excerpt ? clamp(String(n.source.excerpt), 360) : "");
      if (!c.textContent) c.textContent = "（无内容）";
      el.classList.add("show");
    }

    function move(e) {
      if (!el.classList.contains("show")) return;
      const pad = 12;
      const x = Math.min(window.innerWidth - el.offsetWidth - pad, e.clientX + 14);
      const y = Math.min(window.innerHeight - el.offsetHeight - pad, e.clientY + 14);
      el.style.left = `${Math.max(pad, x)}px`;
      el.style.top = `${Math.max(pad, y)}px`;
    }

    function hide() {
      lastId = null;
      el.classList.remove("show");
    }

    return { show, move, hide, get lastId() { return lastId; } };
  })();

  function showHover(nodeId) {
    // avoid noisy hover on currently selected when detail is visible
    if (state.detailVisible && nodeId === state.selectedId) return;
    hover.show(nodeId);
  }
  function moveHover(e) { hover.move(e); }
  function hideHover() { hover.hide(); }

  function cleanupDragOver() {
    document.querySelectorAll(".nodeRow.dragOver").forEach((x) => x.classList.remove("dragOver"));
  }

  function onImport() {
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div class="muted small">支持两种导入：</div>
      <div class="muted small">1）选择 JSON 文件导入（覆盖当前树）</div>
      <div class="muted small">2）粘贴文本（按行创建分支，追加到当前选中节点下）</div>
      <div class="hr"></div>
      <div class="field">
        <label>JSON 文件</label>
        <input type="file" id="file" accept="application/json" />
      </div>
      <div class="field">
        <label>粘贴文本（每行一个分支）</label>
        <textarea id="text" placeholder="例如：\n第一条解释\n第二条补充\n第三条反例"></textarea>
      </div>
      <div class="row">
        <button class="btn btnPrimary" id="importText">导入文本行（追加）</button>
        <button class="btn" id="close">关闭</button>
      </div>
    `;
    openModal("导入", wrap);

    wrap.querySelector("#close").onclick = closeModal;
    wrap.querySelector("#importText").onclick = async () => {
      const text = wrap.querySelector("#text").value;
      closeModal();
      await importTextLines(text);
    };
    wrap.querySelector("#file").onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const raw = await f.text();
        const obj = JSON.parse(raw);
        closeModal();
        await importJsonObject(obj);
      } catch (err) {
        toast(`解析 JSON 失败：${String(err?.message || err)}`, 4200);
      }
    };
  }

  function onSettings() {
    const backend = getStorageBackend();
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div class="row">
        <div class="chip">模式：${MODE.toUpperCase()}</div>
        <div class="chip">存储：${backend === "chrome" ? "chrome.storage.local" : "localStorage"}</div>
      </div>
      <div class="hr"></div>

      <div style="font-weight:850; margin-bottom:6px;">存储位置（后端）</div>
      <div class="muted small wrap">
        EXT 模式下可选择：<br/>
        - <b>chrome.storage.local</b>（推荐，空间更大）<br/>
        - <b>localStorage</b>（同扩展页面域，方便但容量更小）<br/>
      </div>
      <div class="row" style="margin-top:10px;">
        <button class="btn btnGood" id="useChrome">用 chrome.storage.local</button>
        <button class="btn" id="useLocal">用 localStorage</button>
      </div>

      <div class="hr"></div>

      <div style="font-weight:850; margin-bottom:6px;">自动抓取（实验）</div>
      <div class="muted small">开启后，网页对话变化会自动推送到侧边栏（仅在插件模式/支持注入的页面生效）。</div>
      <div class="row" style="margin-top:10px;">
        <button class="btn btnGood" id="enableAuto">开启</button>
        <button class="btn" id="disableAuto">关闭</button>
      </div>

      <div class="hr"></div>

      <div style="font-weight:850; margin-bottom:6px;">一次性打包指南（Chrome）</div>
      <div class="muted small wrap">
        1. 打开 <span class="mono">chrome://extensions</span>，开启开发者模式。<br/>
        2. 点击“加载已解压的扩展程序”，选择本项目的 <span class="mono">extension/</span> 目录。<br/>
        3. 打开任意网页，右下角出现悬浮球：点击打开侧边栏；<span class="kbd">Shift</span>+点击抓取。<br/>
        4. 如果抓取没反应：刷新页面；确保不是 <span class="mono">chrome://</span> 等受限页面。<br/>
      </div>

      <div class="hr"></div>

      <div style="font-weight:850; margin-bottom:6px;">如何规避“被浏览器阻拦”</div>
      <div class="muted small wrap">
        <b>CSP</b>：本项目 UI 在 Side Panel（<span class="mono">chrome-extension://</span>）内运行，不受目标网页 CSP 限制。<br/><br/>
        <b>CORS</b>：如果你要从侧边栏请求 Ollama/OpenAI：<br/>
        - Ollama：设置环境变量 <span class="mono">OLLAMA_ORIGINS="*"</span> 并彻底重启 Ollama。<br/>
        - 在线 API：通常通过扩展 <span class="mono">host_permissions</span> 解决；仍失败时检查服务端是否允许扩展来源。<br/>
      </div>
    `;
    openModal("设置", wrap);

    // storage backend switching + migration
    async function migrateTo(nextBackend) {
      if (MODE !== "ext") return toast("仅 EXT 模式可切换存储后端", 3200);
      const cur = getStorageBackend();
      if (cur === nextBackend) return toast("已是当前存储后端");
      const ok = await confirmModal("切换存储后端", `将从「${cur}」迁移到「${nextBackend}」。\n\n确定继续吗？`);
      if (!ok) return;

      // read full state from current backend
      const curMeta = readMeta();
      // temporarily force backend for read
      curMeta.storageBackend = cur === "chrome" ? "chrome" : "localStorage";
      writeMeta(curMeta);
      const data = await storageGet(KEY);

      // switch and write
      const nextMeta = readMeta();
      nextMeta.storageBackend = nextBackend;
      writeMeta(nextMeta);
      if (data) await storageSet(KEY, data);

      toast("已切换并迁移完成（建议刷新侧边栏）", 4200);
      closeModal();
      // soft reload UI
      location.reload();
    }

    wrap.querySelector("#useChrome").onclick = () => migrateTo("chrome");
    wrap.querySelector("#useLocal").onclick = () => migrateTo("localStorage");

    wrap.querySelector("#enableAuto").onclick = async () => {
      const res = await sendToTab({ type: "CTREE_ENABLE_AUTO_SCRAPE", enable: true });
      if (!res?.ok) return toast(`开启失败：${res?.error || "未知错误"}`, 3600);
      toast("已开启自动抓取（若网页支持注入）");
      closeModal();
    };
    wrap.querySelector("#disableAuto").onclick = async () => {
      const res = await sendToTab({ type: "CTREE_ENABLE_AUTO_SCRAPE", enable: false });
      if (!res?.ok) return toast(`关闭失败：${res?.error || "未知错误"}`, 3600);
      toast("已关闭自动抓取");
      closeModal();
    };
  }

  async function onOpenFull() {
    if (MODE === "ext") {
      try {
        chrome.tabs.create({ url: chrome.runtime.getURL("sidepanel.html?view=full") });
        return;
      } catch {
        // ignore
      }
    }
    // demo/local
    window.open(location.href, "_blank");
  }

  // ---- Incoming push (auto/manual scrape from tab) ----
  if (MODE === "ext") {
    try {
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg?.type !== "CTREE_TAB_PUSH") return;
        const ev = msg?.event;
        const data = msg?.data;
        if (!data?.messages) return;
        toast(`收到网页抓取数据（${data.messages.length} 条），点击导入`, 6000, {
          onClick: () => {
            importScrapeAsConversation(data, { reason: ev || "push" });
          }
        });
      });
    } catch {
      // ignore
    }
  }

  // ---- Wire buttons ----
  btnScrape.onclick = onScrape;
  btnFromSelection.onclick = onFromSelection;
  btnAddChild.onclick = onAddChild;
  btnDeleteSelected.onclick = onDeleteSelected;
  btnMoveSelected.onclick = onMoveSelected;
  btnOpenFull.onclick = onOpenFull;
  btnImport.onclick = onImport;
  btnExport.onclick = exportTree;
  btnSettings.onclick = onSettings;
  btnCollapseAll.onclick = () => { setAllExpanded(false); scheduleSave(); renderTree(); };
  btnExpandAll.onclick = () => { setAllExpanded(true); scheduleSave(); renderTree(); };
  btnRename.onclick = onRename;
  btnJump.onclick = onJump;
  btnToggleDetail.onclick = () => setDetailVisible(!state.detailVisible);
  elModeChip.onclick = () => onSettings();

  // ---- Init ----
  (async () => {
    await load();
    ensureInitialState();
    renderTree();
    renderDetail();

    // restore detail visibility
    setDetailVisible(state.detailVisible !== false);

    attachTreePan();

    if (MODE === "ext") {
      const tab = await getActiveTab();
      elSubtitle.textContent = tab?.title ? `当前页：${tab.title}` : "已连接扩展";
    } else if (MODE === "demo") {
      elSubtitle.textContent = "Demo：左侧面板 ↔ 右侧网页";
    } else {
      elSubtitle.textContent = "Local：建议用 demo/index.html 或加载插件体验抓取/跳转";
    }
    scheduleSave();

    // small UX: allow first render settle
    await sleep(60);
  })();
})();

