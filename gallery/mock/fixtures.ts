import type { Library, Page, PageThreadStats, Taxonomy } from "../../src/model";
import type { CloudAnnotationThread } from "../../src/cloud-store";
import type { Transcript } from "../../src/video-transcript";
import type { VideoArticleDraft } from "../../src/video-ai";

const NOW = "2026-12-14T20:00:00.000Z";
const NOW_MS = Date.parse(NOW);

export const DEMO_VIDEO_KEY = "bilibili:BV1LocalMarkDemo:1";
export const DEMO_VIDEO_URL = "https://www.bilibili.com/video/BV1LocalMarkDemo/?p=1";
export const DEMO_WEB_URL = "https://engineering.example.com/interoperable-context-architecture";

export const DEMO_ARTICLE_MARKDOWN = `# Interoperable Context: 设计跨工具的本地知识架构

现代知识工作者的信息分散在网页文章、B 站技术讲座、播客逐字稿和本地 Markdown 笔记里。真正限制检索和思考效率的，往往不是模型能力，而是上下文的碎片化。

## 为什么传统书签工具会失效

传统收藏夹只保存一条 URL。三个月后回看时，你既不记得当时为什么收藏它，也找不到真正打动你的那两句话。更重要的是，网页原文可能失效或改版，而你在阅读时产生的追问没有沉淀下来。

> 好的阅读标注系统应该像透明的玻璃层：平时不打扰阅读，需要回溯时能直接定位到原句、批注与当时的推理链。

## 全媒介统一模型的三个原则

1. **锚点稳定**：无论是网页 DOM 文本、视频字幕时间戳，还是整理后的 Markdown 段落，都能稳定映射到同一份页面记录。
2. **标注与追问合一**：高亮不只是涂色，每一条批注都可以自然演进为一次与 AI 的深度问答线程，并在确认验收后沉淀为可复用的知识卡片。
3. **本地优先与云端同步并存**：写作与归档拥有本地文件的掌控感，同时在任意设备通过网页阅读器继续批注。

## 视觉密度与交互克制

工具型界面的核心竞争力在于**信息信噪比**。高对比度文字、清晰的层级边界、 克制的强调色，能够让用户在连续阅读两小时后依然保持专注，而不是被浮夸的装饰元素分散注意力。

### 侧边栏与阅读器的分工

侧边栏负责轻量化速览与当下操作（快速打标、修改分类、查看本页问答），阅读器则提供沉浸式的长文排布、左侧进度时间线与段落内联批注，两者共享同一套设计语言但各自适配不同视口密度。
`;

export const DEMO_VIDEO_CLEANED_MARKDOWN = `## 核心观点

- 界面风格升级的第一步不是盲目改色，而是先在同一工作台里把高密度（仪表盘/侧边栏）与低密度（阅读器/视频浮层）页面并排校验。
- 好的深色模式不是纯黑配刺眼白字，而是通过 3 层微妙的明度阶梯建立清晰的视觉层次。

## 01 · 为什么需要统一的样式底座 [00:12]

**主讲人**：很多独立开发者在做浏览器插件和配套网页端时，都会遇到一个经典问题：插件侧边栏、视频浮层、仪表盘和网页端阅读器是分不同阶段写出来的，各自有各自的边框色、圆角和字号。

当你想做一次整体视觉升级时，如果在真实环境里来回切标签页、重载扩展、找 B 站视频验证，改一个圆角就要花五分钟。

## 02 · 用真实组件搭建样式画廊 [01:05]

**主讲人**：最省力的办法不是画死板的静态设计稿，而是直接用现有 Vite 工程起一个本地画廊页面，把真实组件放进带假数据的画框里。

这样你既能在一屏里对比整体视觉家族感，又能点开任意一个页面真实地划词、切全屏、展开悬浮球，确认交互手感和视觉层次都过关后再一次性上线。

## 03 · 视觉风格选型的三个维度 [02:18]

**主讲人**：在比较不同风格方案时，建议重点盯住三件事：第一是正文与次级信息的对比度是否足够清晰；第二是卡片、边框、留白在窄侧栏和宽仪表盘下是否都成立；第三是高亮色在亮暗双模式下是否不刺眼。
`;

