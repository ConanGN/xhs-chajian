const fieldRows = document.querySelector("#fieldRows");
const listFieldRows = document.querySelector("#listFieldRows");
const statusEl = document.querySelector("#status");

init();

async function init() {
  renderFieldRows(DEFAULT_SETTINGS, "detail");
  renderFieldRows(DEFAULT_SETTINGS, "list");
  const saved = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  fillForm(mergeSettings(saved));

  document.querySelector("#parse").addEventListener("click", parseUrlIntoFields);
  document.querySelector("#save").addEventListener("click", saveSettings);
  document.querySelector("#test").addEventListener("click", testConnection);
}

function fillForm(settings) {
  for (const key of ["appId", "appSecret", "baseUrl", "appToken", "tableId", "defaultStatus", "commentLimit"]) {
    document.querySelector(`#${key}`).value = settings[key] ?? "";
  }
  document.querySelector("#defaultTags").value = (settings.defaultTags || []).join(",");
  document.querySelector("#saveImageAttachments").checked = Boolean(settings.saveImageAttachments);
  document.querySelector("#saveImageUrls").checked = Boolean(settings.saveImageUrls);
  document.querySelector("#fillTailEmptyRecordFirst").checked = Boolean(settings.fillTailEmptyRecordFirst);
  renderFieldRows(settings, "detail");
  renderFieldRows(settings, "list");
}

function renderFieldRows(settings, mode) {
  const isList = mode === "list";
  const map = isList ? settings.listFieldMap : settings.fieldMap;
  const enabled = isList ? settings.listEnabledFields : settings.enabledFields;
  const defaults = isList ? DEFAULT_SETTINGS.listFieldMap : DEFAULT_SETTINGS.fieldMap;
  const labels = isList ? LIST_FIELD_LABELS : FIELD_LABELS;
  const container = isList ? listFieldRows : fieldRows;
  const prefix = isList ? "list-" : "";

  container.innerHTML = Object.keys(defaults).map((key) => `
    <div class="field-row">
      <label class="enable">
        <input type="checkbox" data-${prefix}enabled="${key}" ${enabled?.[key] ? "checked" : ""}>
        ${labels[key]}
      </label>
      <input data-${prefix}field="${key}" value="${escapeAttr(map?.[key] || defaults[key])}">
    </div>
  `).join("");
}

function parseUrlIntoFields() {
  const parsed = parseBaseUrl(document.querySelector("#baseUrl").value);
  if (parsed.appToken) document.querySelector("#appToken").value = parsed.appToken;
  if (parsed.tableId) document.querySelector("#tableId").value = parsed.tableId;
  showStatus(parsed.appToken && parsed.tableId ? "已解析链接。" : "链接里没有解析到完整参数。");
}

async function saveSettings() {
  const settings = collectSettings();
  await chrome.storage.local.set(settings);
  showStatus("设置已保存。");
}

async function testConnection() {
  const settings = collectSettings();
  showStatus("正在测试...");
  const response = await chrome.runtime.sendMessage({ type: "TEST_FEISHU", settings });
  if (!response?.ok) {
    showStatus(response?.error || "测试失败。", true);
    return;
  }
  const names = (response.result.fields || []).map((field) => field.field_name || field.name).filter(Boolean);
  showStatus(names.length ? `连接成功，读取到字段：${names.join("、")}` : "连接成功，但没有读取到字段。");
}

function collectSettings() {
  const baseUrl = document.querySelector("#baseUrl").value.trim();
  const parsed = parseBaseUrl(baseUrl);
  const enabledFields = {};
  const fieldMap = {};
  const listEnabledFields = {};
  const listFieldMap = {};

  for (const key of Object.keys(DEFAULT_SETTINGS.fieldMap)) {
    enabledFields[key] = document.querySelector(`[data-enabled="${key}"]`).checked;
    fieldMap[key] = document.querySelector(`[data-field="${key}"]`).value.trim();
  }

  for (const key of Object.keys(DEFAULT_SETTINGS.listFieldMap)) {
    listEnabledFields[key] = document.querySelector(`[data-list-enabled="${key}"]`).checked;
    listFieldMap[key] = document.querySelector(`[data-list-field="${key}"]`).value.trim();
  }

  return {
    appId: document.querySelector("#appId").value.trim(),
    appSecret: document.querySelector("#appSecret").value.trim(),
    baseUrl,
    appToken: document.querySelector("#appToken").value.trim() || parsed.appToken,
    tableId: document.querySelector("#tableId").value.trim() || parsed.tableId,
    commentLimit: Number(document.querySelector("#commentLimit").value || 5),
    defaultStatus: document.querySelector("#defaultStatus").value,
    defaultTags: document.querySelector("#defaultTags").value.split(",").map((item) => item.trim()).filter(Boolean),
    saveImageAttachments: document.querySelector("#saveImageAttachments").checked,
    saveImageUrls: document.querySelector("#saveImageUrls").checked,
    fillTailEmptyRecordFirst: document.querySelector("#fillTailEmptyRecordFirst").checked,
    enabledFields,
    fieldMap,
    listEnabledFields,
    listFieldMap
  };
}

function showStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.className = isError ? "error" : "";
}

function escapeAttr(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  }[char]));
}
