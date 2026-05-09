(function initXhsListDeepFlow() {
  if (window.XhsFeishuListDeepFlow) return;

  async function captureSelected(options = {}) {
    const {
      items = [],
      openNote,
      closeNote,
      commentLimit = 5,
      onProgress = () => {},
      delayAfterOpen = 600
    } = options;

    if (typeof openNote !== "function") {
      throw new Error("列表深采集需要提供 openNote 回调。");
    }

    const results = [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      onProgress({ index, total: items.length, item, stage: "opening" });
      await openNote(item);
      await delay(delayAfterOpen);

      onProgress({ index, total: items.length, item, stage: "capturing" });
      const detail = await window.XhsFeishuDetailModalCapture.capture({
        expectedNoteUrl: item.noteUrl,
        commentLimit
      });
      results.push(mergeListAndDetail(item, detail));

      if (typeof closeNote === "function") {
        onProgress({ index, total: items.length, item, stage: "closing" });
        await closeNote(item);
      }
    }

    return results;
  }

  function mergeListAndDetail(listItem, detail) {
    return {
      ...detail,
      list: { ...listItem },
      merged: {
        title: detail.title?.value || listItem.title || "",
        content: detail.content?.value || "",
        noteUrl: detail.noteUrl?.value || listItem.noteUrl || "",
        publishTime: detail.publishTime?.value || "",
        likeCount: detail.likeCount?.value || listItem.likeCount || "",
        commentCount: detail.commentCount?.value || "",
        images: detail.images || [],
        comments: detail.comments || [],
        coverUrl: listItem.coverUrl || "",
        author: listItem.author || "",
        authorUrl: listItem.authorUrl || "",
        isVideo: detail.isVideo || listItem.isVideo || false
      }
    };
  }

  function delay(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  window.XhsFeishuListDeepFlow = {
    captureSelected,
    mergeListAndDetail
  };
})();
