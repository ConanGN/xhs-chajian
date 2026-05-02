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

  setupDetailFab();
  setupDetailPanel();
  setupPanelResize();
  setupListCollector();
  updateDetailFabVisibility();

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
      const settings = await chrome.storage.local.get(["commentLimit"]);
      state.data = collectDetailNote(Number(settings.commentLimit || 5));
      renderDetailPanel();
      openPanel();
    });
  }

  function setupDetailPanel() {
    close.addEventListener("click", closePanel);
    refreshButton.addEventListener("click", () => {
      if (state.panelMode === "list") {
        openListPreview();
        return;
      }
      chrome.storage.local.get(["commentLimit"]).then((settings) => {
        state.data = collectDetailNote(Number(settings.commentLimit || 5));
        renderDetailPanel("已重新采集当前页面。");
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
      if (group === "title" || group === "content" || group === "noteUrl") {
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
    state.cardObserver = new MutationObserver(debounce(scanListCards, 300));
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

  function collectDetailNote(commentLimit) {
    return {
      title: { value: getTitle(), selected: true },
      content: { value: getContent(), selected: true },
      noteUrl: { value: location.href.split("?")[0], selected: true },
      images: getImages().map((url) => ({ url, selected: true })),
      comments: getComments(commentLimit).map((item) => ({ ...item, selected: true }))
    };
  }

  function scanListCards() {
    const cards = getListCards();
    cards.forEach(({ card, data }) => attachCardSelector(card, data));
    updateDetailFabVisibility();
    refreshListBar();
  }

  function updateDetailFabVisibility() {
    fab.style.display = isDetailPage() ? "" : "none";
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
      parsed.search = "";
      parsed.hash = "";
      return parsed.href;
    } catch {
      return "";
    }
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
})();
