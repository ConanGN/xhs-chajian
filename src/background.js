importScripts("shared.js");

const FEISHU_API = "https://open.feishu.cn/open-apis";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "SAVE_TO_FEISHU") {
    saveDetailToFeishu(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
    return true;
  }

  if (message.type === "SAVE_LIST_TO_FEISHU") {
    saveListToFeishu(message.payload)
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

async function saveDetailToFeishu(payload) {
  const settings = await getSettings();
  validateSettings(settings);

  const token = await getTenantAccessToken(settings);
  const availableFieldNames = await ensureMappedFields(
    token,
    settings,
    settings.enabledFields,
    settings.fieldMap,
    DETAIL_FIELD_CREATE_TYPES
  );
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

  const skippedFields = getSkippedFields(settings.enabledFields, settings.fieldMap, FIELD_LABELS, availableFieldNames);
  const record = buildDetailRecord(payload, settings, attachmentTokens, availableFieldNames);
  const saved = await saveRecordWithTailEmpty(token, settings, record, settings.enabledFields, settings.fieldMap, availableFieldNames);

  return {
    ...saved,
    uploadFailures,
    skippedFields
  };
}

async function saveListToFeishu(payload) {
  const settings = await getSettings();
  validateSettings(settings);

  const items = (payload?.items || []).filter((item) => item.selected !== false);
  if (!items.length) throw new Error("请先选择要保存的笔记。");

  const token = await getTenantAccessToken(settings);
  const availableFieldNames = await ensureMappedFields(
    token,
    settings,
    settings.listEnabledFields,
    settings.listFieldMap,
    LIST_FIELD_CREATE_TYPES
  );

  const results = [];
  const uploadFailures = [];
  const skippedFields = getSkippedFields(
    settings.listEnabledFields,
    settings.listFieldMap,
    LIST_FIELD_LABELS,
    availableFieldNames
  );

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const attachmentTokens = [];
    if (
      settings.saveImageAttachments &&
      settings.listEnabledFields.coverAttachment &&
      availableFieldNames.has(settings.listFieldMap.coverAttachment) &&
      item.coverUrl
    ) {
      try {
        const uploaded = await uploadImage(token, settings.appToken, item.coverUrl, index + 1);
        attachmentTokens.push(uploaded);
      } catch (error) {
        uploadFailures.push({ url: item.coverUrl, title: item.title || "", reason: error.message || String(error) });
      }
    }

    const record = buildListRecord(item, settings, attachmentTokens, availableFieldNames);
    const saved = await saveRecordWithTailEmpty(
      token,
      settings,
      record,
      settings.listEnabledFields,
      settings.listFieldMap,
      availableFieldNames
    );
    results.push({ title: item.title || "", ...saved });
  }

  return {
    savedCount: results.length,
    results,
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

async function createField(token, settings, fieldName, fieldType) {
  return feishuFetch(
    `/bitable/v1/apps/${encodeURIComponent(settings.appToken)}/tables/${encodeURIComponent(settings.tableId)}/fields`,
    {
      method: "POST",
      body: JSON.stringify({
        field_name: fieldName,
        type: fieldType
      })
    },
    token
  );
}

async function ensureMappedFields(token, settings, enabledFields, fieldMap, createTypes) {
  const fields = await listFields(token, settings);
  const existing = getFieldNameSet(fields);
  const missing = Object.entries(enabledFields)
    .filter(([key, enabled]) => enabled && fieldMap[key] && !existing.has(fieldMap[key]));
  const created = new Set();

  for (const [key] of missing) {
    const fieldName = fieldMap[key];
    if (created.has(fieldName)) continue;
    try {
      await createField(token, settings, fieldName, createTypes[key] || FEISHU_FIELD_TYPES.text);
      created.add(fieldName);
    } catch (error) {
      throw new Error(`自动创建字段失败：${fieldName}。${error.message || String(error)}`);
    }
  }

  if (!missing.length) return existing;

  return getFieldNameSet(await listFields(token, settings));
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

async function saveRecordWithTailEmpty(token, settings, record, enabledFields, fieldMap, availableFieldNames) {
  if (!Object.keys(record).length) {
    throw new Error("没有可写入的字段，请在设置页确认字段映射和多维表格字段名。");
  }

  const emptyRecordId = settings.fillTailEmptyRecordFirst
    ? await findFirstTailEmptyRecordId(token, settings, enabledFields, fieldMap, availableFieldNames)
    : "";
  const saved = emptyRecordId
    ? await updateRecord(token, settings, emptyRecordId, record)
    : await createRecord(token, settings, record);

  return {
    recordId: saved?.record?.record_id || saved?.data?.record?.record_id || emptyRecordId || "",
    mode: emptyRecordId ? "updated-empty-record" : "created-record"
  };
}

async function findFirstTailEmptyRecordId(token, settings, enabledFields, fieldMap, availableFieldNames) {
  const records = await listRecords(token, settings);
  const mappedFields = Object.entries(fieldMap)
    .filter(([key, fieldName]) => enabledFields[key] && fieldName && availableFieldNames.has(fieldName))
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

function buildDetailRecord(payload, settings, attachmentTokens, availableFieldNames) {
  const fields = {};
  const enabled = settings.enabledFields;
  const map = settings.fieldMap;
  const selectedImages = (payload.images || []).filter((image) => image.selected);
  const selectedComments = (payload.comments || []).filter((comment) => comment.selected);
  const contentValue = payload.keepHashtags === true
    ? payload.content?.value || ""
    : stripContentHashtags(payload.content?.value || "");

  if (canWrite("title") && payload.title?.selected) fields[map.title] = payload.title.value || "";
  if (canWrite("content") && payload.content?.selected) fields[map.content] = contentValue;
  if (canWrite("noteUrl") && payload.noteUrl?.selected) {
    fields[map.noteUrl] = {
      text: payload.title?.value || "小红书笔记",
      link: payload.noteUrl.value || ""
    };
  }
  if (canWrite("publishTime") && payload.publishTime?.selected) fields[map.publishTime] = payload.publishTime.value || "";
  if (canWrite("likeCount") && payload.likeCount?.selected) fields[map.likeCount] = payload.likeCount.value || "";
  if (canWrite("commentCount") && payload.commentCount?.selected) fields[map.commentCount] = payload.commentCount.value || "";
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
  if (canWrite("tags") && settings.defaultTags?.length) fields[map.tags] = settings.defaultTags.join("、");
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

function stripContentHashtags(value) {
  return String(value || "")
    .replace(/#[^\s#]+/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function buildListRecord(item, settings, attachmentTokens, availableFieldNames) {
  const fields = {};
  const enabled = settings.listEnabledFields;
  const map = settings.listFieldMap;

  if (canWrite("title")) fields[map.title] = item.title || "";
  if (canWrite("noteUrl")) fields[map.noteUrl] = { text: item.title || "小红书笔记", link: item.noteUrl || "" };
  if (canWrite("coverUrl") && settings.saveImageUrls && item.coverUrl) fields[map.coverUrl] = item.coverUrl;
  if (canWrite("author")) fields[map.author] = item.author || "";
  if (canWrite("authorUrl")) fields[map.authorUrl] = { text: item.author || "作者主页", link: item.authorUrl || "" };
  if (canWrite("content")) fields[map.content] = item.content || "";
  if (canWrite("publishTime")) fields[map.publishTime] = item.publishTime || "";
  if (canWrite("likeCount")) fields[map.likeCount] = item.likeCount || "";
  if (canWrite("commentCount")) fields[map.commentCount] = item.commentCount || "";
  if (canWrite("sourcePage")) fields[map.sourcePage] = item.sourcePage || "";
  if (canWrite("collectType")) fields[map.collectType] = item.deepStatus === "done" ? "列表页深度补全" : "列表页浅采集";
  if (canWrite("isVideo")) fields[map.isVideo] = item.isVideo ? "是" : "否";
  if (canWrite("savedAt")) fields[map.savedAt] = Date.now();
  if (canWrite("status") && settings.defaultStatus) fields[map.status] = settings.defaultStatus;
  if (canWrite("tags") && settings.defaultTags?.length) fields[map.tags] = settings.defaultTags.join("、");
  if (canWrite("coverAttachment") && attachmentTokens.length) {
    fields[map.coverAttachment] = attachmentTokens.map((upload) => ({
      file_token: upload.fileToken,
      name: upload.name
    }));
  }

  return fields;

  function canWrite(key) {
    return Boolean(enabled[key] && map[key] && availableFieldNames.has(map[key]));
  }
}

function getSkippedFields(enabledFields, fieldMap, labels, availableFieldNames) {
  return Object.entries(enabledFields)
    .filter(([key, enabled]) => enabled && fieldMap[key] && !availableFieldNames.has(fieldMap[key]))
    .map(([key]) => labels[key] || key);
}

function getFieldNameSet(fields) {
  return new Set(fields.map((field) => field.field_name || field.name).filter(Boolean));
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
