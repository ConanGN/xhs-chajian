const DEFAULT_SETTINGS = {
  appId: "",
  appSecret: "",
  baseUrl: "",
  appToken: "",
  tableId: "",
  commentLimit: 5,
  defaultStatus: "未处理",
  defaultTags: [],
  saveImageAttachments: true,
  saveImageUrls: true,
  fillTailEmptyRecordFirst: true,
  enabledFields: {
    title: true,
    content: true,
    noteUrl: true,
    imageAttachments: true,
    imageUrls: true,
    comments: true,
    savedAt: true,
    status: true,
    tags: true
  },
  fieldMap: {
    title: "标题",
    content: "文案",
    noteUrl: "笔记链接",
    imageAttachments: "图片",
    imageUrls: "图片URL",
    comments: "评论",
    savedAt: "保存时间",
    status: "状态",
    tags: "标签"
  }
};

const FIELD_LABELS = {
  title: "标题",
  content: "文案",
  noteUrl: "笔记链接",
  imageAttachments: "图片附件",
  imageUrls: "图片URL",
  comments: "评论",
  savedAt: "保存时间",
  status: "状态",
  tags: "标签"
};

function parseBaseUrl(input) {
  try {
    const url = new URL(input.trim());
    const tokenMatch = url.pathname.match(/\/base\/([^/?#]+)/);
    return {
      appToken: tokenMatch ? tokenMatch[1] : "",
      tableId: url.searchParams.get("table") || ""
    };
  } catch {
    return { appToken: "", tableId: "" };
  }
}

function mergeSettings(saved = {}) {
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    enabledFields: {
      ...DEFAULT_SETTINGS.enabledFields,
      ...(saved.enabledFields || {})
    },
    fieldMap: {
      ...DEFAULT_SETTINGS.fieldMap,
      ...(saved.fieldMap || {})
    }
  };
}
