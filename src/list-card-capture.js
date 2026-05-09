(function initXhsListCardCapture() {
  if (window.XhsFeishuListCapture) return;

  const NOTE_LINK_SELECTOR = "a[href*='/explore/'], a[href*='/discovery/item/']";

  function scan() {
    if (!isListPage()) return [];
    const roots = getListRoots();
    const seen = new Set();
    const results = [];

    for (const root of roots) {
      const anchors = Array.from(root.querySelectorAll(NOTE_LINK_SELECTOR));
      for (const anchor of anchors) {
        const noteUrl = normalizeNoteUrl(anchor.href);
        if (!noteUrl || seen.has(noteUrl)) continue;
        const card = findCardElement(anchor, root);
        if (!card || card.querySelector(".xhs-feishu-card-check")) continue;
        const data = extractCardData(card, anchor, noteUrl);
        if (!data.coverUrl && !data.title) continue;
        seen.add(noteUrl);
        results.push({ card, data });
      }
    }

    return results;
  }

  function refreshSelected(noteUrls = []) {
    const cards = getAllCardsByUrl();
    return noteUrls.map((noteUrl) => {
      const entry = cards.get(noteUrl);
      if (!entry) {
        return {
          title: "",
          noteUrl,
          coverUrl: "",
          author: "",
          authorUrl: "",
          likeCount: "",
          sourcePage: detectSourcePage(),
          collectType: "列表页浅采集",
          isVideo: false,
          selected: true
        };
      }
      return {
        ...extractCardData(entry.card, entry.anchor, noteUrl),
        selected: true
      };
    });
  }

  function getAllCardsByUrl() {
    const cards = new Map();
    for (const root of getListRoots()) {
      const anchors = Array.from(root.querySelectorAll(NOTE_LINK_SELECTOR));
      for (const anchor of anchors) {
        const noteUrl = normalizeNoteUrl(anchor.href);
        if (!noteUrl || cards.has(noteUrl)) continue;
        const card = findCardElement(anchor, root);
        if (card) cards.set(noteUrl, { card, anchor });
      }
    }
    return cards;
  }

  function isListPage() {
    return !/^\/explore\/[^/?#]+/.test(location.pathname) && (
      location.pathname === "/explore" ||
      /\/user\/profile\//.test(location.pathname) ||
      /search_result/.test(location.href)
    );
  }

  function getListRoots() {
    const selectors = [
      "main",
      "[class*='feeds']",
      "[class*='feed']",
      "[class*='masonry']",
      "[class*='waterfall']",
      "[class*='note-list']",
      "[class*='search-result']",
      "[class*='user-page']"
    ];
    const roots = uniqueElements(selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector))))
      .filter(isVisibleElement)
      .filter(isOutsideCollector)
      .filter((node) => node.querySelector(NOTE_LINK_SELECTOR));
    return roots.length ? roots : [document.body];
  }

  function findCardElement(anchor, root) {
    const explicit = anchor.closest([
      "section",
      "article",
      "[class*='note-item']",
      "[class*='feed-item']",
      "[class*='card']",
      "[class*='cover']"
    ].join(", "));
    const explicitCard = normalizeCardRoot(explicit, root);
    if (explicitCard) return explicitCard;

    let node = anchor;
    let best = null;
    for (let depth = 0; depth < 8 && node && node !== root && node !== document.body; depth += 1) {
      const rect = node.getBoundingClientRect();
      if (rect.width >= 120 && rect.width <= 520 && rect.height >= 160 && rect.height <= 760) {
        const hasNoteLink = Boolean(node.querySelector(NOTE_LINK_SELECTOR));
        const hasCover = Boolean(findCoverImage(node));
        const hasText = getCardTextLines(node).some((line) => isTitleLine(line));
        if (hasNoteLink && hasCover && hasText) best = node;
      }
      node = node.parentElement;
    }
    return best || anchor;
  }

  function normalizeCardRoot(node, root) {
    if (!node || !isVisibleElement(node) || !isOutsideCollector(node)) return null;
    let current = node;
    let best = null;
    for (let depth = 0; depth < 5 && current && current !== root && current !== document.body; depth += 1) {
      const rect = current.getBoundingClientRect();
      const hasNoteLink = Boolean(current.querySelector(NOTE_LINK_SELECTOR));
      const hasCover = Boolean(findCoverImage(current));
      const hasText = getCardTextLines(current).some((line) => isTitleLine(line));
      if (rect.width >= 120 && rect.width <= 520 && rect.height >= 160 && rect.height <= 760 && hasNoteLink && hasCover && hasText) {
        best = current;
      }
      current = current.parentElement;
    }
    return best;
  }

  function extractCardData(card, anchor, noteUrl) {
    const authorLink = findAuthorLink(card);
    const cover = findCoverImage(card);
    const likeCount = extractLikeCount(card);
    const author = extractAuthor(card, authorLink, likeCount);
    const title = extractTitle(card, author, likeCount);

    return {
      title,
      noteUrl,
      coverUrl: normalizeImageUrl(getImageUrl(cover)),
      author,
      authorUrl: authorLink ? new URL(authorLink.href, location.href).href.split("?")[0] : "",
      likeCount,
      sourcePage: detectSourcePage(),
      collectType: "列表页浅采集",
      isVideo: isVideoCard(card)
    };
  }

  function extractTitle(card, author = "", likeCount = "") {
    const selectors = [
      "[class*='title']",
      "[class*='desc']",
      "a[href*='/explore/'] span",
      "a[href*='/explore/']"
    ];
    const direct = selectors
      .flatMap((selector) => Array.from(card.querySelectorAll(selector)))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .find((text) => isTitleLine(text, author, likeCount));
    if (direct) return direct.slice(0, 90);

    return getCardTextLines(card)
      .filter((line) => isTitleLine(line, author, likeCount))
      .sort((a, b) => scoreTitleLine(b) - scoreTitleLine(a))[0]?.slice(0, 90) || "";
  }

  function extractAuthor(card, authorLink, likeCount = "") {
    if (authorLink) {
      const linkText = getCardTextLines(authorLink)
        .map((line) => cleanAuthorName(line, likeCount))
        .find(isAuthorLine);
      if (linkText) return linkText;
    }

    const selectors = [
      "[class*='author']",
      "[class*='user']",
      "[class*='name']",
      "a[href*='/user/profile/']"
    ];
    const direct = selectors
      .flatMap((selector) => Array.from(card.querySelectorAll(selector)))
      .map((node) => cleanAuthorName(cleanText(node.innerText || node.textContent || ""), likeCount))
      .find(isAuthorLine);
    if (direct) return direct;

    const lines = getCardTextLines(card).map((line) => cleanAuthorName(line, likeCount)).filter(Boolean);
    const likeIndex = likeCount ? lines.findIndex((line) => line === likeCount) : -1;
    if (likeIndex > 0) {
      const beforeLike = lines.slice(0, likeIndex).reverse().find(isAuthorLine);
      if (beforeLike) return beforeLike;
    }
    return lines.find(isAuthorLine) || "";
  }

  function extractLikeCount(card) {
    const selectors = [
      "[class*='like']",
      "[class*='count']"
    ];
    const direct = selectors
      .flatMap((selector) => Array.from(card.querySelectorAll(selector)))
      .map((node) => cleanText(node.innerText || node.textContent || ""))
      .map(extractFirstCount)
      .find(Boolean);
    if (direct) return direct;

    const matches = getCardTextLines(card)
      .flatMap((line) => line.match(/(?:^|\s)(\d+(?:\.\d+)?\s*[万wW]?)(?:\s|$)/g) || [])
      .map(cleanText);
    return matches[matches.length - 1] || "";
  }

  function findAuthorLink(card) {
    return Array.from(card.querySelectorAll("a[href*='/user/profile/']")).find(isVisibleElement) || null;
  }

  function findCoverImage(card) {
    const images = Array.from(card.querySelectorAll("img"));
    return images
      .filter((img) => {
        const rect = img.getBoundingClientRect();
        const src = getImageUrl(img);
        return src && rect.width >= 100 && rect.height >= 100 && !isAvatarOrIcon(img, rect);
      })
      .sort((a, b) => elementArea(b) - elementArea(a))[0] || null;
  }

  function getImageUrl(img) {
    if (!img) return "";
    const srcset = String(img.getAttribute("srcset") || "")
      .split(",")
      .map((item) => item.trim().split(/\s+/)[0])
      .filter(Boolean)
      .sort((a, b) => imageUrlScore(b) - imageUrlScore(a))[0] || "";
    return [img.currentSrc, img.src, img.getAttribute("src"), img.getAttribute("data-src"), srcset]
      .map(normalizeImageUrl)
      .filter(Boolean)
      .sort((a, b) => imageUrlScore(b) - imageUrlScore(a))[0] || "";
  }

  function detectSourcePage() {
    if (location.pathname === "/explore") return "首页推荐列表";
    if (/search_result/.test(location.href)) return "搜索列表";
    if (/\/user\/profile\//.test(location.pathname)) {
      const tab = getActiveProfileTabText();
      if (/点赞/.test(tab)) return "个人主页-点赞列表";
      if (/收藏/.test(tab)) return "个人主页-收藏列表";
      return "个人主页-笔记列表";
    }
    return "列表页";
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

  function isVideoCard(card) {
    const text = cleanText(card.innerText || "");
    return /视频|播放/.test(text) || Boolean(card.querySelector("svg[class*='play'], [class*='play'], [class*='video']"));
  }

  function isTitleLine(text, author = "", likeCount = "") {
    const value = cleanText(text);
    if (!value || value.length < 2 || value.length > 90) return false;
    if (isMetaLine(value)) return false;
    if (author && value === author) return false;
    if (likeCount && value === likeCount) return false;
    if (/^\d+(?:\.\d+)?\s*[万wW]?$/.test(value)) return false;
    return true;
  }

  function scoreTitleLine(text) {
    let score = Math.min(cleanText(text).length, 40);
    if (/[！!？?，,。~～]/.test(text)) score += 8;
    if (/^\d/.test(text)) score -= 20;
    return score;
  }

  function isAuthorLine(text) {
    const value = cleanText(text);
    if (!value || value.length > 24) return false;
    if (isMetaLine(value)) return false;
    if (/^\d/.test(value)) return false;
    if (/赞|点赞|收藏|评论|分享/.test(value)) return false;
    if (/\d+(?:\.\d+)?\s*[万wW]?$/.test(value)) return false;
    return true;
  }

  function isMetaLine(text) {
    return /^(置顶|已置顶|赞|点赞|收藏|评论|分享|笔记|关注|视频|图文)$/.test(cleanText(text));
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

  function extractFirstCount(text) {
    const match = cleanText(text).match(/[\d.,]+\s*(?:万|w|W|k|K)?/);
    return match ? match[0].replace(/\s+/g, "") : "";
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

  function imageUrlScore(url) {
    let score = String(url || "").length / 100;
    if (/!nd_/.test(url)) score += 30;
    if (/!nc_/.test(url)) score -= 10;
    if (/webp_3/.test(url)) score += 12;
    if (/mw_1/.test(url)) score -= 8;
    if (/note_pre_post_uhdr|notes_pre_post|note_post/.test(url)) score += 10;
    return score;
  }

  function isAvatarOrIcon(img, rect) {
    const src = img.src || "";
    const className = String(img.className || "");
    if (/avatar|icon|emoji|logo/i.test(src + className)) return true;
    if (Math.abs(rect.width - rect.height) < 8 && rect.width < 96) return true;
    return false;
  }

  function isVisibleElement(node) {
    if (!node?.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  }

  function isOutsideCollector(node) {
    return !node?.closest?.("#xhs-feishu-root");
  }

  function elementArea(node) {
    const rect = node.getBoundingClientRect();
    return rect.width * rect.height;
  }

  function uniqueElements(items) {
    return Array.from(new Set(items));
  }

  function getCardTextLines(node) {
    return cleanText(node?.innerText || node?.textContent || "")
      .split("\n")
      .map(cleanText)
      .filter(Boolean);
  }

  function cleanText(value) {
    return String(value || "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  }

  window.XhsFeishuListCapture = {
    scan,
    refreshSelected,
    isListPage
  };
})();
