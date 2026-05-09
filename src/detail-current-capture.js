(function initXhsDetailCurrentCapture() {
  if (window.XhsFeishuDetailCurrentCapture) return;

  function getContext() {
    return window.XhsFeishuDetailModalCapture?.getContext?.() ||
      window.XhsFeishuDetailPageCapture?.getContext?.() ||
      null;
  }

  async function capture(options = {}) {
    if (window.XhsFeishuDetailModalCapture?.getContext?.()) {
      return window.XhsFeishuDetailModalCapture.capture(options);
    }
    if (window.XhsFeishuDetailPageCapture?.getContext?.()) {
      return window.XhsFeishuDetailPageCapture.capture(options);
    }
    throw new Error("没有找到打开的笔记详情。");
  }

  window.XhsFeishuDetailCurrentCapture = {
    capture,
    getContext
  };
})();