export const DEMO_TRANSCRIPT: Transcript = {
  key: DEMO_VIDEO_KEY,
  source: "bilibili-ai-subtitle",
  details: "https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/demo_localmark.json",
  tracks: [
    { id: "ai-zh", label: "中文（AI 字幕）" },
    { id: "en", label: "English" },
  ],
  selected: "ai-zh",
  cues: [
    { start: 2, end: 11, text: "大家好，今天我们来聊一聊如何给一个多端知识管理工具做整体前端样式重构。" },
    { start: 12, end: 24, text: "很多独立开发者在做浏览器插件和配套网页端时，都会遇到视觉风格逐渐割裂的问题。" },
    { start: 25, end: 39, text: "侧边栏、视频浮层、仪表盘和网页端阅读器是分阶段写出来的，边框色、圆角和字号往往不统一。" },
    { start: 40, end: 56, text: "如果在真实环境里来回切标签页、重载扩展、找 B 站视频验证，调一次配色就会非常耗时。" },
    { start: 65, end: 79, text: "更高效的方法是直接用现有 Vite 工程起一个本地样式工作台，把真实组件放进带假数据的画框里。" },
    { start: 80, end: 96, text: "既能在一屏里对比整体视觉家族感，又能点开任意界面真实地划词、切全屏、展开悬浮球。" },
    { start: 97, end: 115, text: "顶部放一个方案切换条，通过覆盖样式表瞬间切换几套不同风格，完全不污染正式代码。" },
    { start: 138, end: 154, text: "在比较风格方案时，第一要看正文与次级信息的对比度是否足够清晰、长时间阅读不累眼。" },
    { start: 155, end: 172, text: "第二要看卡片、边框和留白在 380px 窄侧栏和 1440px 宽仪表盘下是否都能站得住。" },
    { start: 173, end: 192, text: "第三要看高亮荧光色在亮色与暗色双模式下，是否既醒目又不会抢走正文本身的可读性。" },
    { start: 193, end: 210, text: "确认最终风格之后，再统一抽离双端 CSS 变量并构建上线，这样一次改造就能彻底收口。" },
  ],
};

export const DEMO_VIDEO_DRAFT: VideoArticleDraft = {
  videoKey: DEMO_VIDEO_KEY,
  sourceTrackId: "ai-zh",
  markdown: DEMO_VIDEO_CLEANED_MARKDOWN,
  updatedAt: NOW,
  model: "deepseek-chat",
};

export function createInitialTaxonomy(): Taxonomy {
  return {
    version: 1,
    revision: NOW,
    categories: [
      { id: "cat-ai", name: "AI 工程", description: "模型架构、Agent 与上下文工程" },
      { id: "cat-design", name: "界面设计", description: "设计系统、排版与交互细节" },
      { id: "cat-dev", name: "前端架构", description: "浏览器扩展、React 与性能优化" },
      { id: "cat-product", name: "产品思考", description: "知识管理与效率工具方法论" },
    ],
    tags: [
      { id: "tag-ui", name: "Design System" },
      { id: "tag-context", name: "Context" },
      { id: "tag-video", name: "视频笔记" },
      { id: "tag-reader", name: "阅读体验" },
      { id: "tag-arch", name: "架构" },
    ],
  };
}

