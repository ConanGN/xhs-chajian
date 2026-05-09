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
    publishTime: true,
    likeCount: true,
    commentCount: true,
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
    publishTime: "笔记发布时间",
    likeCount: "笔记点赞数量",
    commentCount: "笔记评论数量",
    imageAttachments: "图片",
    imageUrls: "图片URL",
    comments: "评论",
    savedAt: "保存时间",
    status: "状态",
    tags: "标签"
  },
  listEnabledFields: {
    title: true,
    noteUrl: true,
    coverAttachment: true,
    coverUrl: true,
    author: true,
    authorUrl: true,
    content: true,
    publishTime: true,
    likeCount: true,
    commentCount: true,
    sourcePage: true,
    collectType: true,
    isVideo: true,
    savedAt: true,
    status: true,
    tags: true
  },
  listFieldMap: {
    title: "标题",
    noteUrl: "笔记链接",
    coverAttachment: "缩略封面",
    coverUrl: "缩略封面URL",
    author: "作者",
    authorUrl: "作者主页",
    content: "文案",
    publishTime: "笔记发布时间",
    likeCount: "点赞数",
    commentCount: "评论数",
    sourcePage: "来源页面",
    collectType: "采集类型",
    isVideo: "是否视频",
    savedAt: "保存时间",
    status: "状态",
    tags: "标签"
  }
};

const FIELD_LABELS = {
  title: "标题",
  content: "文案",
  noteUrl: "笔记链接",
  publishTime: "笔记发布时间",
  likeCount: "笔记点赞数量",
  commentCount: "笔记评论数量",
  imageAttachments: "图片附件",
  imageUrls: "图片URL",
  comments: "评论",
  savedAt: "保存时间",
  status: "状态",
  tags: "标签"
};

const LIST_FIELD_LABELS = {
  title: "标题",
  noteUrl: "笔记链接",
  coverAttachment: "缩略封面附件",
  coverUrl: "缩略封面URL",
  author: "作者",
  authorUrl: "作者主页",
  content: "文案",
  publishTime: "笔记发布时间",
  likeCount: "点赞数",
  commentCount: "评论数",
  sourcePage: "来源页面",
  collectType: "采集类型",
  isVideo: "是否视频",
  savedAt: "保存时间",
  status: "状态",
  tags: "标签"
};

const FEISHU_FIELD_TYPES = {
  text: 1,
  date: 5,
  url: 15,
  attachment: 17
};

const DETAIL_FIELD_CREATE_TYPES = {
  title: FEISHU_FIELD_TYPES.text,
  content: FEISHU_FIELD_TYPES.text,
  noteUrl: FEISHU_FIELD_TYPES.url,
  publishTime: FEISHU_FIELD_TYPES.text,
  likeCount: FEISHU_FIELD_TYPES.text,
  commentCount: FEISHU_FIELD_TYPES.text,
  imageAttachments: FEISHU_FIELD_TYPES.attachment,
  imageUrls: FEISHU_FIELD_TYPES.text,
  comments: FEISHU_FIELD_TYPES.text,
  savedAt: FEISHU_FIELD_TYPES.date,
  status: FEISHU_FIELD_TYPES.text,
  tags: FEISHU_FIELD_TYPES.text
};

const LIST_FIELD_CREATE_TYPES = {
  title: FEISHU_FIELD_TYPES.text,
  noteUrl: FEISHU_FIELD_TYPES.url,
  coverAttachment: FEISHU_FIELD_TYPES.attachment,
  coverUrl: FEISHU_FIELD_TYPES.text,
  author: FEISHU_FIELD_TYPES.text,
  authorUrl: FEISHU_FIELD_TYPES.url,
  content: FEISHU_FIELD_TYPES.text,
  publishTime: FEISHU_FIELD_TYPES.text,
  likeCount: FEISHU_FIELD_TYPES.text,
  commentCount: FEISHU_FIELD_TYPES.text,
  sourcePage: FEISHU_FIELD_TYPES.text,
  collectType: FEISHU_FIELD_TYPES.text,
  isVideo: FEISHU_FIELD_TYPES.text,
  savedAt: FEISHU_FIELD_TYPES.date,
  status: FEISHU_FIELD_TYPES.text,
  tags: FEISHU_FIELD_TYPES.text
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
    },
    listEnabledFields: {
      ...DEFAULT_SETTINGS.listEnabledFields,
      ...(saved.listEnabledFields || {})
    },
    listFieldMap: {
      ...DEFAULT_SETTINGS.listFieldMap,
      ...(saved.listFieldMap || {})
    }
  };
}
