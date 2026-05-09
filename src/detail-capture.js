(function initXhsDetailCapture() {
  if (window.XhsFeishuDetailCapture) return;

  injectPageStateBridge();

  function isDetailPage() {
    return /^\/explore\/[^/?#]+/.test(location.pathname);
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
    function getModalContext() {
      const modal = findModalRoot();
      return modal ? buildContext("detail-modal", modal, extractNoteUrl(modal)) : null;
    }

    function getPageContext() {
      return isDetailPage() ? buildContext("detail-page", document, normalizeNoteUrl(location.href)) : null;
    }

    function getContext() {
      return getModalContext() || getPageContext();
    }

    async function capture(options = {}) {
      const context = getContext();
      if (!context) throw new Error("没有找到打开的笔记详情。");
      return captureFromContext(context, options);
    }

    async function captureModal(options = {}) {
      const context = getModalContext();
      if (!context) throw new Error("没有找到打开的笔记详情弹窗。");
      return captureFromContext(context, options);
    }

    async function capturePage(options = {}) {
      const context = getPageContext();
      if (!context) throw new Error("当前页面不是独立笔记详情页。");
      return captureFromContext(context, options);
    }

    async function captureFromContext(context, options = {}) {
      const commentLimit = Number(options.commentLimit || 5);
      const imageLimit = Number(options.imageLimit || 0);
      const noteUrl = options.expectedNoteUrl || context.noteUrl || normalizeNoteUrl(location.href);
      const noteId = extractNoteId(noteUrl);
      const noteState = await getNoteStateViaBridge(noteId);
      context.noteState = noteState;
      const contentRoot = context.contentRoot || context.root;
      const images = (await getImages(context))
        .slice(0, imageLimit > 0 ? imageLimit : undefined)
        .map((url) => ({ url, selected: true }));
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
        images,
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
        "[role='dialog'], [class*='modal'], [class*='Modal'], [class*='overlay'], [class*='Overlay'], #noteContainer, .note-container"
      ))
        .filter(isVisibleElement)
        .filter(isOutsideCollector)
        .filter(isLikelyModalContainer);

      const shaped = candidates
        .filter(hasDetailShape)
        .sort((a, b) => scoreModalRoot(b) - scoreModalRoot(a))[0];
      if (shaped) return shaped;

      return Array.from(document.querySelectorAll("div"))
        .filter(isVisibleElement)
        .filter(isOutsideCollector)
        .filter(isLikelyModalContainer)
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

    function isLikelyModalContainer(node) {
      if (!node || isListLikeContainer(node)) return false;
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      const className = String(node.className || "");
      const role = node.getAttribute?.("role") || "";
      const id = node.id || "";
      const isExplicitDetail = id === "noteContainer" ||
        node.classList?.contains("note-container") ||
        /note-container|detail-modal|note-detail/i.test(className);
      const isOverlayLike = role === "dialog" ||
        /modal|overlay|dialog/i.test(className) ||
        ["fixed", "sticky"].includes(style.position) ||
        rect.left > 40 ||
        rect.top > 20;
      return isExplicitDetail || isOverlayLike;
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
      if (isListLikeContainer(node)) return false;
      const text = cleanText(node.innerText || "");
      const images = Array.from(node.querySelectorAll("img")).filter((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width >= 220 && rect.height >= 220;
      });
      const hasVideo = Boolean(node.querySelector("video, [class*='video'], [class*='player']"));
      const hasDetailText = /评论|说点什么|点赞|收藏|回复/.test(text);
      const hasDetailShell = Boolean(node.querySelector("#noteContainer, .note-container, .interaction-container, .note-content, #detail-title, #detail-desc"));
      return (images.length > 0 || hasVideo) && hasDetailText && hasDetailShell;
    }

    function isListLikeContainer(node) {
      const className = String(node.className || "");
      const id = node.id || "";
      if (/feeds?|waterfall|masonry|note-list|search-result|explore/i.test(`${id} ${className}`)) return true;
      if (node.closest?.("#xhs-feishu-root")) return true;

      const noteLinks = uniqueNoteLinkCount(node);
      if (noteLinks > 2) return true;

      const largeImages = Array.from(node.querySelectorAll("img")).filter((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width >= 160 && rect.height >= 160 && !isInsideCommentArea(img);
      });
      if (largeImages.length > 3 && noteLinks > 1) return true;

      return false;
    }

    function uniqueNoteLinkCount(node) {
      return new Set(Array.from(node.querySelectorAll("a[href*='/explore/'], a[href*='/discovery/item/']"))
        .map((link) => normalizeNoteUrl(link.href))
        .filter(Boolean)).size;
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
      captureModal,
      capturePage,
      getContext,
      getModalContext,
      getPageContext,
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


  window.XhsFeishuDetailCapture = DetailCapture;
})();