export function createInitialPages(): Page[] {
  return [
    {
      id: "page-ai-context",
      url: DEMO_WEB_URL,
      title: "Interoperable Context: 设计跨工具的本地知识架构",
      favicon: "",
      category: "AI 工程",
      categoryId: "cat-ai",
      tags: ["Context", "架构", "阅读体验"],
      tagIds: ["tag-context", "tag-arch", "tag-reader"],
      rating: 5,
      comment: "非常清晰地总结了锚点稳定、标注追问合一和本地优先三个核心原则，适合作为下一版视觉与信息架构的参考。",
      sourceType: "web",
      contentStage: "cleaned",
      createdAt: "2026-12-12T10:15:00.000Z",
      updatedAt: "2026-12-14T18:30:00.000Z",
      article: {
        markdown: DEMO_ARTICLE_MARKDOWN,
        capturedAt: "2026-12-12T10:16:00.000Z",
        wordCount: 540,
      },
      annotations: [
        {
          id: "mark-web-1",
          text: "好的阅读标注系统应该像透明的玻璃层：平时不打扰阅读，需要回溯时能直接定位到原句、批注与当时的推理链。",
          note: "这句很适合作为本次整体视觉改版的北极星原则：克制、高信噪比。",
          color: "green",
          createdAt: "2026-12-12T10:20:00.000Z",
          updatedAt: "2026-12-14T15:00:00.000Z",
          anchor: {
            kind: "text",
            quote: "好的阅读标注系统应该像透明的玻璃层：平时不打扰阅读，需要回溯时能直接定位到原句、批注与当时的推理链。",
            prefix: "产生的追问没有沉淀下来。",
            suffix: "全媒介统一模型的三个原则",
          },
        },
        {
          id: "mark-web-2",
          text: "高亮不只是涂色，每一条批注都可以自然演进为一次与 AI 的深度问答线程，并在确认验收后沉淀为可复用的知识卡片。",
          note: "在侧边栏和阅读器里，AI 追问状态徽章需要一眼区分「待回复 / 待验收 / 已验收」。",
          color: "yellow",
          createdAt: "2026-12-13T09:12:00.000Z",
          updatedAt: "2026-12-14T16:10:00.000Z",
          anchor: {
            kind: "text",
            quote: "高亮不只是涂色，每一条批注都可以自然演进为一次与 AI 的深度问答线程，并在确认验收后沉淀为可复用的知识卡片。",
            prefix: "标注与追问合一：",
            suffix: "本地优先与云端同步并存",
          },
        },
        {
          id: "mark-web-3",
          text: "工具型界面的核心竞争力在于信息信噪比。高对比度文字、清晰的层级边界、克制的强调色",
          note: "不要低对比灰蒙蒙的阅读风格，保持高对比清晰感。",
          color: "blue",
          createdAt: "2026-12-14T11:40:00.000Z",
          updatedAt: "2026-12-14T11:40:00.000Z",
          anchor: {
            kind: "text",
            quote: "工具型界面的核心竞争力在于信息信噪比",
            prefix: "视觉密度与交互克制",
            suffix: "。高对比度文字",
          },
        },
      ],
      videoMarks: [],
    },
    {
      id: "page-video-ui",
      url: DEMO_VIDEO_URL,
      title: "多端知识工具如何做整体前端样式重构与设计系统落地",
      favicon: "",
      category: "界面设计",
      categoryId: "cat-design",
      tags: ["Design System", "视频笔记"],
      tagIds: ["tag-ui", "tag-video"],
      rating: 5,
      comment: "讲透了用真实组件画廊做方案选型的思路，全屏整理稿的阅读体验很顺手。",
      sourceType: "video_transcript",
      contentStage: "cleaned",
      createdAt: "2026-12-13T14:20:00.000Z",
      updatedAt: "2026-12-14T19:45:00.000Z",
      article: {
        markdown: DEMO_VIDEO_CLEANED_MARKDOWN,
        capturedAt: "2026-12-13T14:30:00.000Z",
        wordCount: 410,
      },
      annotations: [],
      videoMarks: [
        {
          id: "vmark-1",
          videoKey: DEMO_VIDEO_KEY,
          kind: "subtitle",
          time: 25,
          trackId: "ai-zh",
          from: { start: 25, end: 39, index: 2, text: "侧边栏、视频浮层、仪表盘和网页端阅读器是分阶段写出来的，边框色、圆角和字号往往不统一。" },
          to: { start: 25, end: 39, index: 2, text: "侧边栏、视频浮层、仪表盘和网页端阅读器是分阶段写出来的，边框色、圆角和字号往往不统一。" },
          text: "侧边栏、视频浮层、仪表盘和网页端阅读器是分阶段写出来的，边框色、圆角和字号往往不统一。",
          note: "正是 LocalMark 目前的状态，统一放在 Gallery 里对照最直观。",
          color: "yellow",
          createdAt: "2026-12-13T14:22:00.000Z",
          updatedAt: "2026-12-13T14:22:00.000Z",
        },
        {
          id: "vmark-2",
          videoKey: DEMO_VIDEO_KEY,
          kind: "subtitle",
          time: 80,
          trackId: "ai-zh",
          from: { start: 80, end: 96, index: 5, text: "既能在一屏里对比整体视觉家族感，又能点开任意界面真实地划词、切全屏、展开悬浮球。" },
          to: { start: 80, end: 96, index: 5, text: "既能在一屏里对比整体视觉家族感，又能点开任意界面真实地划词、切全屏、展开悬浮球。" },
          text: "既能在一屏里对比整体视觉家族感，又能点开任意界面真实地划词、切全屏、展开悬浮球。",
          note: "支持真实交互体验验证，比纯静态图靠谱得多。",
          color: "green",
          createdAt: "2026-12-13T14:25:00.000Z",
          updatedAt: "2026-12-13T14:25:00.000Z",
        },
        {
          id: "vmark-3",
          videoKey: DEMO_VIDEO_KEY,
          kind: "subtitle",
          time: 155,
          trackId: "ai-zh",
          from: { start: 155, end: 172, index: 8, text: "第二要看卡片、边框和留白在 380px 窄侧栏和 1440px 宽仪表盘下是否都能站得住。" },
          to: { start: 155, end: 172, index: 8, text: "第二要看卡片、边框和留白在 380px 窄侧栏和 1440px 宽仪表盘下是否都能站得住。" },
          text: "第二要看卡片、边框和留白在 380px 窄侧栏和 1440px 宽仪表盘下是否都能站得住。",
          note: "",
          color: "blue",
          createdAt: "2026-12-14T09:10:00.000Z",
          updatedAt: "2026-12-14T09:10:00.000Z",
        },
      ],
    },
    {
      id: "page-podcast-design",
      url: "https://www.xiaoyuzhoufm.com/episode/demo-design-craft",
      title: "Vol.84 从 Linear 到 Anthropic：好用的软件界面有什么共同气质？",
      favicon: "",
      category: "产品思考",
      categoryId: "cat-product",
      tags: ["Design System", "阅读体验"],
      tagIds: ["tag-ui", "tag-reader"],
      rating: 4,
      comment: "讨论了精密工具风与人文排版风的差异，以及如何避免模仿大厂时只抄颜色不抄比例。",
      sourceType: "podcast_transcript",
      contentStage: "cleaned",
      createdAt: "2026-12-11T08:00:00.000Z",
      updatedAt: "2026-12-13T21:10:00.000Z",
      article: {
        markdown: "# Vol.84 好用的软件界面有什么共同气质？\n\n好的设计系统不是靠堆砌特效，而是把边框透明度、字重阶梯和留白比例做到高度一致。",
        capturedAt: "2026-12-11T08:15:00.000Z",
        wordCount: 180,
      },
      annotations: [
        {
          id: "mark-pod-1",
          text: "好的设计系统不是靠堆砌特效，而是把边框透明度、字重阶梯和留白比例做到高度一致。",
          note: "模仿 Anthropic 时应学其排版呼吸感与克制层级，配色换成自己的品牌色系。",
          color: "purple",
          createdAt: "2026-12-11T08:20:00.000Z",
          updatedAt: "2026-12-11T08:20:00.000Z",
          anchor: { kind: "text", quote: "好的设计系统不是靠堆砌特效，而是把边框透明度、字重阶梯和留白比例做到高度一致。", prefix: "", suffix: "" },
        },
      ],
      videoMarks: [],
    },
    {
      id: "page-md-roadmap",
      url: "localmark://doc/frontend-redesign-spec",
      title: "LocalMark 0.5 视觉升级与 Token 统一草案",
      favicon: "",
      category: "前端架构",
      categoryId: "cat-dev",
      tags: ["Design System", "架构"],
      tagIds: ["tag-ui", "tag-arch"],
      rating: 4,
      comment: "记录本次双端样式升级的选型标准与上线检查清单。",
      sourceType: "markdown_doc",
      contentStage: "original",
      createdAt: "2026-12-14T12:00:00.000Z",
      updatedAt: "2026-12-14T17:20:00.000Z",
      article: {
        markdown: "# LocalMark 0.5 视觉升级草案\n\n## 目标\n\n- 统一扩展侧边栏、视频浮层、仪表盘、设置页与网页端的视觉语言\n- 保持高对比度与高信息密度下的舒适阅读感",
        capturedAt: "2026-12-14T12:00:00.000Z",
        wordCount: 95,
      },
      annotations: [],
      videoMarks: [],
    },
  ];
}

