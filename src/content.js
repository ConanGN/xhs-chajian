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
    listPreviewItems: []
  };
  const DETAIL_TEXT_FIELD_KEYS = new Set(["title", "content", "noteUrl", "publishTime", "likeCount", "commentCount"]);

  const root = document.createElement("div");
  root.id = "xhs-feishu-root";
  document.documentElement.appendChild(root);
  injectPageStateBridge();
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

    body.addEventListener("change", (event) => {
      const target = event.target;
      if (!target.matches("input[type='checkbox']") || !state.data) return;
      const { group, index } = target.dataset;
      if (DETAIL_TEXT_FIELD_KEYS.has(group)) {
        state.data[group].selected = target.checked;
      }
    if (group === "image") {
      state.data.images[Number(index)].selected = target.checked;
      renderDetailPanel(status.textContent);
    }
    if (group === "comment") state.data.comments[Number(index)].selected = target.checked;
    if (group === "listItem") {
      state.listPreviewItems[Number(index)].selected = target.checked;
    }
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
    const anchors = Array.from(document.querySelectorAll("a[href*='/explore/'], a[href*='/discovery/item/']"));
    const results = [];
    const seen = new Set();

    for (const anchor of anchors) {
      const noteUrl = normalizeNoteUrl(anchor.href);
      if (!noteUrl || seen.has(noteUrl)) continue;
      const card = findCardElement(anchor);
      if (!card || card.querySelector(".xhs-feishu-card-check")) continue;
      const image = findCoverImage(card);
      if (!image) continue;
      const data = extractListCardData(card, anchor, image, noteUrl);
      if (!data.title && !data.coverUrl) continue;
      seen.add(noteUrl);
      results.push({ card, data });
    }

    return results;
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
      toggleListCard(data, card, button);
    });

    card.appendChild(button);
    syncCardSelectedState(card, button, state.selectedCards.has(data.noteUrl));
  }

  function toggleListCard(data, card, button) {
    if (state.selectedCards.has(data.noteUrl)) {
      state.selectedCards.delete(data.noteUrl);
      syncCardSelectedState(card, button, false);
    } else {
      state.selectedCards.set(data.noteUrl, { ...data, selected: true });
      syncCardSelectedState(card, button, true);
    }
    refreshListBar();
  }

  function syncCardSelectedState(card, button, selected) {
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
    const items = Array.from(state.selectedCards.values()).map((item) => ({
      ...item,
      selected: true
    }));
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
        <span>${item.isVideo ? "是" : "否"}</span>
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
          <span>视频</span>
        </div>
        <div class="xhs-feishu-list-preview">${rows}</div>
      </section>
    `;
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
    clearSelectedCards();
    status.textContent = "列表已清空，请重新选择笔记。";
    body.innerHTML = `
      <section class="xhs-feishu-section">
        <p class="xhs-feishu-empty">列表已清空，请重新选择笔记。</p>
      </section>
    `;
    listBar.setAttribute("aria-hidden", "true");
  }

  function syncListPreviewSelectionFromDom() {
    body.querySelectorAll('[data-group="listItem"]').forEach((input) => {
      const index = Number(input.dataset.index);
      if (state.listPreviewItems[index]) {
        state.listPreviewItems[index].selected = input.checked;
      }
    });
  }

  function extractListCardData(card, anchor, image, noteUrl) {
    const listKind = detectListKind();
    const authorLink = findAuthorLink(card);
    const textLines = getCardTextLines(card);
    const likeCount = extractLikeCount(card);
    let author = cleanAuthorName(extractAuthor(card, authorLink, textLines, likeCount, listKind), likeCount);
    if (listKind === "profileWorks") {
      author = getProfileOwnerName() || author;
    }
    let title = extractCardTitle(card, author, likeCount, textLines, listKind);
    const fixed = fixSwappedTitleAuthor(title, author, textLines, likeCount);
    title = fixed.title;
    author = fixed.author;
    return {
      title,
      noteUrl,
      coverUrl: normalizeImageUrl(image.currentSrc || image.src),
      author,
      authorUrl: authorLink ? new URL(authorLink.href, location.href).href.split("?")[0] : "",
      likeCount,
      sourcePage: detectSourcePage(),
      collectType: "列表页浅采集",
      isVideo: isVideoCard(card)
    };
  }

  function detectListKind() {
    if (/\/user\/profile\//.test(location.pathname)) return detectProfileListKind();
    if (location.pathname === "/explore") return "homeFeed";
    if (/search_result/.test(location.href)) return "search";
    return "generic";
  }

  function detectProfileListKind() {
    const activeTab = getActiveProfileTabText();
    if (/点赞/.test(activeTab)) return "profileLiked";
    if (/收藏/.test(activeTab)) return "profileCollected";
    if (/笔记|作品/.test(activeTab)) return "profileWorks";
    return "profileUnknown";
  }

  function getActiveProfileTabText() {
    const tabs = Array.from(document.querySelectorAll("div, span, button, a"))
      .filter((node) => /^(笔记|作品|收藏|点赞)$/.test(cleanText(node.innerText || node.textContent || "")));

    const active = tabs.find((node) => {
      const className = String(node.className || "");
      const style = window.getComputedStyle(node);
      return /active|selected|current|tab-active/i.test(className) ||
        Number(style.fontWeight) >= 600 ||
        style.backgroundColor !== "rgba(0, 0, 0, 0)";
    });

    return cleanText(active?.innerText || active?.textContent || "");
  }

  function findCardElement(anchor) {
    let node = anchor;
    for (let i = 0; i < 6 && node && node !== document.body; i += 1) {
      const rect = node.getBoundingClientRect();
      const img = findCoverImage(node);
      if (img && rect.width >= 120 && rect.height >= 160) return node;
      node = node.parentElement;
    }
    return anchor;
  }

  function findCoverImage(card) {
    const images = Array.from(card.querySelectorAll("img"));
    return images
      .filter((img) => {
        const rect = img.getBoundingClientRect();
        const src = img.currentSrc || img.src || "";
        return src && rect.width >= 120 && rect.height >= 120 && !isAvatarOrIcon(img, rect);
      })
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return br.width * br.height - ar.width * ar.height;
      })[0] || null;
  }

  function extractCardTitle(card, author = "", likeCount = "", lines = getCardTextLines(card), listKind = "generic") {
    const explicit = Array.from(card.querySelectorAll("[class*='title']"))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .find((text) => isTitleLine(text, author, likeCount));
    if (explicit) return explicit;

    const cleanLines = lines.map((line) => cleanAuthorName(line, likeCount)).filter(Boolean);
    const authorIndex = author ? cleanLines.findIndex((line) => line === author) : -1;
    if ((listKind === "profileLiked" || listKind === "profileCollected") && authorIndex > 0) {
      return cleanLines
        .slice(0, authorIndex)
        .filter((line) => isTitleLine(line, author, likeCount))
        .join("")
        .slice(0, 90);
    }
    const sourceLines = listKind.startsWith("profile")
      ? cleanLines
      : (authorIndex > 0 ? cleanLines.slice(0, authorIndex) : cleanLines);
    const titleLines = sourceLines
      .filter((line) => isTitleLine(line, author, likeCount));
    return (titleLines.sort((a, b) => scoreTitleLine(b) - scoreTitleLine(a))[0] || "").slice(0, 90);
  }

  function findAuthorLink(card) {
    const links = Array.from(card.querySelectorAll("a[href*='/user/profile/']"));
    return links[0] || null;
  }

  function extractAuthor(card, authorLink, lines = getCardTextLines(card), likeCount = "", listKind = "generic") {
    if (authorLink) {
      const text = getCardTextLines(authorLink)
        .map((line) => cleanAuthorName(line))
        .find((line) => isAuthorLine(line));
      if (text) return text;
    }

    const cleaned = lines.map((line) => cleanAuthorName(line, likeCount)).filter((line) => line && !isMetaLine(line));
    if (listKind === "profileLiked" || listKind === "profileCollected") {
      const avatarAuthor = extractAuthorNearAvatar(card, likeCount);
      if (avatarAuthor) return avatarAuthor;
    }

    const likeIndex = likeCount ? cleaned.findIndex((line) => line === likeCount) : -1;
    if (likeIndex > 0) {
      const beforeLike = cleaned.slice(0, likeIndex).reverse().find((line, reverseIndex) => {
        const originalIndex = likeIndex - 1 - reverseIndex;
        const hasTitleBefore = cleaned.slice(0, originalIndex).some((candidate) => isTitleLine(candidate, line, likeCount));
        return hasTitleBefore && isAuthorLine(line) && !looksLikeTitle(line);
      });
      if (beforeLike) return beforeLike;
    }

    if (listKind === "profileWorks") {
      const shortLine = cleaned.find((line) => isAuthorLine(line) && !looksLikeTitle(line));
      if (shortLine) return shortLine;
    }

    const candidates = Array.from(card.querySelectorAll("[class*='author'], [class*='name'], a[href*='/user/profile/']"))
      .map((node) => cleanAuthorName(cleanText(node.innerText || node.textContent || "")))
      .filter((text) => !isMetaLine(text))
      .filter((text) => text.length >= 1 && text.length <= 24)
      .filter(isAuthorLine);
    return candidates[0] || "";
  }

  function extractAuthorNearAvatar(card, likeCount = "") {
    const avatar = Array.from(card.querySelectorAll("img"))
      .find((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width > 12 && rect.width <= 48 && rect.height > 12 && rect.height <= 48;
      });
    if (!avatar) return "";

    let node = avatar.parentElement;
    for (let depth = 0; depth < 4 && node && node !== card; depth += 1) {
      const lines = getCardTextLines(node)
        .map((line) => cleanAuthorName(line, likeCount))
        .filter((line) => line && !isMetaLine(line));
      const author = lines.find((line) => isAuthorLine(line) && !looksLikeTitle(line));
      if (author) return author;
      node = node.parentElement;
    }
    return "";
  }

  function extractLikeCount(card) {
    const lines = getCardTextLines(card);
    const matches = lines.flatMap((line) => line.match(/(?:^|\s)(\d+(?:\.\d+)?\s*[万wW]?)(?:\s|$)/g) || [])
      .map(cleanText);
    return matches[matches.length - 1] || "";
  }

  function getCardTextLines(node) {
    return cleanText(node.innerText || node.textContent || "")
      .split("\n")
      .map(cleanText)
      .filter(Boolean);
  }

  function isTitleLine(text, author, likeCount) {
    if (!text || text.length < 2 || text.length > 90) return false;
    if (isMetaLine(text)) return false;
    if (author && text === author) return false;
    if (likeCount && text === likeCount) return false;
    if (/^\d+(?:\.\d+)?\s*[万wW]?$/.test(text)) return false;
    if (/^(赞|点赞|收藏|评论|分享|笔记|关注)$/.test(text)) return false;
    return true;
  }

  function scoreTitleLine(text) {
    let score = Math.min(text.length, 40);
    if (/[！!？?，,。~～]/.test(text)) score += 8;
    if (/[鞋拖洞穿显高可爱]/.test(text)) score += 6;
    if (/^\d/.test(text)) score -= 20;
    return score;
  }

  function looksLikeTitle(text) {
    if (!text) return false;
    if (text.length >= 9) return true;
    return /[！!？?，,。~～]|鞋|拖|洞洞|穿|显高|可爱|必备|推荐/.test(text);
  }

  function looksLikeAuthor(text) {
    return isAuthorLine(text) && !looksLikeTitle(text);
  }

  function fixSwappedTitleAuthor(title, author, lines, likeCount) {
    if (looksLikeTitle(author) && looksLikeAuthor(title)) {
      return { title: author, author: title };
    }

    if (!author || looksLikeTitle(author)) {
      const cleaned = lines.map((line) => cleanAuthorName(line, likeCount)).filter(Boolean);
      const titleIndex = cleaned.findIndex((line) => line === title);
      const afterTitle = cleaned.slice(Math.max(0, titleIndex + 1)).find((line) => looksLikeAuthor(line));
      if (afterTitle) return { title, author: afterTitle };
    }

    return { title, author };
  }

  function isAuthorLine(text) {
    if (!text || text.length > 24) return false;
    if (isMetaLine(text)) return false;
    if (/^\d/.test(text)) return false;
    if (/赞|点赞|收藏|评论|分享/.test(text)) return false;
    if (/\d+(?:\.\d+)?\s*[万wW]?$/.test(text)) return false;
    return true;
  }

  function isMetaLine(text) {
    return /^(置顶|已置顶|赞|点赞|收藏|评论|分享|笔记|关注|视频|图文)$/.test(cleanText(text));
  }

  function getProfileOwnerName() {
    const candidates = Array.from(document.querySelectorAll("h1, [class*='user-name'], [class*='name'], [class*='nickname']"))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .filter((text) => text.length >= 1 && text.length <= 24)
      .filter((text) => !isMetaLine(text))
      .filter((text) => !/小红书号|关注|粉丝|获赞|收藏|简介|IP属地/.test(text));
    return candidates[0] || "";
  }

  function cleanAuthorName(value, likeCount = "") {
    let text = cleanText(value);
    if (likeCount) text = text.replace(likeCount, "");
    return text
      .replace(/[❤♥♡]\s*\d+(?:\.\d+)?\s*[万wW]?/g, "")
      .replace(/\d+(?:\.\d+)?\s*[万wW]?$/g, "")
      .replace(/^(作者|用户)[:：]/, "")
      .trim();
  }

  function detectSourcePage() {
    const text = cleanText(document.body.innerText || "");
    if (/点赞/.test(text) && /收藏/.test(text)) return "个人主页-点赞列表";
    if (/收藏/.test(text)) return "个人主页-收藏列表";
    if (/笔记/.test(text)) return "个人主页-笔记列表";
    if (/搜索小红书/.test(text) || /search_result/.test(location.href)) return "搜索列表";
    return "列表页";
  }

  function isVideoCard(card) {
    const text = cleanText(card.innerText || "");
    return /视频|播放/.test(text) || Boolean(card.querySelector("svg[class*='play'], [class*='play'], [class*='video']"));
  }

  function normalizeNoteUrl(url) {
    try {
      const parsed = new URL(url, location.href);
      if (!/xiaohongshu\.com$/.test(parsed.hostname) && !/\.xiaohongshu\.com$/.test(parsed.hostname)) return "";
      parsed.hash = "";
      return parsed.href;
    } catch {
      return "";
    }
  }

  const DetailCapture = (() => {
    function getContext() {
      const modal = findModalRoot();
      if (modal) return buildContext("detail-modal", modal, extractNoteUrl(modal));

      if (isDetailPage()) {
        return buildContext("detail-page", document, normalizeNoteUrl(location.href));
      }

      return null;
    }

    async function capture(options = {}) {
      const context = getContext();
      if (!context) throw new Error("没有找到打开的笔记详情。");
      const commentLimit = Number(options.commentLimit || 5);
      const noteUrl = options.expectedNoteUrl || context.noteUrl || normalizeNoteUrl(location.href);
      const noteId = extractNoteId(noteUrl);
      const noteState = await getNoteStateViaBridge(noteId);
      context.noteState = noteState;
      const contentRoot = context.contentRoot || context.root;
      return {
        sourceType: context.isVideo ? `${context.type}:video` : context.type,
        isVideo: context.isVideo,
        noteId,
        title: { value: getTitle(contentRoot), selected: true },
        content: { value: getContent(context), selected: true },
        keepHashtags: false,
        noteUrl: { value: noteUrl, selected: true },
        publishTime: { value: noteState.publishTime || getPublishTime(context), selected: true },
        likeCount: { value: noteState.likeCount || getDetailLikeCount(context), selected: true },
        commentCount: { value: noteState.commentCount || getDetailCommentCount(context), selected: true },
        images: (await getImages(context)).map((url) => ({ url, selected: true })),
        comments: getComments(context.commentRoot || context.root, commentLimit).map((item) => ({ ...item, selected: true }))
      };
    }

    function buildContext(type, root, noteUrl) {
      const detailShell = findDetailShell(root);
      const detailMediaRoot = findDetailMediaRoot(root, detailShell);
      const rawMediaRoot = detailMediaRoot || findMediaRoot(detailShell || root) || root;
      const mediaRoot = normalizeMediaRoot(rawMediaRoot, detailShell || root);
      const commentRoot = findCommentRoot(root);
      const contentRoot = findContentRoot(root, mediaRoot, commentRoot) || root;
      const isVideo = isVideoDetail(root, mediaRoot);
      return {
        type,
        root,
        detailShell,
        mediaRoot,
        contentRoot,
        commentRoot,
        isVideo,
        noteUrl
      };
    }

    function findModalRoot() {
      const candidates = Array.from(document.querySelectorAll(
        "[role='dialog'], [class*='modal'], [class*='Modal'], [class*='detail'], [class*='Detail'], [class*='overlay'], [class*='Overlay']"
      )).filter(isVisibleElement).filter(isOutsideCollector);

      const shaped = candidates
        .filter(hasDetailShape)
        .sort((a, b) => scoreModalRoot(b) - scoreModalRoot(a))[0];
      if (shaped) return shaped;

      return Array.from(document.querySelectorAll("div"))
        .filter(isVisibleElement)
        .filter(isOutsideCollector)
        .filter((node) => {
          const rect = node.getBoundingClientRect();
          return rect.width > window.innerWidth * 0.45 &&
            rect.height > window.innerHeight * 0.55 &&
            hasDetailShape(node);
        })
        .sort((a, b) => {
          const ar = a.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          return ar.width * ar.height - br.width * br.height;
        })[0] || null;
    }

    function scoreModalRoot(node) {
      const rect = node.getBoundingClientRect();
      const text = cleanText(node.innerText || "");
      let score = 0;
      if (/评论|说点什么|点赞|收藏|回复/.test(text)) score += 500;
      if (node.querySelector("video, img")) score += 200;
      if (rect.width < window.innerWidth * 0.95) score += 100;
      if (rect.height < window.innerHeight * 0.95) score += 100;
      score -= Math.abs((rect.width * rect.height) - (window.innerWidth * window.innerHeight * 0.58)) / 10000;
      return score;
    }

    function hasDetailShape(node) {
      const text = cleanText(node.innerText || "");
      const images = Array.from(node.querySelectorAll("img")).filter((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width >= 220 && rect.height >= 220;
      });
      const hasVideo = Boolean(node.querySelector("video, [class*='video'], [class*='player']"));
      return (images.length > 0 || hasVideo) && /评论|说点什么|点赞|收藏|回复/.test(text);
    }

    function isVisibleElement(node) {
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    }

    function extractNoteUrl(root) {
      const currentUrl = normalizeNoteUrl(location.href);
      const currentId = extractNoteId(currentUrl);
      const link = root.querySelector("a[href*='/explore/']");
      const linkUrl = link?.href ? normalizeNoteUrl(link.href) : "";
      const linkId = extractNoteId(linkUrl);
      if (currentUrl && currentId && (!linkId || currentId === linkId)) return currentUrl;
      if (linkUrl) return linkUrl;
      const pageLink = Array.from(document.querySelectorAll("a[href*='/explore/']"))
        .map((node) => normalizeNoteUrl(node.href))
        .find(Boolean);
      return pageLink || currentUrl;
    }

    function extractNoteId(url) {
      try {
        const parsed = new URL(url, location.href);
        const match = parsed.pathname.match(/\/explore\/([^/?#]+)/);
        return match ? match[1] : "";
      } catch {
        return "";
      }
    }

    return {
      capture,
      getContext,
      findModalRoot,
      extractNoteId
    };
  })();

  function findMediaRoot(root = document) {
    const explicit = findExplicitMediaRoot(root);
    if (explicit) return explicit;

    const videos = Array.from(root.querySelectorAll("video"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .sort((a, b) => elementArea(b) - elementArea(a));
    if (videos[0]) return findCarouselContainer(videos[0], root) || findMediaContainer(videos[0], root);

    const images = Array.from(root.querySelectorAll("img"))
      .filter((img) => {
        const rect = img.getBoundingClientRect();
        const src = img.currentSrc || img.src || "";
        return isOutsideCollector(img) && src && rect.width >= 220 && rect.height >= 220 && !isAvatarOrIcon(img, rect);
      })
      .sort((a, b) => elementArea(b) - elementArea(a));
    if (images[0]) return findCarouselContainer(images[0], root) || findMediaContainer(images[0], root);

    const backgrounds = Array.from(root.querySelectorAll("[style*='background-image']"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.width >= 220 && rect.height >= 220;
      })
      .sort((a, b) => elementArea(b) - elementArea(a));
    return backgrounds[0] ? (findCarouselContainer(backgrounds[0], root) || findMediaContainer(backgrounds[0], root)) : null;
  }

  function findDetailShell(detailRoot = document) {
    const direct = detailRoot?.closest?.("#noteContainer.note-container, #noteContainer, .note-container");
    if (direct && isVisibleElement(direct) && isOutsideCollector(direct)) return direct;

    const withContent = Array.from(document.querySelectorAll("#noteContainer.note-container, #noteContainer, .note-container"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => node.querySelector(".media-container, [class*='media-container']"))
      .filter((node) => node.querySelector(".interaction-container, .note-content, #detail-title, #detail-desc"))
      .sort((a, b) => scoreDetailShell(b) - scoreDetailShell(a));
    return withContent[0] || null;
  }

  function scoreDetailShell(node) {
    const rect = node.getBoundingClientRect();
    let score = Math.min(rect.width * rect.height / 1000, 1600);
    if (node.id === "noteContainer") score += 1000;
    if (node.classList?.contains("note-container")) score += 600;
    if (node.querySelector(":scope > .media-container, :scope > [class*='media-container']")) score += 500;
    if (node.querySelector(".interaction-container")) score += 300;
    if (node.querySelector("#detail-title, #detail-desc")) score += 200;
    return score;
  }

  function findDetailMediaRoot(detailRoot = document, detailShell = null) {
    const shell = detailShell || findDetailShell(detailRoot);
    const shellMedia = findShellMediaRoot(shell);
    if (shellMedia) return shellMedia;

    const selectors = [
      ".media-container",
      "[class*='media-container']",
      ".xhs-slider-container",
      ".swiper.note-slider",
      ".note-slider",
      ".swiper"
    ];
    const detailRect = getElementRect(detailRoot);
    const searchRoot = shell || document;
    const candidates = uniqueElements(selectors.flatMap((selector) => Array.from(searchRoot.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => !isInsideCommentArea(node))
      .map((node) => normalizeMediaRoot(node, document))
      .filter(Boolean)
      .filter(isOutsideCollector)
      .filter((node) => !isInsideCommentArea(node))
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.width < 240 || rect.height < 240) return false;
        if (!node.querySelector(".swiper-slide[data-swiper-slide-index], .swiper-slide[data-index]")) return false;
        if (detailRect.width && rect.left > detailRect.right - 24) return false;
        return true;
      })
      .sort((a, b) => scoreDetailMediaRoot(b, detailRect) - scoreDetailMediaRoot(a, detailRect));
    return candidates[0] || null;
  }

  function findShellMediaRoot(shell) {
    if (!shell?.querySelector) return null;
    const direct = Array.from(shell.children || [])
      .filter((node) => node.matches?.(".media-container, [class*='media-container']"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => !isInsideCommentArea(node))
      .find((node) => node.querySelector(".swiper-slide[data-swiper-slide-index], .swiper-slide[data-index], img, [style*='background-image']"));
    if (direct) return direct;

    return Array.from(shell.querySelectorAll(".media-container, [class*='media-container']"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => !isInsideCommentArea(node))
      .filter((node) => node.querySelector(".swiper-slide[data-swiper-slide-index], .swiper-slide[data-index], img, [style*='background-image']"))
      .sort((a, b) => scoreExplicitMediaRoot(b) - scoreExplicitMediaRoot(a))[0] || null;
  }

  function scoreDetailMediaRoot(node, detailRect) {
    const rect = node.getBoundingClientRect();
    const text = cleanText(node.innerText || "");
    let score = scoreExplicitMediaRoot(node);
    const slides = node.querySelectorAll(".swiper-slide[data-swiper-slide-index], .swiper-slide[data-index]").length;
    score += Math.min(slides, 12) * 80;
    if (/\b\d+\s*\/\s*\d+\b/.test(text)) score += 200;
    if (node.querySelector(".swiper-wrapper")) score += 180;
    if (detailRect.width && rect.right <= detailRect.left + 80) score += 300;
    if (rect.left < window.innerWidth * 0.65) score += 120;
    if (rect.right > window.innerWidth * 0.35) score += 80;
    return score;
  }

  function normalizeMediaRoot(node, boundary = document) {
    if (!node?.closest) return node || boundary;
    if (node.matches?.(".media-container, [class*='media-container']")) return node;
    const selectors = [
      ".media-container",
      "[class*='media-container']",
      ".xhs-slider-container",
      ".swiper.note-slider",
      ".note-slider",
      ".swiper"
    ];
    const candidates = selectors
      .map((selector) => node.closest(selector))
      .filter(Boolean)
      .filter((candidate) => boundary === document || boundary.contains(candidate) || candidate === boundary)
      .filter(isOutsideCollector)
      .filter((candidate) => !isInsideCommentArea(candidate))
      .filter((candidate) => candidate.querySelector?.(".swiper-wrapper, .swiper-slide[data-swiper-slide-index], img, [style*='background-image']"));
    return candidates.sort((a, b) => scoreExplicitMediaRoot(b) - scoreExplicitMediaRoot(a))[0] || node;
  }

  function findExplicitMediaRoot(root = document) {
    const selectors = [
      ".media-container",
      "[class*='media-container']",
      ".xhs-slider-container",
      ".swiper.note-slider",
      ".note-slider",
      ".swiper"
    ];
    const candidates = uniqueElements(selectors.flatMap((selector) => Array.from(root.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => !isInsideCommentArea(node))
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.width < 180 || rect.height < 180) return false;
        return Boolean(node.querySelector(".swiper-slide[data-swiper-slide-index], .swiper-slide[data-index], img, [style*='background-image']"));
      })
      .sort((a, b) => scoreExplicitMediaRoot(b) - scoreExplicitMediaRoot(a));
    return candidates[0] || null;
  }

  function scoreExplicitMediaRoot(node) {
    const className = String(node.className || "");
    const text = cleanText(node.innerText || "");
    const rect = node.getBoundingClientRect();
    let score = 0;
    if (/media-container/.test(className)) score += 600;
    if (/xhs-slider-container/.test(className)) score += 500;
    if (/note-slider|swiper/.test(className)) score += 400;
    if (node.querySelector(".swiper-slide[data-swiper-slide-index]")) score += 300;
    if (/\b\d+\s*\/\s*\d+\b/.test(text)) score += 120;
    score += Math.min(rect.width * rect.height / 1000, 300);
    if (/评论|说点什么|回复/.test(text)) score -= 400;
    return score;
  }

  function findCarouselContainer(media, root = document) {
    if (!media || media === root) return null;
    const rootRect = getElementRect(root);
    let node = media;
    let best = null;
    for (let depth = 0; depth < 9 && node?.parentElement && node.parentElement !== root; depth += 1) {
      const parent = node.parentElement;
      const rect = parent.getBoundingClientRect();
      if (!rect.width || !rect.height) break;
      if (rootRect.width && rect.width > rootRect.width * 0.82) break;
      if (looksLikeMediaCarousel(parent)) best = parent;
      node = parent;
    }
    return best;
  }

  function looksLikeMediaCarousel(node) {
    const className = String(node.className || "");
    const text = cleanText(node.innerText || "");
    const largeImages = getLargeMediaImages(node, 120);
    if (/swiper|carousel|slider|slick|slide|note-slider|media/i.test(className)) return true;
    if (largeImages.length >= 2) return true;
    if (/\b\d+\s*\/\s*\d+\b/.test(text)) return true;
    if (node.querySelector("[class*='swiper'], [class*='carousel'], [class*='slider'], [class*='indicator'], [class*='arrow']")) return true;
    return false;
  }

  function findMediaContainer(media, root = document) {
    if (!media || media === root) return media || null;
    const rootRect = getElementRect(root);
    let node = media;
    let best = media;
    for (let depth = 0; depth < 7 && node?.parentElement && node.parentElement !== root; depth += 1) {
      const parent = node.parentElement;
      const rect = parent.getBoundingClientRect();
      const text = cleanText(parent.innerText || "");
      if (!rect.width || !rect.height) break;
      if (rootRect.width && rect.width > rootRect.width * 0.78) break;
      if (/评论|说点什么|回复/.test(text) && text.length > 80) break;
      best = parent;
      node = parent;
    }
    return best;
  }

  function findCommentRoot(root = document) {
    const selectors = [
      ".comments-container",
      ".comment-list",
      "[class*='comments']",
      "[class*='comment-list']",
      "[class*='comment']"
    ];
    const candidates = uniqueElements(selectors.flatMap((selector) => Array.from(root.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => /评论|回复|说点什么/.test(cleanText(node.innerText || node.textContent || "")))
      .sort((a, b) => scoreCommentRoot(b) - scoreCommentRoot(a));
    return candidates[0] || null;
  }

  function scoreCommentRoot(node) {
    const text = cleanText(node.innerText || node.textContent || "");
    let score = Math.min(text.length, 1200);
    if (/共\s*\d+\s*条评论/.test(text)) score += 500;
    if (/说点什么|回复/.test(text)) score += 200;
    return score;
  }

  function findContentRoot(root = document, mediaRoot = null, commentRoot = null) {
    const selectors = [
      ".note-content",
      "[class*='note-content']",
      "[class*='interaction-container']",
      "[class*='detail-content']",
      "[class*='content-container']"
    ];
    const explicit = selectors
      .flatMap((selector) => Array.from(root.querySelectorAll(selector)))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => node !== mediaRoot && node !== commentRoot && !containsNode(node, mediaRoot) && !containsNode(node, commentRoot))
      .find((node) => getReadableText(node).length >= 2);
    if (explicit) return explicit;

    const rootRect = getElementRect(root);
    const mediaRect = mediaRoot ? getElementRect(mediaRoot) : null;
    const nodes = Array.from(root.querySelectorAll("section, article, aside, div"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => node !== mediaRoot && node !== commentRoot && !containsNode(node, mediaRoot) && !containsNode(node, commentRoot))
      .filter((node) => {
        const text = getReadableText(node);
        if (text.length < 4 || text.length > 1800) return false;
        const rect = node.getBoundingClientRect();
        if (rootRect.width && rect.width > rootRect.width * 0.72) return false;
        if (mediaRect && rect.left < mediaRect.right - 20) return false;
        return !/说点什么/.test(text);
      })
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        const aText = getReadableText(a);
        const bText = getReadableText(b);
        return scoreContentRoot(bText, br) - scoreContentRoot(aText, ar);
      });
    return nodes[0] || null;
  }

  function scoreContentRoot(text, rect) {
    let score = Math.min(text.length, 700);
    if (/#[^\s#]+/.test(text)) score += 80;
    if (/共\s*\d+\s*条评论|说点什么/.test(text)) score -= 500;
    score -= Math.max(0, rect.top - 80) / 4;
    return score;
  }

  function isVideoDetail(root = document, mediaRoot = root) {
    const scope = mediaRoot || root;
    if (scope.querySelector?.("video")) return true;
    const text = cleanText(scope.innerText || root.innerText || "");
    return /视频|播放/.test(text) || Boolean(scope.querySelector?.("[class*='video'], [class*='player'], [class*='play']"));
  }

  function injectPageStateBridge() {
    if (document.documentElement.dataset.xhsFeishuBridgeInjected === "true") return;
    document.documentElement.dataset.xhsFeishuBridgeInjected = "true";
    const script = document.createElement("script");
    script.src = chrome.runtime.getURL("src/page-state-bridge.js");
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
  }

  function getNoteStateViaBridge(noteId) {
    if (!noteId) return Promise.resolve({});
    return new Promise((resolve) => {
      const requestId = `xhs-feishu-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const timer = window.setTimeout(() => {
        window.removeEventListener("xhs-feishu-response-note-state", onResponse);
        resolve({});
      }, 800);

      function onResponse(event) {
        if (event.detail?.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("xhs-feishu-response-note-state", onResponse);
        resolve(event.detail || {});
      }

      window.addEventListener("xhs-feishu-response-note-state", onResponse);
      window.dispatchEvent(new CustomEvent("xhs-feishu-request-note-state", {
        detail: { requestId, noteId }
      }));
    });
  }

  function getTitle(root = document) {
    const selectors = [
      "#detail-title",
      ".note-content .title",
      "[data-v-75f790f4] .title",
      "h1"
    ];
    return firstText(selectors, root) || inferTitleFromText(root);
  }

  function getContent(contextOrRoot = document) {
    const root = contextOrRoot?.contentRoot || contextOrRoot?.root || contextOrRoot || document;
    const selectors = [
      "#detail-desc",
      ".note-content .desc",
      ".note-content .content",
      "[class*='desc']"
    ];
    const text = firstText(selectors, root);
    if (text && text.length > 8) return trimDetailContent(text);
    const readable = trimDetailContent(getReadableText(root));
    if (readable && readable.length > 8 && readable.length < 2000) return readable;
    const blocks = Array.from(root.querySelectorAll("span, p, div"))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .map(trimDetailContent)
      .filter((value) => value.length > 20 && value.length < 1200);
    return blocks.sort((a, b) => b.length - a.length)[0] || "";
  }

  function getPublishTime(context) {
    const root = context.contentRoot || context.root || document;
    const selectors = [
      ".date",
      ".publish-time",
      ".note-content .bottom-container",
      "[class*='date']",
      "[class*='time']"
    ];
    const direct = firstText(selectors, root);
    const fromDirect = extractPublishTimeFromText(direct);
    if (fromDirect) return fromDirect;
    return extractPublishTimeFromText(cleanText(root.innerText || root.textContent || ""));
  }

  function getDetailLikeCount(context) {
    return extractMetricNearLabel(context.root || document, ["点赞", "赞"]) ||
      extractInteractionMetricByIndex(context.root || document, 0) ||
      extractMetricFromText(cleanText((context.root || document).innerText || ""), "点赞");
  }

  function getDetailCommentCount(context) {
    return extractMetricNearLabel(context.root || document, ["评论"]) ||
      extractInteractionMetricByIndex(context.root || document, 2) ||
      extractMetricFromText(cleanText((context.root || document).innerText || ""), "评论");
  }

  function extractMetricNearLabel(root, labels) {
    const nodes = Array.from(root.querySelectorAll("span, button, div"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector);

    for (const label of labels) {
      const labelNode = nodes.find((node) => cleanText(node.innerText || node.textContent || "") === label);
      if (!labelNode) continue;
      const candidates = [
        labelNode.previousElementSibling,
        labelNode.nextElementSibling,
        labelNode.parentElement,
        labelNode.parentElement?.previousElementSibling,
        labelNode.parentElement?.nextElementSibling
      ];
      const value = candidates
        .map((node) => cleanText(node?.innerText || node?.textContent || ""))
        .map(extractFirstCount)
        .find(Boolean);
      if (value) return value;
    }
    return "";
  }

  function extractInteractionMetricByIndex(root, index) {
    const selectors = [
      ".interactions",
      ".interaction-container",
      ".interact-container",
      ".engage-bar",
      ".bottom-container",
      "[class*='interaction']",
      "[class*='interact']",
      "[class*='engage']",
      "[class*='bottom']"
    ];
    const containers = uniqueElements(selectors.flatMap((selector) => Array.from(root.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .map((node) => ({
        node,
        counts: extractCountsFromInteractionText(cleanText(node.innerText || node.textContent || "")),
        rect: node.getBoundingClientRect()
      }))
      .filter((item) => item.counts.length >= 3)
      .filter((item) => item.rect.height <= 180)
      .sort((a, b) => scoreInteractionContainer(b) - scoreInteractionContainer(a));

    return containers[0]?.counts[index] || "";
  }

  function scoreInteractionContainer(item) {
    const textLength = cleanText(item.node.innerText || item.node.textContent || "").length;
    return item.rect.bottom + item.counts.length * 80 - Math.max(0, textLength - 80) * 4;
  }

  function extractCountsFromInteractionText(text) {
    return cleanText(text)
      .split(/\s+/)
      .map(extractFirstCount)
      .filter(Boolean)
      .filter((value) => value !== "0");
  }

  function extractMetricFromText(text, label) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const before = text.match(new RegExp(`([\\d.,]+\\s*(?:万|w|k|千|\\+)?)\\s*${escaped}`, "i"));
    if (before) return before[1].replace(/\s+/g, "");
    const after = text.match(new RegExp(`${escaped}\\s*([\\d.,]+\\s*(?:万|w|k|千|\\+)?)`, "i"));
    return after ? after[1].replace(/\s+/g, "") : "";
  }

  function extractFirstCount(text) {
    const match = cleanText(text).match(/[\d.,]+\s*(?:万|w|k|千|\+)?/i);
    return match ? match[0].replace(/\s+/g, "") : "";
  }

  function extractPublishTimeFromText(text) {
    const value = cleanText(text);
    if (!value) return "";
    const patterns = [
      /\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}(?:日)?(?:\s+\d{1,2}:\d{2})?/,
      /\d{1,2}[-/.月]\d{1,2}(?:日)?(?:\s+\d{1,2}:\d{2})?/,
      /(?:刚刚|今天|昨天|前天)(?:\s*\d{1,2}:\d{2})?/,
      /\d+\s*(?:秒|分钟|小时|天|周|月|年)前/
    ];
    return (patterns.map((pattern) => value.match(pattern)?.[0]).find(Boolean) || "").trim();
  }

  function stripContentHashtags(value) {
    return String(value || "")
      .replace(/#[^\s#]+/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  async function getImages(contextOrRoot = document) {
    const isContext = Boolean(contextOrRoot?.root || contextOrRoot?.mediaRoot);
    const context = isContext ? contextOrRoot : { root: contextOrRoot, mediaRoot: contextOrRoot, isVideo: false };
    const root = context.mediaRoot || context.root || document;
    const noteId = DetailCapture.extractNoteId(context.noteUrl || location.href);
    const stateBridgeImages = context.noteState?.images || (await getNoteStateViaBridge(noteId)).images || [];
    const videoCoverImages = context.isVideo ? getVideoCover(context) : [];
    const expectedCount = Math.max(
      getCarouselImageCount(root),
      getCarouselImageCount(context.detailShell || context.root || root),
      stateBridgeImages.length,
      videoCoverImages.length,
      1
    );
    const images = createImageCollector();
    images.addMany(videoCoverImages);
    images.addMany(stateBridgeImages);

    const swiperImages = getSwiperImages(root);
    images.addMany(swiperImages);

    if (images.size < expectedCount && hasSwiperSlides(root) && expectedCount > swiperImages.length) {
      const pagedImages = await safeCollectImages(() => collectSwiperImagesByPaging(context, expectedCount, swiperImages));
      images.addMany(pagedImages);
    }

    const domImages = getImageList(root);
    images.addMany(domImages);

    if (images.size < expectedCount) {
      const carouselImages = await safeCollectImages(() => collectCarouselImages(context, images.toArray()));
      images.addMany(carouselImages);
    }

    const stateImages = await safeCollectImages(() => getStateImagesForNote(context));
    images.addMany(stateImages);

    return images.toArray(Math.max(expectedCount, 30));
  }

  async function safeCollectImages(collector) {
    try {
      const images = await collector();
      return Array.isArray(images) ? images : [];
    } catch (error) {
      console.warn("[xhs-feishu] image collector failed", error);
      return [];
    }
  }

  function createImageCollector() {
    const byKey = new Map();
    let order = 0;
    return {
      get size() {
        return byKey.size;
      },
      add(url) {
        const normalized = normalizeImageUrl(url);
        if (!normalized) return;
        const key = getImageKey(normalized);
        const score = imageUrlScore(normalized);
        const existing = byKey.get(key);
        if (!existing) {
          byKey.set(key, { url: normalized, score, order });
          order += 1;
          return;
        }
        if (score > existing.score) {
          existing.url = normalized;
          existing.score = score;
        }
      },
      addMany(urls = []) {
        urls.forEach((url) => this.add(url));
      },
      toArray(limit = 30) {
        return Array.from(byKey.values())
          .sort((a, b) => a.order - b.order)
          .map((item) => item.url)
          .slice(0, limit);
      }
    };
  }

  function hasSwiperSlides(root = document) {
    const swiperRoot = normalizeMediaRoot(root, document);
    return Boolean(swiperRoot.querySelector?.(".swiper-slide[data-swiper-slide-index], .swiper-slide[data-index]"));
  }

  function getSwiperImages(root = document) {
    const swiperRoot = normalizeMediaRoot(root, document);
    const slides = Array.from(swiperRoot.querySelectorAll(".swiper-slide[data-swiper-slide-index], .swiper-slide[data-index]"))
      .filter(isOutsideCollector)
      .filter((slide) => !isInsideCommentArea(slide));
    if (!slides.length) return [];

    const byIndex = new Map();
    for (const slide of slides) {
      const index = getSlideIndex(slide);
      if (index < 0) continue;
      const url = getBestSlideImageUrl(slide);
      if (!url) continue;
      const isDuplicate = slide.classList.contains("swiper-slide-duplicate");
      const isActive = slide.classList.contains("swiper-slide-active") || slide.classList.contains("swiper-slide-visible");
      const existing = byIndex.get(index);
      if (!existing ||
        shouldReplaceSlideImage({ url, isDuplicate, isActive }, existing)
      ) {
        byIndex.set(index, { index, url, isDuplicate, isActive });
      }
    }

    return Array.from(byIndex.values())
      .sort((a, b) => a.index - b.index)
      .map((item) => item.url)
      .slice(0, 30);
  }

  function getSlideIndex(slide) {
    const raw = slide.getAttribute("data-swiper-slide-index") || slide.getAttribute("data-index") || "";
    const index = Number(raw);
    return Number.isFinite(index) ? index : -1;
  }

  function getBestSlideImageUrl(slide) {
    const preferredSelectors = [
      ".note-slider-img img",
      ".img-container img:not(.live-img)",
      "img:not(.live-img)",
      ".live-img"
    ];
    for (const selector of preferredSelectors) {
      const best = Array.from(slide.querySelectorAll(selector))
        .filter(isOutsideCollector)
        .filter((img) => !isAvatarOrIcon(img, img.getBoundingClientRect()))
        .map(getImageUrlFromElement)
        .filter(Boolean)
        .sort((a, b) => imageUrlScore(b) - imageUrlScore(a))[0];
      if (best) return best;
    }

    const background = extractBackgroundImageUrl(slide);
    return normalizeImageUrl(background);
  }

  function getImageUrlFromElement(img) {
    if (!img) return "";
    const candidates = [
      img.currentSrc,
      img.src,
      img.getAttribute?.("src"),
      img.getAttribute?.("data-src"),
      img.getAttribute?.("data-original"),
      img.getAttribute?.("data-lazy-src"),
      getBestSrcsetUrl(img.getAttribute?.("srcset") || "")
    ];
    return candidates.map(normalizeImageUrl).filter(Boolean).sort((a, b) => imageUrlScore(b) - imageUrlScore(a))[0] || "";
  }

  function getBestSrcsetUrl(srcset) {
    return String(srcset || "")
      .split(",")
      .map((item) => item.trim().split(/\s+/)[0])
      .filter(Boolean)
      .sort((a, b) => imageUrlScore(b) - imageUrlScore(a))[0] || "";
  }

  function isBetterImageUrl(candidate, current) {
    return imageUrlScore(candidate) > imageUrlScore(current);
  }

  function shouldReplaceSlideImage(candidate, existing) {
    if (existing.isDuplicate && !candidate.isDuplicate) return true;
    if (!existing.isActive && candidate.isActive) return true;
    if (existing.isDuplicate === candidate.isDuplicate && existing.isActive === candidate.isActive) {
      return isBetterImageUrl(candidate.url, existing.url);
    }
    return false;
  }

  function imageUrlScore(url) {
    let score = String(url || "").length / 100;
    if (/!nd_/.test(url)) score += 30;
    if (/!nc_/.test(url)) score -= 10;
    if (/webp_3/.test(url)) score += 12;
    if (/mw_1/.test(url)) score -= 8;
    if (/note_pre_post_uhdr|notes_pre_post|note_post/.test(url)) score += 10;
    return score;
  }

  async function collectSwiperImagesByPaging(context, expectedCount, initialImages = []) {
    const root = context.mediaRoot || context.root || document;
    const searchRoot = context.detailShell || context.root || root;
    const urls = [];
    const seen = new Set();
    const pushUrl = (url) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      urls.push(url);
    };
    const indicators = findCarouselIndicators(root);
    const shellIndicators = findCarouselIndicators(searchRoot);
    const usableIndicators = shellIndicators.length > indicators.length ? shellIndicators : indicators;
    const originalIndex = getCurrentCarouselIndex(root);
    const maxSteps = Math.min(expectedCount || usableIndicators.length || 0, 30);

    if (usableIndicators.length >= maxSteps && maxSteps > 1) {
      for (let index = 0; index < maxSteps; index += 1) {
        await activateCarouselIndex(root, index, searchRoot, usableIndicators);
        const url = getActiveSlideImageUrl(root);
        pushUrl(url);
      }
      restoreCarouselIndex(root, usableIndicators, originalIndex);
      return urls.slice(0, 30);
    }

    const nextButton = findCarouselNextButton(root, searchRoot);
    if (!nextButton || maxSteps <= 1) return initialImages;

    for (let step = 0; step < maxSteps; step += 1) {
      const url = getActiveSlideImageUrl(root);
      pushUrl(url);
      const before = url || getCurrentMediaKey(root);
      dispatchRealClick(nextButton);
      await waitForActiveSlideImage(root, before, 1200);
    }

    return urls.length > initialImages.length ? urls.slice(0, 30) : initialImages;
  }

  async function activateCarouselIndex(root, targetIndex, searchRoot = root, indicators = findCarouselIndicators(root)) {
    const currentIndex = getCurrentCarouselIndex(root);
    if (currentIndex === targetIndex) return true;

    const indicator = indicators[targetIndex];
    if (indicator) {
      dispatchRealClick(indicator);
      dispatchRealClick(indicator.querySelector?.(".dot") || indicator.firstElementChild || indicator);
      if (await waitForCarouselIndex(root, targetIndex, 900)) return true;
    }

    return stepCarouselToIndex(root, targetIndex, searchRoot);
  }

  async function stepCarouselToIndex(root, targetIndex, searchRoot = root) {
    const total = getCarouselImageCount(root);
    if (total <= 1) return false;
    let currentIndex = getCurrentCarouselIndex(root);
    const guard = Math.min(total + 2, 32);

    for (let step = 0; step < guard && currentIndex !== targetIndex; step += 1) {
      const forward = (targetIndex - currentIndex + total) % total;
      const backward = (currentIndex - targetIndex + total) % total;
      const button = forward <= backward
        ? findCarouselNextButton(root, searchRoot)
        : findCarouselPrevButton(root, searchRoot);
      if (!button) return false;
      dispatchRealClick(button);
      await waitForCarouselIndexChange(root, currentIndex, 900);
      currentIndex = getCurrentCarouselIndex(root);
    }

    return currentIndex === targetIndex;
  }

  function dispatchRealClick(node) {
    if (!node) return;
    const options = { bubbles: true, cancelable: true, view: window };
    node.dispatchEvent(new MouseEvent("pointerdown", options));
    node.dispatchEvent(new MouseEvent("mousedown", options));
    node.dispatchEvent(new MouseEvent("mouseup", options));
    node.dispatchEvent(new MouseEvent("click", options));
  }

  async function waitForCarouselIndex(root, targetIndex, timeout = 900) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      await delay(80);
      if (getCurrentCarouselIndex(root) === targetIndex) return true;
    }
    return getCurrentCarouselIndex(root) === targetIndex;
  }

  async function waitForCarouselIndexChange(root, previousIndex, timeout = 900) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      await delay(80);
      if (getCurrentCarouselIndex(root) !== previousIndex) return true;
    }
    return false;
  }

  function getActiveSlideImageUrl(root = document) {
    const swiperRoot = normalizeMediaRoot(root, document);
    const active = swiperRoot.querySelector(".swiper-slide-active") ||
      swiperRoot.querySelector(".swiper-slide-visible") ||
      swiperRoot.querySelector(".swiper-slide[data-swiper-slide-index]");
    return active ? getBestSlideImageUrl(active) : "";
  }

  async function waitForActiveSlideImage(root, previousUrl, timeout = 1000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      await delay(80);
      const current = getActiveSlideImageUrl(root);
      if (current && current !== previousUrl) return true;
    }
    return Boolean(getActiveSlideImageUrl(root));
  }

  function getCurrentCarouselIndex(root = document) {
    const text = cleanText(root.innerText || "");
    const fraction = text.match(/\b(\d+)\s*\/\s*\d+\b/);
    return fraction ? Math.max(0, Number(fraction[1]) - 1) : 0;
  }

  function restoreCarouselIndex(root, indicators, originalIndex) {
    if (!Number.isFinite(originalIndex) || originalIndex < 0 || originalIndex >= indicators.length) return;
    const currentIndex = getCurrentCarouselIndex(root);
    if (currentIndex !== originalIndex) dispatchRealClick(indicators[originalIndex]);
  }

  async function collectCarouselImages(context, initialImages = []) {
    const root = context.mediaRoot || context.root || document;
    const searchRoot = context.detailShell || context.root || root;
    const expectedCount = Math.max(getCarouselImageCount(root), getCarouselImageCount(searchRoot));
    const nextButton = findCarouselNextButton(root, searchRoot);
    if (expectedCount <= 1) return initialImages;
    if (!nextButton) return collectCarouselImagesByIndicators(context, initialImages, expectedCount);

    const urls = new Set(initialImages);
    const maxSteps = Math.min(Math.max(expectedCount, 2), 30);
    let previousKey = getCurrentMediaKey(root);

    for (let step = 1; step < maxSteps; step += 1) {
      dispatchRealClick(nextButton);
      await waitForMediaChange(root, previousKey, 900);
      const current = getImageList(root);
      current.forEach((url) => urls.add(url));
      const nextKey = getCurrentMediaKey(root);
      if (!nextKey || nextKey === previousKey) break;
      previousKey = nextKey;
      if (urls.size >= expectedCount) break;
    }

    return Array.from(urls).slice(0, 30);
  }

  async function collectCarouselImagesByIndicators(context, initialImages = [], expectedCount = 1) {
    const root = context.mediaRoot || context.root || document;
    const searchRoot = context.detailShell || context.root || root;
    const indicators = findCarouselIndicators(root);
    const shellIndicators = findCarouselIndicators(searchRoot);
    const usableIndicators = shellIndicators.length > indicators.length ? shellIndicators : indicators;
    if (usableIndicators.length <= 1) return initialImages;

    const urls = new Set(initialImages);
    const maxSteps = Math.min(usableIndicators.length, expectedCount, 30);

    for (let index = 0; index < maxSteps; index += 1) {
      const previousKey = getCurrentMediaKey(root);
      dispatchRealClick(usableIndicators[index]);
      await waitForMediaChange(root, previousKey, index === 0 ? 300 : 900);
      getImageList(root).forEach((url) => urls.add(url));
      if (urls.size >= expectedCount) break;
    }

    return Array.from(urls).slice(0, 30);
  }

  function getCarouselImageCount(root = document) {
    const text = cleanText(root.innerText || "");
    const fraction = text.match(/\b\d+\s*\/\s*(\d+)\b/);
    if (fraction) return Number(fraction[1]) || 1;

    const indicatorSelectors = [
      ".pagination-media-container .pagination-item",
      ".pagination-teleport-container .pagination-item",
      ".pagination-list .pagination-item",
      "[class*='dot']",
      "[class*='indicator']",
      "[class*='pagination'] span",
      "[class*='swiper-pagination'] span",
      "li"
    ];
    const counts = indicatorSelectors.map((selector) => Array.from(root.querySelectorAll(selector))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        const isItem = node.classList?.contains("pagination-item");
        return isItem || (rect.width >= 3 && rect.width <= 28 && rect.height >= 3 && rect.height <= 28);
      }).length);
    return Math.max(1, ...counts);
  }

  function findCarouselIndicators(root = document) {
    const selectors = [
      ".pagination-media-container .pagination-item",
      ".pagination-teleport-container .pagination-item",
      ".pagination-list .pagination-item",
      "[class*='dot']",
      "[class*='indicator']",
      "[class*='pagination'] span",
      "[class*='swiper-pagination'] span",
      "li"
    ];
    const rootRect = getElementRect(root);
    return uniqueElements(selectors.flatMap((selector) => Array.from(root.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        const isItem = node.classList?.contains("pagination-item");
        return (isItem || (rect.width >= 3 &&
          rect.width <= 28 &&
          rect.height >= 3 &&
          rect.height <= 28)) &&
          rect.left >= rootRect.left - 10 &&
          rect.right <= rootRect.right + 10 &&
          rect.top >= rootRect.top + rootRect.height * 0.65;
      })
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  }

  function findCarouselNextButton(mediaRoot = document, searchRoot = mediaRoot) {
    const selectors = [
      "[class*='next']",
      "[class*='arrow-right']",
      "[class*='right-arrow']",
      "[aria-label*='下一']",
      "[aria-label*='next' i]",
      ".arrow-controller.right",
      "button"
    ];
    const rootRect = getElementRect(mediaRoot);
    return uniqueElements(selectors.flatMap((selector) => Array.from(searchRoot.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => !String(node.className || "").includes("forbidden"))
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.width > 96 || rect.height > 96) return false;
        if (rect.left < rootRect.left + rootRect.width * 0.45) return false;
        if (rect.top < rootRect.top - 24 || rect.top > rootRect.bottom + 24) return false;
        return /next|right|arrow|下一|›|＞|>|arrow-controller/.test(`${node.className || ""} ${node.getAttribute("aria-label") || ""} ${node.textContent || ""}`);
      })
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return br.left - ar.left;
      })[0] || null;
  }

  function findCarouselPrevButton(mediaRoot = document, searchRoot = mediaRoot) {
    const selectors = [
      "[class*='prev']",
      "[class*='arrow-left']",
      "[class*='left-arrow']",
      "[aria-label*='上一']",
      "[aria-label*='prev' i]",
      ".arrow-controller.left",
      "button"
    ];
    const rootRect = getElementRect(mediaRoot);
    return uniqueElements(selectors.flatMap((selector) => Array.from(searchRoot.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => !String(node.className || "").includes("forbidden"))
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.width > 96 || rect.height > 96) return false;
        if (rect.left > rootRect.left + rootRect.width * 0.55) return false;
        if (rect.top < rootRect.top - 24 || rect.top > rootRect.bottom + 24) return false;
        return /prev|left|arrow|上一|‹|＜|<|arrow-controller/.test(`${node.className || ""} ${node.getAttribute("aria-label") || ""} ${node.textContent || ""}`);
      })
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0] || null;
  }

  async function waitForMediaChange(root, previousKey, timeout = 900) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      await delay(80);
      const currentKey = getCurrentMediaKey(root);
      if (currentKey && currentKey !== previousKey) return true;
    }
    return false;
  }

  function getCurrentMediaKey(root = document) {
    return getImageList(root).join("|");
  }

  function getVideoCover(context) {
    const root = context.mediaRoot || context.root || document;
    const video = Array.from(root.querySelectorAll("video"))
      .filter(isVisibleElement)
      .sort((a, b) => elementArea(b) - elementArea(a))[0];
    const poster = normalizeImageUrl(video?.poster || "");
    if (poster) return [poster];

    const image = Array.from(root.querySelectorAll("img"))
      .filter((img) => {
        const rect = img.getBoundingClientRect();
        const src = getImageUrlFromElement(img);
        return isOutsideCollector(img) && src && rect.width >= 160 && rect.height >= 160 && !isAvatarOrIcon(img, rect);
      })
      .sort((a, b) => elementArea(b) - elementArea(a))[0];
    const imageSrc = getImageUrlFromElement(image);
    if (imageSrc) return [imageSrc];

    const background = Array.from(root.querySelectorAll("[style*='background-image']"))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .sort((a, b) => elementArea(b) - elementArea(a))
      .map(extractBackgroundImageUrl)
      .map(normalizeImageUrl)
      .find(Boolean);
    return background ? [background] : [];
  }

  function getImageList(root = document) {
    const urls = new Set();
    const candidates = getLargeMediaImages(root, 160);

    candidates.forEach((img) => {
      const src = getImageUrlFromElement(img);
      if (src) urls.add(src);
    });

    Array.from(root.querySelectorAll("[style*='background-image']")).forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (!isOutsideCollector(node) || rect.width < 160 || rect.height < 160) return;
      const src = normalizeImageUrl(extractBackgroundImageUrl(node));
      if (src) urls.add(src);
    });

    return Array.from(urls).slice(0, 30);
  }

  function getLargeMediaImages(root = document, minSize = 160) {
    return Array.from(root.querySelectorAll("img"))
      .filter((img) => {
        const rect = img.getBoundingClientRect();
        const src = getImageUrlFromElement(img);
        return isOutsideCollector(img) &&
          src &&
          rect.width >= minSize &&
          rect.height >= minSize &&
          !isAvatarOrIcon(img, rect) &&
          !isInsideCommentArea(img);
      })
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        const topDiff = ar.top - br.top;
        if (Math.abs(topDiff) > 12) return topDiff;
        return ar.left - br.left;
      });
  }

  function getStateImagesForNote(context) {
    const noteId = DetailCapture.extractNoteId(context.noteUrl || location.href);
    if (!noteId) return [];
    const urls = new Set();
    const scripts = Array.from(document.scripts)
      .map((script) => script.textContent || "")
      .filter((text) => text.includes(noteId) && /xhscdn|image|url|traceId|fileId/.test(text));

    scripts.forEach((text) => {
      const noteIndex = text.indexOf(noteId);
      const start = Math.max(0, noteIndex - 120000);
      const end = Math.min(text.length, noteIndex + 220000);
      const chunk = text.slice(start, end);
      const matches = chunk.match(/https?:\\?\/\\?\/[^"'\s<>]+(?:xhscdn|xiaohongshu)[^"'\s<>]*/g) || [];
      matches
        .map((url) => url.replace(/\\u002F/g, "/").replace(/\\\//g, "/").replace(/\\u0026/g, "&"))
        .map(normalizeImageUrl)
        .filter(Boolean)
        .forEach((url) => urls.add(url));
    });

    return Array.from(urls)
      .filter((url) => !/avatar|icon|emoji|profile/i.test(url))
      .slice(0, 30);
  }

  function getComments(root = document, limit = 5) {
    const selectors = [
      ".comments-container .comment-item",
      ".comment-list .comment-item",
      "[class*='comment-item']"
    ];
    const nodes = uniqueElements(selectors.flatMap((selector) => Array.from(root.querySelectorAll(selector))));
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

    const fallback = Array.from(root.querySelectorAll("span, p"))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .filter((value) => value.length >= 4 && value.length <= 120)
      .filter((value) => !/点赞|收藏|评论|分享|说点什么|展开/.test(value));
    return [...new Set(fallback)].slice(0, limit).map((text) => ({ author: "", text }));
  }

  function firstText(selectors, root = document) {
    for (const selector of selectors) {
      const node = root.querySelector(selector);
      const text = cleanText(node?.innerText || node?.textContent || "");
      if (text) return text;
    }
    return "";
  }

  function inferTitleFromText(root = document) {
    const candidates = Array.from(root.querySelectorAll("h1, h2, strong, [class*='title']"))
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

  function isInsideCommentArea(node) {
    return Boolean(node?.closest?.(".comments-container, .comment-list, [class*='comment-item']"));
  }

  function isOutsideCollector(node) {
    return !node?.closest?.("#xhs-feishu-root");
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

  function getImageKey(url) {
    try {
      const parsed = new URL(url, location.href);
      return parsed.pathname
        .replace(/\/(?:notes?_pre_post|note_pre_post_uhdr|note_pre_post|note_post)[^/]*\//i, "/")
        .replace(/![^/]*$/, "");
    } catch {
      return String(url || "").split("?")[0].replace(/![^/]*$/, "");
    }
  }

  function extractBackgroundImageUrl(node) {
    const match = (node?.getAttribute?.("style") || "").match(/url\(["']?([^"')]+)["']?\)/);
    return match ? match[1] : "";
  }

  function getReadableText(node) {
    return trimDetailContent(cleanText(node?.innerText || node?.textContent || ""));
  }

  function trimDetailContent(value) {
    const lines = cleanText(value)
      .split(/\n+/)
      .map(cleanText)
      .filter(Boolean)
      .filter((line) => !isDetailNoiseLine(line));
    return cleanText(lines.join("\n"))
      .split(/共\s*\d+\s*条评论/)[0]
      .split(/说点什么/)[0]
      .trim();
  }

  function isDetailNoiseLine(line) {
    return /^(点赞|收藏|评论|分享|回复|展开|收起)$/.test(line) ||
      /^(\d+\s*)?(点赞|收藏|评论|分享|回复)$/.test(line) ||
      /^\d+天前|^\d+小时前|^\d+分钟前|^昨天|^今天/.test(line) ||
      /^IP\s*属地/.test(line) ||
      /^共\s*\d+\s*条评论/.test(line);
  }

  function isVisibleElement(node) {
    if (!node?.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  }

  function getElementRect(node) {
    if (node?.getBoundingClientRect) return node.getBoundingClientRect();
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight };
  }

  function elementArea(node) {
    const rect = getElementRect(node);
    return rect.width * rect.height;
  }

  function containsNode(parent, child) {
    return Boolean(parent && child && parent !== child && parent.contains(child));
  }

  function uniqueElements(items) {
    return Array.from(new Set(items));
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  }

  function debounce(fn, delay) {
    let timer = 0;
    return (...args) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn(...args), delay);
    };
  }

  function delay(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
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
