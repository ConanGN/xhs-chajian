importScripts("shared.js");

const FEISHU_API = "https://open.feishu.cn/open-apis";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "SAVE_TO_FEISHU") {
    saveToFeishu(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
    return true;
  }

  if (message.type === "TEST_FEISHU") {
    testFeishu(message.settings)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
    return true;
  }
});

async function getSettings() {
  const saved = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return mergeSettings(saved);
}

async function saveToFeishu(payload) {
  const settings = await getSettings();
  validateSettings(settings);

  const token = await getTenantAccessToken(settings);
  const baseFields = await listFields(token, settings);
  const availableFieldNames = new Set(baseFields.map((field) => field.field_name || field.name).filter(Boolean));
  const uploadFailures = [];
  const attachmentTokens = [];

  if (
    settings.saveImageAttachments &&
    settings.enabledFields.imageAttachments &&
    availableFieldNames.has(settings.fieldMap.imageAttachments) &&
    payload.images?.length
  ) {
    for (let index = 0; index < payload.images.length; index += 1) {
      const image = payload.images[index];
      if (!image.selected) continue;
      try {
        const uploaded = await uploadImage(token, settings.appToken, image.url, index + 1);
        attachmentTokens.push(uploaded);
      } catch (error) {
        uploadFailures.push({ url: image.url, reason: error.message || String(error) });
      }
    }
  }

  const skippedFields = getSkippedFields(settings, availableFieldNames);
  const record = buildRecord(payload, settings, attachmentTokens, availableFieldNames);
  if (!Object.keys(record).length) {
    throw new Error("没有可写入的字段，请在设置页确认字段映射和多维表格字段名。");
  }
  const emptyRecordId = settings.fillTailEmptyRecordFirst
    ? await findFirstTailEmptyRecordId(token, settings, availableFieldNames)
    : "";
  const saved = emptyRecordId
    ? await updateRecord(token, settings, emptyRecordId, record)
    : await createRecord(token, settings, record);

  return {
    recordId: saved?.record?.record_id || saved?.data?.record?.record_id || emptyRecordId || "",
    mode: emptyRecordId ? "updated-empty-record" : "created-record",
    uploadFailures,
    skippedFields
  };
}

async function testFeishu(inputSettings) {
  const settings = mergeSettings(inputSettings);
  validateSettings(settings);
  const token = await getTenantAccessToken(settings);
  const fields = await listFields(token, settings);
  return { fields };
}

function validateSettings(settings) {
  if (!settings.appId || !settings.appSecret) {
    throw new Error("请先在插件设置里填写飞书 App ID 和 App Secret。");
  }
  if (!settings.appToken || !settings.tableId) {
    throw new Error("请先填写多维表格链接，或手动填写 App Token 和 Table ID。");
  }
}

async function feishuFetch(path, options = {}, token = "") {
  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json; charset=utf-8");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${FEISHU_API}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || (typeof data.code === "number" && data.code !== 0)) {
    throw new Error(data.msg || data.message || `飞书接口请求失败：${response.status}`);
  }
  return data;
}

async function getTenantAccessToken(settings) {
  const data = await feishuFetch("/auth/v3/tenant_access_token/internal", {
    method: "POST",
    body: JSON.stringify({
      app_id: settings.appId,
      app_secret: settings.appSecret
    })
  });
  if (!data.tenant_access_token) {
    throw new Error("没有拿到 tenant_access_token，请检查飞书应用凭证。");
  }
  return data.tenant_access_token;
}

async function listFields(token, settings) {
  const data = await feishuFetch(
    `/bitable/v1/apps/${encodeURIComponent(settings.appToken)}/tables/${encodeURIComponent(settings.tableId)}/fields?page_size=100`,
    { method: "GET" },
    token
  );
  return data.data?.items || [];
}

async function createRecord(token, settings, fields) {
  return feishuFetch(
    `/bitable/v1/apps/${encodeURIComponent(settings.appToken)}/tables/${encodeURIComponent(settings.tableId)}/records`,
    {
      method: "POST",
      body: JSON.stringify({ fields })
    },
    token
  );
}

