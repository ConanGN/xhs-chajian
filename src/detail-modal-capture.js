(function initXhsDetailModalCapture() {
  if (window.XhsFeishuDetailModalCapture) return;

  window.XhsFeishuDetailModalCapture = {
    getContext(options = {}) {
      return window.XhsFeishuDetailCapture?.getModalContext?.(options) || null;
    },
    capture(options = {}) {
      return window.XhsFeishuDetailCapture.captureModal(options);
    }
  };
})();