export function createInitialThreads(): CloudAnnotationThread[] {
  return [
    {
      id: "thread-1",
      pageId: "page-ai-context",
      annotationId: "mark-web-2",
      quoteText: "高亮不只是涂色，每一条批注都可以自然演进为一次与 AI 的深度问答线程，并在确认验收后沉淀为可复用的知识卡片。",
      headingContext: "全媒介统一模型的三个原则",
      color: "yellow",
      question: "在侧边栏这种 380px 窄宽场景下，如何把“原句高亮 + 用户提问 + AI 回复 + 验收按钮”排得不拥挤？",
      needAi: true,
      status: "pending_review",
      createdAt: NOW_MS - 3600_000,
      updatedAt: NOW_MS - 1800_000,
      replies: [
        {
          id: "reply-1",
          threadId: "thread-1",
          parentReplyId: null,
          role: "assistant",
          bodyMarkdown: "建议采用 **三段式压缩层级**：\n1. 原句用左色条 + 最多 3 行截断展示，保持颜色归属感；\n2. 提问与 AI 回复之间用极细分割线（而非嵌套双层卡片边框），避免窄栏里出现“套娃盒子”；\n3. 底部操作栏仅保留「确认验收」主按钮与「追问」次按钮，视觉焦点一眼到位。",
          modelName: "deepseek-chat",
          createdAt: NOW_MS - 1800_000,
        },
      ],
    },
    {
      id: "thread-2",
      pageId: "page-ai-context",
      annotationId: "mark-web-1",
      quoteText: "好的阅读标注系统应该像透明的玻璃层：平时不打扰阅读，需要回溯时能直接定位到原句、批注与当时的推理链。",
      headingContext: "为什么传统书签工具会失效",
      color: "green",
      question: "如何在暗色模式下同时保证“玻璃层”的通透感和高对比度？",
      needAi: true,
      status: "resolved",
      createdAt: NOW_MS - 7200_000,
      updatedAt: NOW_MS - 5400_000,
      replies: [
        {
          id: "reply-2",
          threadId: "thread-2",
          parentReplyId: null,
          role: "assistant",
          bodyMarkdown: "核心技巧是把透明度控制在 `rgba(18, 22, 28, 0.78)` 配合 `backdrop-filter: blur(14px)`，同时正文文字维持 `#eef3f8`（对比度 > 12:1），并加一条 `1px` 顶部微高光内描边区分层次。",
          modelName: "deepseek-chat",
          createdAt: NOW_MS - 5400_000,
        },
      ],
    },
    {
      id: "thread-3",
      pageId: "page-video-ui",
      annotationId: "vmark-1",
      quoteText: "侧边栏、视频浮层、仪表盘和网页端阅读器是分阶段写出来的，边框色、圆角和字号往往不统一。",
      headingContext: "01 · 为什么需要统一的样式底座",
      color: "yellow",
      question: "视频浮层在 B 站播放器旁边，亮色和暗色各有什么容易踩的坑？",
      needAi: true,
      status: "open",
      createdAt: NOW_MS - 1200_000,
      updatedAt: NOW_MS - 1200_000,
      replies: [],
    },
  ];
}