async function updateRecord(token, settings, recordId, fields) {
  return feishuFetch(
    `/bitable/v1/apps/${encodeURIComponent(settings.appToken)}/tables/${encodeURIComponent(settings.tableId)}/records/${encodeURIComponent(recordId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ fields })
    },
    token
  );
}

async function listRecords(token, settings) {
  const data = await feishuFetch(
    `/bitable/v1/apps/${encodeURIComponent(settings.appToken)}/tables/${encodeURIComponent(settings.tableId)}/records?page_size=100`,
    { method: "GET" },
    token
  );
  return data.data?.items || [];
}

async function findFirstTailEmptyRecordId(token, settings, availableFieldNames) {
  const records = await listRecords(token, settings);
  const mappedFields = Object.entries(settings.fieldMap)
    .filter(([key, fieldName]) => settings.enabledFields[key] && fieldName && availableFieldNames.has(fieldName))
    .map(([, fieldName]) => fieldName);

  let lastNonEmptyIndex = -1;
  const emptiness = records.map((record) => {
    const fields = record.fields || {};
    return mappedFields.every((fieldName) => isEmptyFieldValue(fields[fieldName]));
  });

  emptiness.forEach((isEmpty, index) => {
    if (!isEmpty) lastNonEmptyIndex = index;
  });

  const tailEmptyIndex = emptiness.findIndex((isEmpty, index) => index > lastNonEmptyIndex && isEmpty);
  return tailEmptyIndex >= 0 ? records[tailEmptyIndex]?.record_id || "" : "";
}

function isEmptyFieldValue(value) {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
}

function buildRecord(payload, settings, attachmentTokens, availableFieldNames) {
  const fields = {};
  const enabled = settings.enabledFields;
  const map = settings.fieldMap;
  const selectedImages = (payload.images || []).filter((image) => image.selected);
  const selectedComments = (payload.comments || []).filter((comment) => comment.selected);

  if (canWrite("title") && payload.title?.selected) fields[map.title] = payload.title.value || "";
  if (canWrite("content") && payload.content?.selected) fields[map.content] = payload.content.value || "";
  if (canWrite("noteUrl") && payload.noteUrl?.selected) {
    fields[map.noteUrl] = {
      text: payload.title?.value || "小红书笔记",
      link: payload.noteUrl.value || ""
    };
  }
  if (canWrite("imageUrls") && settings.saveImageUrls && selectedImages.length) {
    fields[map.imageUrls] = selectedImages.map((image, index) => `${index + 1}. ${image.url}`).join("\n");
  }
  if (canWrite("comments") && selectedComments.length) {
    fields[map.comments] = selectedComments.map((comment, index) => {
      const author = comment.author ? `${comment.author}：` : "";
      return `${index + 1}. ${author}${comment.text}`;
    }).join("\n");
  }
  if (canWrite("savedAt")) fields[map.savedAt] = Date.now();
  if (canWrite("status") && settings.defaultStatus) fields[map.status] = settings.defaultStatus;
  if (canWrite("tags") && settings.defaultTags?.length) fields[map.tags] = settings.defaultTags;
  if (canWrite("imageAttachments") && attachmentTokens.length) {
    fields[map.imageAttachments] = attachmentTokens.map((item) => ({
      file_token: item.fileToken,
      name: item.name
    }));
  }

  return fields;

  function canWrite(key) {
    return Boolean(enabled[key] && map[key] && availableFieldNames.has(map[key]));
  }
}

function getSkippedFields(settings, availableFieldNames) {
  return Object.entries(settings.enabledFields)
    .filter(([key, enabled]) => enabled && settings.fieldMap[key] && !availableFieldNames.has(settings.fieldMap[key]))
    .map(([key]) => FIELD_LABELS[key] || key);
}

async function uploadImage(token, appToken, imageUrl, index) {
  const imageResponse = await fetch(imageUrl, {
    credentials: "include",
    referrer: "https://www.xiaohongshu.com/"
  });
  if (!imageResponse.ok) {
    throw new Error(`图片下载失败：${imageResponse.status}`);
  }

  const blob = await imageResponse.blob();
  const extension = guessExtension(blob.type, imageUrl);
  const fileName = `xhs-image-${Date.now()}-${index}.${extension}`;
  const form = new FormData();
  form.append("file_name", fileName);
  form.append("parent_type", "bitable_image");
  form.append("parent_node", appToken);
  form.append("size", String(blob.size));
  form.append("file", blob, fileName);

  const data = await feishuFetch("/drive/v1/medias/upload_all", {
    method: "POST",
    body: form
  }, token);

  const fileToken = data.data?.file_token || data.file_token;
  if (!fileToken) {
    throw new Error("图片上传成功响应中没有 file_token。");
  }
  return { fileToken, name: fileName };
}

function guessExtension(type, url) {
  if (type.includes("png")) return "png";
  if (type.includes("webp")) return "webp";
  if (type.includes("gif")) return "gif";
  const match = url.match(/\.(jpg|jpeg|png|webp|gif)(?:[?#]|$)/i);
  return match ? match[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
}
