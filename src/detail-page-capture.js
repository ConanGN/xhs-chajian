(function initXhsDetailPageCapture() {
  if (window.XhsFeishuDetailPageCapture) return;

  window.XhsFeishuDetailPageCapture = {
    getContext(options = {}) {
      return window.XhsFeishuDetailCapture?.getPageContext?.(options) || null;
    },
    capture(options = {}) {
      return window.XhsFeishuDetailCapture.capturePage(options);
    }
  };
})();
