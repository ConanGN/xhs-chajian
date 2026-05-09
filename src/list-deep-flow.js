(function initXhsListDeepFlow() {
  if (window.XhsFeishuListDeepFlow) return;

  async function captureSelected(options = {}) {
    const {
      items = [],
      openNote = defaultOpenNote,
      closeNote = defaultCloseNote,
      commentLimit = 5,
      imageLimit = 1,
      onProgress = () => {},
      shouldStop = () => false,
      delayAfterOpen = 250,
      modalTimeout = 6000
    } = options;

    const results = [];
    for (let index = 0; index < items.length; index += 1) {
      if (shouldStop()) break;
      const item = items[index];
      try {
        onProgress({ index, total: items.length, item, stage: "opening" });
        await openNote(item);
        await waitForModal(item.noteUrl, modalTimeout);
        await delay(delayAfterOpen);

        onProgress({ index, total: items.length, item, stage: "capturing" });
        const detail = await window.XhsFeishuDetailModalCapture.capture({
          expectedNoteUrl: item.noteUrl,
          commentLimit,
          imageLimit
        });
        const merged = mergeListAndDetail(item, detail);
        results.push(merged);
        onProgress({ index, total: items.length, item, stage: "done", result: merged });
      } catch (error) {
        const failed = {
          ...item,
          deepStatus: "failed",
          deepError: error?.message || String(error) || "深度补全失败"
        };
        results.push(failed);
        onProgress({ index, total: items.length, item, stage: "failed", error, result: failed });
      } finally {
        if (typeof closeNote === "function") {
          onProgress({ index, total: items.length, item, stage: "closing" });
          await closeNote(item);
          await waitForModalClosed(2500);
        }
      }
    }

    return results;
  }

  async function defaultOpenNote(item) {
    const anchor = findNoteAnchor(item.noteUrl);
    if (!anchor) throw new Error("没有找到对应的列表卡片。");
    const card = findNoteCard(anchor);
    const target = findCardClickTarget(card, anchor);
    const releaseNavigationGuard = suppressNoteNavigation(item.noteUrl);
    const restoreHref = temporarilyDisableNoteLinks(item.noteUrl, card || document);
    const restoreRouteGuard = guardRouteChanges(item.noteUrl);
    try {
      dispatchRealClick(target);
      await delay(180);
      if (!window.XhsFeishuDetailModalCapture?.getContext?.() && card && card !== target) {
        dispatchRealClick(card);
        await delay(180);
      }
    } finally {
      restoreRouteGuard();
      restoreHref();
      releaseNavigationGuard();
    }
  }

  async function defaultCloseNote() {
    const context = window.XhsFeishuDetailModalCapture?.getContext?.();
    const root = context?.root || document;
    const closeButton = findCloseButton(root) || findCloseButton(document);
    if (closeButton) {
      dispatchRealClick(closeButton);
      return;
    }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", code: "Escape", bubbles: true }));
  }

  function mergeListAndDetail(listItem, detail) {
    const firstImage = pickCoverImage(listItem, detail);
    const content = stripContentHashtags(detail.content?.value || "");
    const coverUrl = firstImage?.url || listItem.coverUrl || "";
    return {
      ...listItem,
      detail,
      deepStatus: "done",
      deepError: "",
      content,
      publishTime: detail.publishTime?.value || "",
      likeCount: detail.likeCount?.value || listItem.likeCount || "",
      commentCount: detail.commentCount?.value || "",
      images: firstImage ? [firstImage] : [],
      coverUrl,
      comments: detail.comments || [],
      title: detail.title?.value || listItem.title || "",
      noteUrl: detail.noteUrl?.value || listItem.noteUrl || "",
      isVideo: detail.isVideo || listItem.isVideo || false,
      merged: {
        title: detail.title?.value || listItem.title || "",
        content,
        noteUrl: detail.noteUrl?.value || listItem.noteUrl || "",
        publishTime: detail.publishTime?.value || "",
        likeCount: detail.likeCount?.value || listItem.likeCount || "",
        commentCount: detail.commentCount?.value || "",
        images: firstImage ? [firstImage] : [],
        comments: detail.comments || [],
        coverUrl,
        author: listItem.author || "",
        authorUrl: listItem.authorUrl || "",
        isVideo: detail.isVideo || listItem.isVideo || false
      }
    };
  }

  function pickCoverImage(listItem, detail) {
    const detailImages = Array.isArray(detail.images) ? detail.images : [];
    const listCoverKey = getImageKey(listItem.coverUrl || "");
    if (listCoverKey) {
      const matched = detailImages.find((image) => getImageKey(image?.url || "") === listCoverKey);
      if (matched) return matched;

      const fuzzyMatched = detailImages.find((image) => {
        const key = getImageKey(image?.url || "");
        return key && (key.includes(listCoverKey) || listCoverKey.includes(key));
      });
      if (fuzzyMatched) return fuzzyMatched;
    }

    if (detailImages[0]) return detailImages[0];
    return listItem.coverUrl ? { url: listItem.coverUrl, selected: true } : null;
  }

  async function waitForModal(expectedNoteUrl, timeout = 6000) {
    const expectedId = extractNoteId(expectedNoteUrl);
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const context = window.XhsFeishuDetailModalCapture?.getContext?.();
      const actualId = extractNoteId(context?.noteUrl || "");
      if (context && (!expectedId || !actualId || expectedId === actualId)) return context;
      await delay(120);
    }
    throw new Error("打开详情弹窗超时。");
  }

  async function waitForModalClosed(timeout = 2500) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (!window.XhsFeishuDetailModalCapture?.getContext?.()) return true;
      await delay(100);
    }
    return false;
  }

  function findNoteAnchor(noteUrl) {
    const targetId = extractNoteId(noteUrl);
    const anchors = Array.from(document.querySelectorAll("a[href*='/explore/'], a[href*='/discovery/item/']"))
      .filter((anchor) => !anchor.closest("#xhs-feishu-root"));
    return anchors.find((anchor) => {
      const href = normalizeNoteUrl(anchor.href);
      return href === normalizeNoteUrl(noteUrl) || (targetId && extractNoteId(href) === targetId);
    }) || null;
  }

  function findNoteCard(anchor) {
    const explicit = anchor.closest([
      "section",
      "article",
      "[class*='note-item']",
      "[class*='feed-item']",
      "[class*='card']",
      "[class*='cover']"
    ].join(", "));
    if (explicit && isVisibleElement(explicit)) return explicit;

    let node = anchor;
    let best = null;
    for (let depth = 0; depth < 8 && node && node !== document.body; depth += 1) {
      const rect = node.getBoundingClientRect();
      if (rect.width >= 120 && rect.width <= 560 && rect.height >= 160 && rect.height <= 820) {
        if (node.querySelector("img") && node.querySelector("a[href*='/explore/'], a[href*='/discovery/item/']")) {
          best = node;
        }
      }
      node = node.parentElement;
    }
    return best || anchor;
  }

  function findCardClickTarget(card, anchor) {
    const candidates = [
      card?.querySelector("img"),
      card?.querySelector("[class*='cover']"),
      card?.querySelector("[class*='title']"),
      card,
      anchor
    ];
    return candidates.filter(Boolean).find(isVisibleElement) || anchor;
  }

  function suppressNoteNavigation(noteUrl) {
    const expectedId = extractNoteId(noteUrl);
    const expectedUrl = normalizeNoteUrl(noteUrl);
    function guard(event) {
      const anchor = event.target?.closest?.("a[href*='/explore/'], a[href*='/discovery/item/']");
      if (!anchor) return;
      const href = normalizeNoteUrl(anchor.href);
      const sameNote = href === expectedUrl || (expectedId && extractNoteId(href) === expectedId);
      if (sameNote) event.preventDefault();
    }
    document.addEventListener("click", guard, true);
    window.addEventListener("click", guard, true);
    return () => {
      document.removeEventListener("click", guard, true);
      window.removeEventListener("click", guard, true);
    };
  }

  function temporarilyDisableNoteLinks(noteUrl, root = document) {
    const expectedId = extractNoteId(noteUrl);
    const expectedUrl = normalizeNoteUrl(noteUrl);
    const anchors = Array.from(root.querySelectorAll?.("a[href*='/explore/'], a[href*='/discovery/item/']") || [])
      .filter((anchor) => {
        const href = normalizeNoteUrl(anchor.href);
        return href === expectedUrl || (expectedId && extractNoteId(href) === expectedId);
      })
      .map((anchor) => ({
        anchor,
        href: anchor.getAttribute("href"),
        target: anchor.getAttribute("target")
      }));

    anchors.forEach(({ anchor }) => {
      anchor.removeAttribute("href");
      anchor.removeAttribute("target");
      anchor.dataset.xhsFeishuHrefDisabled = "true";
    });

    return () => {
      anchors.forEach(({ anchor, href, target }) => {
        if (href !== null) anchor.setAttribute("href", href);
        if (target !== null) anchor.setAttribute("target", target);
        delete anchor.dataset.xhsFeishuHrefDisabled;
      });
    };
  }

  function guardRouteChanges(noteUrl) {
    const expectedId = extractNoteId(noteUrl);
    if (!expectedId) return () => {};
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    function shouldBlock(url) {
      const nextId = extractNoteId(String(url || ""));
      return nextId && nextId === expectedId;
    }

    history.pushState = function guardedPushState(state, title, url) {
      if (shouldBlock(url)) return undefined;
      return originalPushState.apply(this, arguments);
    };
    history.replaceState = function guardedReplaceState(state, title, url) {
      if (shouldBlock(url)) return undefined;
      return originalReplaceState.apply(this, arguments);
    };

    return () => {
      history.pushState = originalPushState;
      history.replaceState = originalReplaceState;
    };
  }

  function findCloseButton(root) {
    const buttons = Array.from(root.querySelectorAll("button, [role='button'], .close, [class*='close'], [aria-label*='关闭']"))
      .filter((node) => !node.closest("#xhs-feishu-root"))
      .filter(isVisibleElement);
    return buttons.find((node) => {
      const text = cleanText(node.innerText || node.textContent || "");
      const label = node.getAttribute?.("aria-label") || "";
      const className = String(node.className || "");
      return text === "×" || /关闭|close/i.test(`${label} ${className}`);
    }) || null;
  }

  function dispatchRealClick(node) {
    if (!node) return;
    const options = { bubbles: true, cancelable: true, view: window };
    node.dispatchEvent(new MouseEvent("pointerdown", options));
    node.dispatchEvent(new MouseEvent("mousedown", options));
    node.dispatchEvent(new MouseEvent("mouseup", options));
    node.dispatchEvent(new MouseEvent("click", options));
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

  function getImageKey(url) {
    if (!url) return "";
    try {
      const parsed = new URL(url, location.href);
      parsed.search = "";
      return parsed.pathname
        .replace(/\/(?:notes?_pre_post|note_pre_post_uhdr|note_pre_post|note_post)[^/]*\//i, "/")
        .replace(/![^/]*$/, "")
        .replace(/\/+$/, "");
    } catch {
      return String(url || "")
        .split("?")[0]
        .replace(/![^/]*$/, "")
        .replace(/\/+$/, "");
    }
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

  function isVisibleElement(node) {
    if (!node?.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  }

  function stripContentHashtags(value) {
    return String(value || "")
      .replace(/#[^\s#]+/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function delay(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  window.XhsFeishuListDeepFlow = {
    captureSelected,
    mergeListAndDetail
  };
})();
