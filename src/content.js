(function initXhsCollector() {
  if (window.__xhsFeishuCollectorLoaded) return;
  window.__xhsFeishuCollectorLoaded = true;

  const state = {
    data: null,
    saving: false,
    fabDragging: false,
    fabMoved: false,
    fabStartY: 0,
    fabStartTop: 0
  };

  const root = document.createElement("div");
  root.id = "xhs-feishu-root";
  document.documentElement.appendChild(root);
  root.innerHTML = `
    <button class="xhs-feishu-fab" type="button">采集</button>
    <aside class="xhs-feishu-panel" aria-hidden="true">
      <div class="xhs-feishu-panel-head">
        <div>
          <strong>小红书采集</strong>
          <span>预览后保存到飞书</span>
        </div>
        <button class="xhs-feishu-close" type="button">×</button>
      </div>
      <div class="xhs-feishu-status"></div>
      <div class="xhs-feishu-body"></div>
      <div class="xhs-feishu-actions">
        <button class="xhs-feishu-secondary" type="button" data-action="refresh">重新采集</button>
        <button class="xhs-feishu-primary" type="button" data-action="save">保存到飞书</button>
      </div>
    </aside>
  `;

  const fab = root.querySelector(".xhs-feishu-fab");
  const panel = root.querySelector(".xhs-feishu-panel");
  const close = root.querySelector(".xhs-feishu-close");
  const body = root.querySelector(".xhs-feishu-body");
  const status = root.querySelector(".xhs-feishu-status");

  chrome.storage.local.get(["fabTop"]).then((settings) => {
    const top = clampFabTop(Number(settings.fabTop || window.innerHeight * 0.45));
    fab.style.top = `${top}px`;
  });

  fab.addEventListener("pointerdown", (event) => {
    state.fabDragging = true;
    state.fabMoved = false;
    state.fabStartY = event.clientY;
    state.fabStartTop = fab.getBoundingClientRect().top;
    fab.setPointerCapture(event.pointerId);
  });

  fab.addEventListener("pointermove", (event) => {
    if (!state.fabDragging) return;
    const delta = event.clientY - state.fabStartY;
    if (Math.abs(delta) > 4) state.fabMoved = true;
    if (!state.fabMoved) return;
    const top = clampFabTop(state.fabStartTop + delta);
    fab.style.top = `${top}px`;
  });

  fab.addEventListener("pointerup", (event) => {
    if (!state.fabDragging) return;
    state.fabDragging = false;
    fab.releasePointerCapture(event.pointerId);
    if (state.fabMoved) {
      chrome.storage.local.set({ fabTop: Math.round(fab.getBoundingClientRect().top) });
    }
  });

  fab.addEventListener("click", async () => {
    if (state.fabMoved) {
      state.fabMoved = false;
      return;
    }
    const settings = await chrome.storage.local.get(["commentLimit"]);
    state.data = collectNote(Number(settings.commentLimit || 5));
    render();
    openPanel();
  });

  close.addEventListener("click", closePanel);
  root.querySelector("[data-action='refresh']").addEventListener("click", () => {
    chrome.storage.local.get(["commentLimit"]).then((settings) => {
      state.data = collectNote(Number(settings.commentLimit || 5));
      render("已重新采集当前页面。");
    });
  });
  root.querySelector("[data-action='save']").addEventListener("click", save);

  body.addEventListener("change", (event) => {
    const target = event.target;
    if (!target.matches("input[type='checkbox']") || !state.data) return;
    const { group, index } = target.dataset;
    if (group === "title" || group === "content" || group === "noteUrl") {
      state.data[group].selected = target.checked;
    }
    if (group === "image") {
      state.data.images[Number(index)].selected = target.checked;
      render(status.textContent);
    }
    if (group === "comment") state.data.comments[Number(index)].selected = target.checked;
  });

  function openPanel() {
    panel.setAttribute("aria-hidden", "false");
  }

  function closePanel() {
    panel.setAttribute("aria-hidden", "true");
  }

  function clampFabTop(value) {
    const margin = 12;
    const buttonSize = 46;
    return Math.max(margin, Math.min(window.innerHeight - buttonSize - margin, value));
  }

  function render(message = "") {
    if (!state.data) return;
    status.textContent = message;
    const imagesHtml = state.data.images.length
      ? state.data.images.map((image, index) => `
        <label class="xhs-feishu-image ${image.selected ? "is-selected" : "is-unselected"}">
          <img src="${escapeAttr(image.url)}" alt="图片 ${index + 1}">
          <input type="checkbox" data-group="image" data-index="${index}" ${image.selected ? "checked" : ""}>
          <span class="xhs-feishu-image-index">${index + 1}</span>
          <span class="xhs-feishu-image-check" aria-hidden="true"></span>
          <span class="xhs-feishu-image-skip">未保存</span>
        </label>
      `).join("")
      : `<p class="xhs-feishu-empty">没有识别到主图。</p>`;

    const commentsHtml = state.data.comments.length
      ? state.data.comments.map((comment, index) => `
        <label class="xhs-feishu-row">
          <input type="checkbox" data-group="comment" data-index="${index}" ${comment.selected ? "checked" : ""}>
          <span>${escapeHtml(comment.author ? `${comment.author}：${comment.text}` : comment.text)}</span>
        </label>
      `).join("")
      : `<p class="xhs-feishu-empty">没有识别到评论。</p>`;

    body.innerHTML = `
      ${renderTextBlock("title", "标题", state.data.title.value)}
      ${renderTextBlock("content", "文案", state.data.content.value)}
      ${renderTextBlock("noteUrl", "笔记链接", state.data.noteUrl.value)}
      <section class="xhs-feishu-section">
        <h3>图片</h3>
        <div class="xhs-feishu-images">${imagesHtml}</div>
      </section>
      <section class="xhs-feishu-section">
        <h3>评论前 5 条</h3>
        <div class="xhs-feishu-comments">${commentsHtml}</div>
      </section>
    `;
  }

  function renderTextBlock(key, label, value) {
    return `
      <section class="xhs-feishu-section">
        <label class="xhs-feishu-row xhs-feishu-row-top">
          <input type="checkbox" data-group="${key}" ${state.data[key].selected ? "checked" : ""}>
          <span>
            <b>${label}</b>
            <em>${escapeHtml(value || "未识别到")}</em>
          </span>
        </label>
      </section>
    `;
  }

  async function save() {
    if (!state.data || state.saving) return;
    state.saving = true;
    status.textContent = "正在保存到飞书...";
    try {
      const response = await chrome.runtime.sendMessage({
        type: "SAVE_TO_FEISHU",
        payload: state.data
      });
      if (!response?.ok) throw new Error(response?.error || "保存失败");
      const failures = response.result?.uploadFailures || [];
      const skipped = response.result?.skippedFields || [];
      const parts = ["已保存到飞书。"];
      if (failures.length) parts.push(`有 ${failures.length} 张图片附件上传失败，已保留图片 URL。`);
      if (skipped.length) parts.push(`跳过未找到的字段：${skipped.join("、")}。`);
      status.textContent = parts.join(" ");
    } catch (error) {
      status.textContent = error.message || String(error);
    } finally {
      state.saving = false;
    }
  }

  function collectNote(commentLimit) {
    return {
      title: { value: getTitle(), selected: true },
      content: { value: getContent(), selected: true },
      noteUrl: { value: location.href.split("?")[0], selected: true },
      images: getImages().map((url) => ({ url, selected: true })),
      comments: getComments(commentLimit).map((item) => ({ ...item, selected: true }))
    };
  }

  function getTitle() {
    const selectors = [
      "#detail-title",
      ".note-content .title",
      "[data-v-75f790f4] .title",
      "h1"
    ];
    return firstText(selectors) || inferTitleFromText();
  }

  function getContent() {
    const selectors = [
      "#detail-desc",
      ".note-content .desc",
      ".note-content .content",
      "[class*='desc']"
    ];
    const text = firstText(selectors);
    if (text && text.length > 8) return text;
    const blocks = Array.from(document.querySelectorAll("span, p, div"))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .filter((value) => value.length > 20 && value.length < 2000);
    return blocks.sort((a, b) => b.length - a.length)[0] || "";
  }

  function getImages() {
    const urls = new Set();
    const candidates = Array.from(document.images).filter((img) => {
      const rect = img.getBoundingClientRect();
      const src = img.currentSrc || img.src || "";
      return src && rect.width >= 240 && rect.height >= 240 && !isAvatarOrIcon(img, rect);
    });

    candidates.forEach((img) => {
      const src = normalizeImageUrl(img.currentSrc || img.src);
      if (src) urls.add(src);
    });

    Array.from(document.querySelectorAll("[style*='background-image']")).forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.width < 240 || rect.height < 240) return;
      const match = (node.getAttribute("style") || "").match(/url\(["']?([^"')]+)["']?\)/);
      const src = match ? normalizeImageUrl(match[1]) : "";
      if (src) urls.add(src);
    });

    return Array.from(urls).slice(0, 18);
  }

  function getComments(limit) {
    const selectors = [
      ".comments-container .comment-item",
      ".comment-list .comment-item",
      "[class*='comment-item']"
    ];
    const nodes = uniqueElements(selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector))));
    const comments = [];

    for (const node of nodes) {
      const text = cleanText(node.innerText || "");
      if (!text || text.length < 2) continue;
      if (/共\s*\d+\s*条评论|展开\s*\d+\s*条回复|回复$/.test(text)) continue;
      const lines = text.split("\n").map(cleanText).filter(Boolean);
      const author = lines[0] && lines[0].length <= 24 ? lines[0] : "";
      const body = lines.find((line, index) => index > 0 && !/^\d{2}-\d{2}|赞|回复|作者$/.test(line)) || lines[0];
      if (body && !comments.some((item) => item.text === body)) {
        comments.push({ author, text: body });
      }
      if (comments.length >= limit) break;
    }

    if (comments.length) return comments;

    const fallback = Array.from(document.querySelectorAll("span, p"))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .filter((value) => value.length >= 4 && value.length <= 120)
      .filter((value) => !/点赞|收藏|评论|分享|说点什么|展开/.test(value));
    return [...new Set(fallback)].slice(0, limit).map((text) => ({ author: "", text }));
  }

  function firstText(selectors) {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      const text = cleanText(node?.innerText || node?.textContent || "");
      if (text) return text;
    }
    return "";
  }

  function inferTitleFromText() {
    const candidates = Array.from(document.querySelectorAll("h1, h2, strong, [class*='title']"))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .filter((value) => value.length >= 4 && value.length <= 80);
    return candidates[0] || document.title.replace(/ - 小红书.*$/, "").trim();
  }

  function isAvatarOrIcon(img, rect) {
    const src = img.src || "";
    const className = String(img.className || "");
    if (/avatar|icon|emoji|logo/i.test(src + className)) return true;
    if (Math.abs(rect.width - rect.height) < 8 && rect.width < 120) return true;
    return false;
  }

  function normalizeImageUrl(url) {
    if (!url || url.startsWith("data:") || url.startsWith("blob:")) return "";
    try {
      const parsed = new URL(url, location.href);
      if (!/xhscdn|xiaohongshu/.test(parsed.hostname)) return "";
      parsed.searchParams.delete("imageView2");
      return parsed.href;
    } catch {
      return "";
    }
  }

  function uniqueElements(items) {
    return Array.from(new Set(items));
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    }[char]));
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/`/g, "&#096;");
  }
})();
