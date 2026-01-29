/**
 * Simple Scraper Module - 简略版抓取器
 * 
 * 功能：抓取对话并截断消息文本到前20个字，保留 excerpt 用于定位
 * 
 * 导出接口：
 * - scraperSimple.createScraper(helpers) -> { scrape() }
 * 
 * @requires helpers.safeText()
 * @requires helpers.inferRole()
 * @requires helpers.ensureAnchor()
 */

const scraperSimple = (() => {
  /**
   * 创建简略版 Scraper 实例
   * @param {Object} helpers - 依赖注入
   * @param {Function} helpers.safeText - 安全提取文本的工具函数
   * @param {Function} helpers.inferRole - 推断消息角色（user/assistant/system）
   * @param {Function} helpers.ensureAnchor - 为元素添加唯一锚点
   * @returns {Object} { scrape() } 统一接口
   */
  function createScraper(helpers) {
    const { safeText, inferRole, ensureAnchor } = helpers;

    function visible(el) {
      if (!el) return false;
      const rect = el.getBoundingClientRect?.();
      if (!rect) return true;
      if (rect.width < 80 || rect.height < 18) return false;
      return true;
    }

    function extractText(el) {
      return (
        safeText(el?.querySelector?.(".markdown")) ||
        safeText(el?.querySelector?.('[data-testid="message-text"]')) ||
        safeText(el)
      );
    }

    function pickStrict() {
      // 策略1: 优先查找带有 role 属性的消息块
      const roleMsgs = Array.from(
        document.querySelectorAll('[data-message-author-role="user"],[data-message-author-role="assistant"]')
      );
      const kept = roleMsgs.filter((el) => visible(el) && extractText(el).length > 0);
      if (kept.length >= 2) return kept;

      // 策略2: ChatGPT 对话轮次 - 如果找不到 role 块，降级到文章元素
      const turns = Array.from(document.querySelectorAll('article[data-testid="conversation-turn"]'));
      if (turns.length >= 2) {
        const inner = [];
        for (const t of turns) {
          const blocks = Array.from(
            t.querySelectorAll('[data-message-author-role="user"],[data-message-author-role="assistant"]')
          );
          if (blocks.length) inner.push(...blocks);
          else inner.push(t);
        }
        const kept2 = inner.filter((el) => visible(el) && extractText(el).length > 0);
        if (kept2.length >= 2) return kept2;
      }
      return [];
    }

    function pickHeuristic() {
      // 最后的兜底策略: 在 main 标签内查找重复的"消息样"块
      const root =
        document.querySelector("main") ||
        document.querySelector('[role="main"]') ||
        document.querySelector("#__next") ||
        document.body;

      const candidates = Array.from(root.querySelectorAll("article, section, div"))
        .filter(visible)
        .filter((el) => {
          const t = extractText(el);
          if (!t) return false;
          if (t.length < 25) return false;
          if (t.length > 8000) return false;
          return true;
        })
        .slice(0, 2500);

      if (candidates.length < 4) return [];

      // 按"粗签名"分组 (tag + class)
      const groups = new Map();
      for (const el of candidates) {
        const cls = (el.className && typeof el.className === "string" ? el.className : "")
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .join(".");
        const sig = `${el.tagName}|${cls}`;
        if (!groups.has(sig)) groups.set(sig, []);
        groups.get(sig).push(el);
      }

      // 评分: 偏好中等大小的组合
      let best = [];
      let bestScore = 0;
      for (const arr of groups.values()) {
        if (arr.length < 4) continue;
        const sample = arr.slice(0, 8);
        const avgLen = sample.reduce((s, el) => s + extractText(el).length, 0) / sample.length;
        const score = Math.min(arr.length, 80) * Math.min(avgLen, 1200);
        if (score > bestScore) {
          bestScore = score;
          best = arr;
        }
      }
      if (best.length < 4) return [];
      return best.slice(0, 120);
    }

    /**
     * 【关键差异】简略版：将消息文本截断到前20字
     */
    function normalizeToPairs(rawEls) {
      const items = [];
      for (const el of rawEls) {
        const text = extractText(el);
        if (!text) continue;
        const role0 = inferRole(el);
        items.push({ el, text, role: role0 });
      }
      if (items.length < 2) return [];

      // 如果角色未知，从"user"开始交替分配
      let nextRole = "user";
      for (const it of items) {
        if (it.role !== "user" && it.role !== "assistant") {
          it.role = nextRole;
        }
        nextRole = it.role === "user" ? "assistant" : "user";
      }

      // 仅保留完整的 user->assistant 对
      const paired = [];
      for (let i = 0; i < items.length - 1; i++) {
        const a = items[i];
        const b = items[i + 1];
        if (a.role === "user" && b.role === "assistant") {
          paired.push(a, b);
          i++; // 跳过下一个
        }
      }

      const hasUser = paired.some((x) => x.role === "user");
      const hasAsst = paired.some((x) => x.role === "assistant");
      if (!hasUser || !hasAsst) return [];

      // 【差异】text 截断为前20字，excerpt 保留完整用于定位
      return paired.map((it) => ({
        role: it.role,
        text: it.text.slice(0, 20),  // ← 简略版：仅前20字
        anchor: ensureAnchor(it.el),
        excerpt: it.text.slice(0, 120)  // 完整摘要用于跳转定位
      }));
    }

    function scrape() {
      const strict = pickStrict();
      let messages = normalizeToPairs(strict);
      if (messages.length) return messages;

      const loose = pickHeuristic();
      messages = normalizeToPairs(loose);
      return messages;
    }

    return { scrape };
  }

  return { createScraper };
})();
