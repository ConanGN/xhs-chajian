(function initXhsFeishuPageStateBridge() {
  if (window.__xhsFeishuPageStateBridgeLoaded) return;
  window.__xhsFeishuPageStateBridgeLoaded = true;

  window.addEventListener("xhs-feishu-request-note-state", (event) => {
    const requestId = event.detail?.requestId || "";
    const noteId = event.detail?.noteId || "";
    const note = noteId ? getNote(noteId) : null;
    const images = note ? extractImageUrls(note) : [];
    const metadata = note ? extractMetadata(note) : {};
    window.dispatchEvent(new CustomEvent("xhs-feishu-response-note-state", {
      detail: { requestId, noteId, images, ...metadata }
    }));
  });

  function getNote(noteId) {
    const state = window.__INITIAL_STATE__;
    const detail = state?.note?.noteDetailMap?.[noteId];
    return detail?.note || detail || null;
  }

  function extractImageUrls(note) {
    const results = [];
    const byKey = new Map();
    const seen = new WeakSet();

    function visit(value, depth = 0) {
      if (value == null || depth > 10) return;
      if (typeof value === "string") {
        addUrl(value);
        return;
      }
      if (typeof value !== "object") return;
      if (seen.has(value)) return;
      seen.add(value);

      if (Array.isArray(value)) {
        value.forEach((item) => visit(item, depth + 1));
        return;
      }

      Object.keys(value).forEach((key) => visit(value[key], depth + 1));
    }

    function addUrl(value) {
      const url = normalizeImageUrl(value);
      if (!url) return;
      const key = getImageKey(url);
      const existing = byKey.get(key);
      if (!existing) {
        const item = { key, url, score: scoreImageUrl(url), order: results.length };
        byKey.set(key, item);
        results.push(item);
        return;
      }
      const score = scoreImageUrl(url);
      if (score > existing.score) {
        existing.url = url;
        existing.score = score;
      }
    }

    visit(note);
    return results
      .sort((a, b) => a.order - b.order)
      .map((item) => item.url)
      .slice(0, 30);
  }

  function extractMetadata(note) {
    return {
      publishTime: normalizePublishTime(findValueByKey(note, /^(time|timestamp|createTime|createdTime|publishTime|lastUpdateTime)$/i)),
      likeCount: findCountByKey(note, /^(likedCount|likeCount|likesCount)$/i),
      commentCount: findCountByKey(note, /^(commentCount|commentsCount|commentNum)$/i)
    };
  }

  function findValueByKey(source, keyPattern) {
    const seen = new WeakSet();

    function visit(value, depth = 0) {
      if (value == null || depth > 8) return "";
      if (typeof value !== "object") return "";
      if (seen.has(value)) return "";
      seen.add(value);

      if (Array.isArray(value)) {
        for (const item of value) {
          const found = visit(item, depth + 1);
          if (found !== "") return found;
        }
        return "";
      }

      for (const key of Object.keys(value)) {
        if (keyPattern.test(key) && value[key] != null && typeof value[key] !== "object") {
          return value[key];
        }
      }

      for (const key of Object.keys(value)) {
        const found = visit(value[key], depth + 1);
        if (found !== "") return found;
      }
      return "";
    }

    return visit(source);
  }

  function findCountByKey(source, keyPattern) {
    const seen = new WeakSet();

    function visit(value, depth = 0) {
      if (value == null || depth > 8) return "";
      if (typeof value !== "object") return "";
      if (seen.has(value)) return "";
      seen.add(value);

      if (Array.isArray(value)) {
        for (const item of value) {
          const found = visit(item, depth + 1);
          if (found) return found;
        }
        return "";
      }

      for (const key of Object.keys(value)) {
        if (!keyPattern.test(key)) continue;
        const normalized = normalizeCount(value[key]);
        if (normalized) return normalized;
      }

      for (const key of Object.keys(value)) {
        const found = visit(value[key], depth + 1);
        if (found) return found;
      }
      return "";
    }

    return visit(source);
  }

  function normalizeCount(value) {
    if (value == null || value === "") return "";
    if (typeof value === "boolean") return "";
    const text = String(value).trim();
    return /[\d.]/.test(text) ? text : "";
  }

  function normalizePublishTime(value) {
    if (value == null || value === "") return "";
    const raw = String(value).trim();
    if (!/^\d+$/.test(raw)) return raw;
    const number = Number(raw);
    if (!Number.isFinite(number) || number <= 0) return raw;
    const timestamp = number < 10000000000 ? number * 1000 : number;
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return raw;
    const pad = (item) => String(item).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function normalizeImageUrl(value) {
    const raw = String(value || "")
      .replace(/\\u002F/g, "/")
      .replace(/\\\//g, "/")
      .replace(/\\u0026/g, "&")
      .trim();
    if (!/^https?:\/\//.test(raw)) return "";
    try {
      const parsed = new URL(raw, location.href);
      if (!/xhscdn|xiaohongshu/.test(parsed.hostname)) return "";
      const href = parsed.href;
      if (/avatar|comment|picasso|emoji|profile|static/i.test(href)) return "";
      if (!/\/(?:notes?_pre_post|note_pre_post|note_post|image)/i.test(parsed.pathname)) return "";
      parsed.protocol = "https:";
      parsed.search = "";
      parsed.hash = "";
      return parsed.href;
    } catch {
      return "";
    }
  }

  function getImageKey(url) {
    try {
      const parsed = new URL(url);
      const match = parsed.pathname.match(/\/(?:notes?_pre_post|note_pre_post_uhdr|note_post)[^/]*\/([^!/?#]+)/i);
      if (match) return match[1];
      return parsed.pathname.replace(/![^/]*$/, "");
    } catch {
      return url;
    }
  }

  function scoreImageUrl(url) {
    let score = String(url || "").length / 100;
    if (/!nd_/.test(url)) score += 30;
    if (/!nc_/.test(url)) score -= 10;
    if (/webp_3/.test(url)) score += 12;
    if (/mw_1/.test(url)) score -= 8;
    if (/note_pre_post_uhdr|notes_pre_post|note_post/.test(url)) score += 10;
    return score;
  }
})();