export function createInitialLibrary(): Library {
  const taxonomy = createInitialTaxonomy();
  const pages = createInitialPages();
  const entries: Library["entries"] = {};
  for (const page of pages) {
    entries[page.id] = {
      page,
      baseJson: null,
      baseMd: null,
      dirty: false,
      mdDirty: false,
    };
  }
  return {
    migrationVersion: 1,
    directoryName: "LocalMark-Vault",
    lastColor: "green",
    highlightPalette: ["green", "yellow", "blue", "purple", "pink"],
    showPageTools: true,
    pageTools: {
      visibility: true,
      element: true,
      sidebar: true,
    },
    autoGenerateMarkdown: true,
    cloudMirrorLocal: false,
    taxonomy,
    entries,
    status: "已连接本地目录 · LocalMark-Vault（样式工作台假数据）",
    errors: [],
  };
}

export function computeThreadStats(threads: CloudAnnotationThread[]): Record<string, PageThreadStats> {
  const stats: Record<string, PageThreadStats> = {};
  for (const t of threads) {
    const s = (stats[t.pageId] ||= { open: 0, pendingReview: 0, resolved: 0, totalReplies: 0 });
    if (t.status === "open") s.open += 1;
    else if (t.status === "pending_review") s.pendingReview += 1;
    else if (t.status === "resolved") s.resolved += 1;
    s.totalReplies += t.replies.length;
  }
  return stats;
}
