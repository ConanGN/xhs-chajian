(function initXhsCollector() {
  if (window.__xhsFeishuCollectorLoaded) return;
  window.__xhsFeishuCollectorLoaded = true;

  const state = {
    data: null,
    saving: false,
    fabDragging: false,
    fabMoved: false,
    fabStartY: 0,
    fabStartTop: 0,
    selectedCards: new Map(),
    cardObserver: null,
    panelMode: "detail",
    listPreviewItems: [],
    deepCollecting: false,
    deepAbort: false
  };
  const DETAIL_TEXT_FIELD_KEYS = new Set(["title", "content", "noteUrl", "publishTime", "likeCount", "commentCount"]);

  const root = document.createElement("div");
  root.id = "xhs-feishu-root";
  document.documentElement.appendChild(root);
  root.innerHTML = `
    <button class="xhs-feishu-fab" type="button">采集</button>
    <aside class="xhs-feishu-panel" aria-hidden="true">
      <div class="xhs-feishu-resize-handle" title="拖动调整宽度"></div>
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
        <button class="xhs-feishu-secondary xhs-feishu-clear-preview" type="button" data-action="clear-preview" hidden>清空列表</button>
        <button class="xhs-feishu-secondary xhs-feishu-deep-preview" type="button" data-action="deep-preview" hidden>深度补全</button>
        <button class="xhs-feishu-primary" type="button" data-action="save">保存到飞书</button>
      </div>
    </aside>
    <div class="xhs-feishu-listbar" aria-hidden="true">
      <span class="xhs-feishu-list-count">已选 0 篇</span>
      <button class="xhs-feishu-list-save" type="button">抓取预览</button>
      <button class="xhs-feishu-list-clear" type="button">清空</button>
    </div>
  `;

  const fab = root.querySelector(".xhs-feishu-fab");
  const panel = root.querySelector(".xhs-feishu-panel");
  const resizeHandle = root.querySelector(".xhs-feishu-resize-handle");
  const close = root.querySelector(".xhs-feishu-close");
  const body = root.querySelector(".xhs-feishu-body");
  const status = root.querySelector(".xhs-feishu-status");
  const listBar = root.querySelector(".xhs-feishu-listbar");
  const listCount = root.querySelector(".xhs-feishu-list-count");
  const refreshButton = root.querySelector("[data-action='refresh']");
  const saveButton = root.querySelector("[data-action='save']");
  const clearPreviewButton = root.querySelector("[data-action='clear-preview']");
  const deepPreviewButton = root.querySelector("[data-action='deep-preview']");
  const DetailCapture = window.XhsFeishuDetailCurrentCapture;

  function setupDetailFab() {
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
      fab.style.top = `${clampFabTop(state.fabStartTop + delta)}px`;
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
      try {
        const settings = await chrome.storage.local.get(["commentLimit"]);
        state.data = await DetailCapture.capture({ commentLimit: Number(settings.commentLimit || 5) });
        renderDetailPanel();
        openPanel();
      } catch (error) {
        renderDetailError(error);
        openPanel();
      }
    });
  }

  function setupDetailPanel() {
    close.addEventListener("click", closePanel);
    refreshButton.addEventListener("click", () => {
      if (state.panelMode === "list") {
        openListPreview();
        return;
      }
      chrome.storage.local.get(["commentLimit"]).then(async (settings) => {
        try {
          state.data = await DetailCapture.capture({ commentLimit: Number(settings.commentLimit || 5) });
          renderDetailPanel("已重新采集当前页面。");
        } catch (error) {
          renderDetailError(error);
        }
      });
    });
    saveButton.addEventListener("click", () => {
      if (state.panelMode === "list") {
        uploadListPreview();
        return;
      }
      saveDetail();
    });
    clearPreviewButton.addEventListener("click", clearListPreview);
    deepPreviewButton.addEventListener("click", () => {
      if (state.deepCollecting) {
        state.deepAbort = true;
        status.textContent = "正在停止深度补全...";
        return;
      }
      deepCollectListPreview();
    });

    body.addEventListener("change", (event) => {
      const target = event.target;
      if (!target.matches("input[type='checkbox']")) return;
      const { group, index } = target.dataset;
      if (group === "listItem") {
        if (state.listPreviewItems[Number(index)]) {
          state.listPreviewItems[Number(index)].selected = target.checked;
        }
        return;
      }
      if (!state.data) return;
      if (DETAIL_TEXT_FIELD_KEYS.has(group)) {
        state.data[group].selected = target.checked;
      }
      if (group === "image") {
        state.data.images[Number(index)].selected = target.checked;
        renderDetailPanel(status.textContent);
      }
      if (group === "comment") state.data.comments[Number(index)].selected = target.checked;
    });

    body.addEventListener("click", (event) => {
      const target = event.target.closest("[data-action='toggle-content-hashtags']");
      if (!target || !state.data) return;
      state.data.keepHashtags = !state.data.keepHashtags;
      renderDetailPanel(status.textContent);
    });
  }

  function setupPanelResize() {
    chrome.storage.local.get(["panelWidth"]).then((settings) => {
      const width = clampPanelWidth(Number(settings.panelWidth || 0));
      if (width) panel.style.width = `${width}px`;
    });

    let resizing = false;
    let startX = 0;
    let startWidth = 0;

    resizeHandle.addEventListener("pointerdown", (event) => {
      resizing = true;
      startX = event.clientX;
      startWidth = panel.getBoundingClientRect().width;
      resizeHandle.setPointerCapture(event.pointerId);
      document.documentElement.classList.add("xhs-feishu-resizing");
    });

    resizeHandle.addEventListener("pointermove", (event) => {
      if (!resizing) return;
      panel.style.width = `${clampPanelWidth(startWidth + (startX - event.clientX))}px`;
    });

    resizeHandle.addEventListener("pointerup", (event) => {
      if (!resizing) return;
      resizing = false;
      resizeHandle.releasePointerCapture(event.pointerId);
      document.documentElement.classList.remove("xhs-feishu-resizing");
      chrome.storage.local.set({ panelWidth: Math.round(panel.getBoundingClientRect().width) });
    });
  }

  function setupListCollector() {
    root.querySelector(".xhs-feishu-list-save").addEventListener("click", openListPreview);
    root.querySelector(".xhs-feishu-list-clear").addEventListener("click", clearSelectedCards);
    scanListCards();
    state.cardObserver = new MutationObserver(debounce(() => {
      scanListCards();
      updateDetailFabVisibility();
    }, 300));
    state.cardObserver.observe(document.body, { childList: true, subtree: true });
  }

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

  function clampPanelWidth(value) {
    if (!value) return 0;
    const min = state.panelMode === "list" ? 560 : 420;
    const maxLimit = state.panelMode === "list" ? 860 : 720;
    const max = Math.min(maxLimit, Math.max(min, window.innerWidth - 48));
    return Math.max(min, Math.min(max, value));
  }

  function renderDetailPanel(message = "") {
    if (!state.data) return;
    state.panelMode = "detail";
    panel.classList.remove("is-list-mode");
    refreshButton.textContent = "重新采集";
    saveButton.textContent = "保存到飞书";
    clearPreviewButton.hidden = true;
    deepPreviewButton.hidden = true;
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
      ${renderContentBlock()}
      ${renderTextBlock("noteUrl", "笔记链接", state.data.noteUrl.value)}
      ${renderTextBlock("publishTime", "笔记发布时间", state.data.publishTime.value)}
      ${renderTextBlock("likeCount", "笔记点赞数量", state.data.likeCount.value)}
      ${renderTextBlock("commentCount", "笔记评论数量", state.data.commentCount.value)}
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

  function renderDetailError(error) {
    state.panelMode = "detail";
    panel.classList.remove("is-list-mode");
    refreshButton.textContent = "重新采集";
    saveButton.textContent = "保存到飞书";
    clearPreviewButton.hidden = true;
    deepPreviewButton.hidden = true;
    status.textContent = error?.message || String(error) || "采集失败。";
    body.innerHTML = `
      <section class="xhs-feishu-section">
        <p class="xhs-feishu-empty">${escapeHtml(error?.message || String(error) || "采集失败。")}</p>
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

  function renderContentBlock() {
    const keepHashtags = state.data.keepHashtags === true;
    const value = keepHashtags ? state.data.content.value : stripContentHashtags(state.data.content.value);
    return `
      <section class="xhs-feishu-section">
        <div class="xhs-feishu-row xhs-feishu-row-top">
          <input type="checkbox" data-group="content" ${state.data.content.selected ? "checked" : ""}>
          <span>
            <span class="xhs-feishu-content-head">
              <b>文案</b>
              <button class="xhs-feishu-hashtag-toggle ${keepHashtags ? "is-on" : "is-off"}" type="button" data-action="toggle-content-hashtags">
                保留#标签：${keepHashtags ? "开" : "关"}
              </button>
            </span>
            <em>${escapeHtml(value || "未识别到")}</em>
          </span>
        </div>
      </section>
    `;
  }

  async function saveDetail() {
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

  function scanListCards() {
    const cards = getListCards();
    cards.forEach(({ card, data }) => attachCardSelector(card, data));
    updateDetailFabVisibility();
    refreshListBar();
  }

  function updateDetailFabVisibility() {
    if (isListPage() && !window.XhsFeishuDetailModalCapture?.getContext?.()) {
      fab.style.display = "none";
      return;
    }
    fab.style.display = DetailCapture.getContext() ? "" : "none";
  }

  function isDetailPage() {
    return /^\/explore\/[^/?#]+/.test(location.pathname);
  }

  function isListPage() {
    return !isDetailPage() && (
      location.pathname === "/explore" ||
      /\/user\/profile\//.test(location.pathname) ||
      /search_result/.test(location.href)
    );
  }

  function getListCards() {
    return window.XhsFeishuListCapture?.scan?.() || [];
  }

  function attachCardSelector(card, data) {
    card.classList.add("xhs-feishu-card");
    if (getComputedStyle(card).position === "static") card.style.position = "relative";

    const button = document.createElement("button");
    button.className = "xhs-feishu-card-check";
    button.type = "button";
    button.title = "选择这篇笔记";
    button.setAttribute("aria-label", "选择这篇笔记");
    button.dataset.noteUrl = data.noteUrl;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleListCard(data.noteUrl, button);
    });

    card.appendChild(button);
    syncCardSelectedState(button, state.selectedCards.has(data.noteUrl));
  }

  function toggleListCard(noteUrl, button) {
    if (state.selectedCards.has(noteUrl)) {
      state.selectedCards.delete(noteUrl);
      syncCardSelectedState(button, false);
    } else {
      state.selectedCards.set(noteUrl, { noteUrl, selected: true });
      syncCardSelectedState(button, true);
    }
    refreshListBar();
  }

  function syncCardSelectedState(button, selected) {
    button.classList.toggle("is-selected", selected);
  }

  function refreshListBar(message = "") {
    const count = state.selectedCards.size;
    listCount.textContent = message || `已选 ${count} 篇`;
    listBar.setAttribute("aria-hidden", count ? "false" : "true");
  }

  function clearSelectedCards() {
    state.selectedCards.clear();
    document.querySelectorAll(".xhs-feishu-card-check.is-selected").forEach((button) => {
      button.classList.remove("is-selected");
    });
    refreshListBar();
  }

  function openListPreview() {
    const noteUrls = Array.from(state.selectedCards.keys());
    const items = window.XhsFeishuListCapture?.refreshSelected?.(noteUrls) ||
      Array.from(state.selectedCards.values()).map((item) => ({ ...item, selected: true }));
    if (!items.length) return;
    state.panelMode = "list";
    panel.classList.add("is-list-mode");
    state.listPreviewItems = items;
    chrome.storage.local.get(["panelWidth"]).then((settings) => {
      if (!settings.panelWidth) panel.style.width = `${clampPanelWidth(720)}px`;
    });
    refreshButton.textContent = "重新抓取";
    saveButton.textContent = "上传到飞书";
    clearPreviewButton.hidden = false;
    deepPreviewButton.hidden = false;
    deepPreviewButton.textContent = "深度补全";
    status.textContent = `已抓取 ${items.length} 篇，请确认后上传。`;
    body.innerHTML = renderListPreview(items);
    openPanel();
  }

  function renderListPreview(items) {
    const rows = items.map((item, index) => `
      <label class="xhs-feishu-list-preview-row">
        <span class="xhs-feishu-preview-check-wrap">
          <input type="checkbox" data-group="listItem" data-index="${index}" ${item.selected ? "checked" : ""}>
          <span class="xhs-feishu-preview-check" aria-hidden="true"></span>
        </span>
        <img src="${escapeAttr(item.coverUrl || "")}" alt="缩略封面">
        <span class="xhs-feishu-list-preview-main">
          <b>${escapeHtml(item.title || "未识别标题")}</b>
          <em>${escapeHtml(item.noteUrl || "")}</em>
        </span>
        <span>${escapeHtml(item.author || "未识别")}</span>
        <span>${escapeHtml(item.likeCount || "")}</span>
        <span>${escapeHtml(item.commentCount || "")}</span>
        <span class="xhs-feishu-list-content">${escapeHtml(item.content || "")}</span>
        <span class="xhs-feishu-list-status ${getListStatusClass(item)}">${escapeHtml(getListStatusText(item))}</span>
      </label>
    `).join("");

    return `
      <section class="xhs-feishu-section">
        <h3>列表页批量采集</h3>
        <div class="xhs-feishu-list-preview-head">
          <span>选择</span>
          <span>缩略封面</span>
          <span>标题 / 链接</span>
          <span>作者</span>
          <span>点赞数</span>
          <span>评论数</span>
          <span>文案</span>
          <span>状态</span>
        </div>
        <div class="xhs-feishu-list-preview">${rows}</div>
      </section>
    `;
  }

  async function deepCollectListPreview() {
    syncListPreviewSelectionFromDom();
    const items = state.listPreviewItems.filter((item) => item.selected);
    if (!items.length || state.deepCollecting) return;
    state.deepCollecting = true;
    state.deepAbort = false;
    deepPreviewButton.textContent = "停止补全";
    saveButton.disabled = true;
    refreshButton.disabled = true;

    const settings = await chrome.storage.local.get(["commentLimit"]);
    items.forEach((item) => updateListPreviewItem(item.noteUrl, { deepStatus: "pending", deepError: "" }, false));
    body.innerHTML = renderListPreview(state.listPreviewItems);

    try {
      await window.XhsFeishuListDeepFlow.captureSelected({
        items,
        commentLimit: Number(settings.commentLimit || 5),
        imageLimit: 1,
        shouldStop: () => state.deepAbort,
        onProgress: ({ index, total, item, stage, result, error }) => {
          const patch = getDeepProgressPatch(stage, result, error);
          updateListPreviewItem(item.noteUrl, patch, false);
          status.textContent = getDeepProgressText(index, total, item, stage, error);
          body.innerHTML = renderListPreview(state.listPreviewItems);
        }
      });
      status.textContent = state.deepAbort ? "已停止深度补全。" : "深度补全完成。";
    } catch (error) {
      status.textContent = error.message || String(error);
    } finally {
      state.deepCollecting = false;
      state.deepAbort = false;
      deepPreviewButton.textContent = "深度补全";
      saveButton.disabled = false;
      refreshButton.disabled = false;
      body.innerHTML = renderListPreview(state.listPreviewItems);
    }
  }

  function updateListPreviewItem(noteUrl, patch, render = true) {
    const index = state.listPreviewItems.findIndex((item) => item.noteUrl === noteUrl);
    if (index < 0) return;
    state.listPreviewItems[index] = {
      ...state.listPreviewItems[index],
      ...patch,
      selected: state.listPreviewItems[index].selected
    };
    if (render) body.innerHTML = renderListPreview(state.listPreviewItems);
  }

  function getDeepProgressPatch(stage, result, error) {
    if (stage === "opening") return { deepStatus: "opening", deepError: "" };
    if (stage === "capturing") return { deepStatus: "capturing", deepError: "" };
    if (stage === "closing") return { deepStatus: "closing" };
    if (stage === "done") return { ...result, deepStatus: "done", deepError: "" };
    if (stage === "failed") return { ...(result || {}), deepStatus: "failed", deepError: error?.message || String(error) || "补全失败" };
    return {};
  }

  function getDeepProgressText(index, total, item, stage, error) {
    const title = item.title || item.noteUrl || "未识别标题";
    const prefix = `深度补全 ${index + 1}/${total}：${title}`;
    if (stage === "opening") return `${prefix}，正在打开详情...`;
    if (stage === "capturing") return `${prefix}，正在获取第一张图片、文案、点赞数和评论数...`;
    if (stage === "closing") return `${prefix}，正在关闭详情...`;
    if (stage === "done") return `${prefix}，已补全。`;
    if (stage === "failed") return `${prefix}，失败：${error?.message || String(error) || "未知错误"}`;
    return prefix;
  }

  function getListStatusText(item) {
    if (item.deepStatus === "pending") return "等待补全";
    if (item.deepStatus === "opening") return "打开中";
    if (item.deepStatus === "capturing") return "采集中";
    if (item.deepStatus === "closing") return "关闭中";
    if (item.deepStatus === "done") return "已补全";
    if (item.deepStatus === "failed") return item.deepError || "失败";
    return item.isVideo ? "视频" : "浅采集";
  }

  function getListStatusClass(item) {
    return item.deepStatus ? `is-${item.deepStatus}` : "";
  }

  async function uploadListPreview() {
    syncListPreviewSelectionFromDom();
    const items = state.listPreviewItems.filter((item) => item.selected);
    if (!items.length || state.saving) return;
    state.saving = true;
    status.textContent = `正在上传 ${items.length} 篇到飞书...`;
    try {
      const response = await chrome.runtime.sendMessage({
        type: "SAVE_LIST_TO_FEISHU",
        payload: { items }
      });
      if (!response?.ok) throw new Error(response?.error || "批量保存失败");
      const failures = response.result?.uploadFailures || [];
      const skipped = response.result?.skippedFields || [];
      const parts = [`已上传 ${response.result?.savedCount || items.length} 篇。`];
      if (failures.length) parts.push(`${failures.length} 张缩略封面附件上传失败，已保留 URL。`);
      if (skipped.length) parts.push(`跳过字段：${skipped.join("、")}。`);
      clearSelectedCards();
      status.textContent = parts.join(" ");
    } catch (error) {
      status.textContent = error.message || String(error);
    } finally {
      state.saving = false;
    }
  }

  function clearListPreview() {
    state.listPreviewItems = [];
    state.deepAbort = true;
    state.deepCollecting = false;
    clearSelectedCards();
    status.textContent = "列表已清空，请重新选择笔记。";
    body.innerHTML = `
      <section class="xhs-feishu-section">
        <p class="xhs-feishu-empty">列表已清空，请重新选择笔记。</p>
      </section>
    `;
    listBar.setAttribute("aria-hidden", "true");
    deepPreviewButton.hidden = true;
  }

  function syncListPreviewSelectionFromDom() {
    body.querySelectorAll('[data-group="listItem"]').forEach((input) => {
      const index = Number(input.dataset.index);
      if (state.listPreviewItems[index]) {
        state.listPreviewItems[index].selected = input.checked;
      }
    });
  }

  function stripContentHashtags(value) {
    return String(value || "")
      .replace(/#[^\s#]+/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function debounce(fn, delay) {
    let timer = 0;
    return (...args) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn(...args), delay);
    };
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

  setupDetailFab();
  setupDetailPanel();
  setupPanelResize();
  setupListCollector();
  updateDetailFabVisibility();
})();
