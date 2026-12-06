export type ReaderStyleSettings = {
  bodyFontSize: number;
  lineHeight: number;
  contentWidth: number;
  tocFontSize: number;
  paragraphSpacing: number;
  listItemSpacing: number;
  flatHeadingSize: number;
  h1Size: number;
  h2Size: number;
  h3Size: number;
  h4Size: number;
  h5Size: number;
  h6Size: number;
  h1MarginTop: number;
  h2MarginTop: number;
  h3MarginTop: number;
  h4MarginTop: number;
  h5MarginTop: number;
  h6MarginTop: number;
  h1MarginBottom: number;
  headingMarginBottom: number;
};

export type ReaderToggleSettings = {
  fontScale: number;
  showTocNumbers: boolean;
  showContentNumbers: boolean;
  headingFontScale: boolean;
  rainbowHeadingColors: boolean;
};

export type ReaderStyleField = {
  key: keyof ReaderStyleSettings;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
};

export type ReaderStyleGroup = {
  title: string;
  fields: ReaderStyleField[];
};

export const FONT_SCALE_MIN = 0.8;
export const FONT_SCALE_MAX = 1.5;
export const FONT_SCALE_STEP = 0.1;

export const READER_TOGGLE_DEFAULTS: Readonly<ReaderToggleSettings> = Object.freeze({
  fontScale: 1,
  showTocNumbers: true,
  showContentNumbers: true,
  headingFontScale: true,
  rainbowHeadingColors: false,
});

export const READER_STYLE_DEFAULTS: Readonly<ReaderStyleSettings> = Object.freeze({
  bodyFontSize: 16,
  lineHeight: 1.5,
  contentWidth: 700,
  tocFontSize: 13,
  paragraphSpacing: 16,
  listItemSpacing: 4.8,
  flatHeadingSize: 23,
  h1Size: 28,
  h2Size: 24,
  h3Size: 21,
  h4Size: 18,
  h5Size: 16,
  h6Size: 15,
  h1MarginTop: 0,
  h2MarginTop: 38,
  h3MarginTop: 32,
  h4MarginTop: 28,
  h5MarginTop: 24,
  h6MarginTop: 24,
  h1MarginBottom: 24,
  headingMarginBottom: 12,
});

export const READER_STYLE_GROUPS: ReaderStyleGroup[] = [
  {
    title: "正文",
    fields: [
      { key: "bodyFontSize", label: "正文字号", unit: "px", min: 12, max: 24, step: 0.5 },
      { key: "lineHeight", label: "正文行高", unit: "倍", min: 1.2, max: 2, step: 0.05 },
      { key: "contentWidth", label: "每行最大宽度", unit: "px", min: 480, max: 1200, step: 10 },
      { key: "tocFontSize", label: "目录字号", unit: "px", min: 10, max: 20, step: 0.5 },
      { key: "paragraphSpacing", label: "段落间距", unit: "px", min: 0, max: 32, step: 1 },
      { key: "listItemSpacing", label: "列表项间距", unit: "px", min: 0, max: 20, step: 1 },
    ],
  },
  {
    title: "标题字号",
    fields: [
      { key: "h1Size", label: "H1", unit: "px", min: 18, max: 48, step: 1 },
      { key: "h2Size", label: "H2", unit: "px", min: 16, max: 40, step: 1 },
      { key: "h3Size", label: "H3", unit: "px", min: 14, max: 36, step: 1 },
      { key: "h4Size", label: "H4", unit: "px", min: 13, max: 32, step: 1 },
      { key: "h5Size", label: "H5", unit: "px", min: 12, max: 28, step: 1 },
      { key: "h6Size", label: "H6", unit: "px", min: 12, max: 28, step: 1 },
      { key: "flatHeadingSize", label: "关闭逐级缩小时", unit: "px", min: 14, max: 36, step: 1 },
    ],
  },
  {
    title: "标题间距",
    fields: [
      { key: "h1MarginTop", label: "H1 段前", unit: "px", min: 0, max: 80, step: 1 },
      { key: "h2MarginTop", label: "H2 段前", unit: "px", min: 0, max: 80, step: 1 },
      { key: "h3MarginTop", label: "H3 段前", unit: "px", min: 0, max: 80, step: 1 },
      { key: "h4MarginTop", label: "H4 段前", unit: "px", min: 0, max: 80, step: 1 },
      { key: "h5MarginTop", label: "H5 段前", unit: "px", min: 0, max: 80, step: 1 },
      { key: "h6MarginTop", label: "H6 段前", unit: "px", min: 0, max: 80, step: 1 },
      { key: "h1MarginBottom", label: "H1 段后", unit: "px", min: 0, max: 48, step: 1 },
      { key: "headingMarginBottom", label: "H2–H6 段后", unit: "px", min: 0, max: 48, step: 1 },
    ],
  },
];

const READER_STYLE_FIELDS = READER_STYLE_GROUPS.flatMap((g) => g.fields);

const TOGGLE_STORAGE_KEY = "localmark-mr-toggles-v1";
const STYLE_STORAGE_KEY = "localmark-mr-style-v1";

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeReaderStyleSettings(
  raw: Partial<ReaderStyleSettings> | null | undefined,
): ReaderStyleSettings {
  const out: ReaderStyleSettings = { ...READER_STYLE_DEFAULTS };
  if (!raw || typeof raw !== "object") return out;
  for (const field of READER_STYLE_FIELDS) {
    const val = raw[field.key];
    if (val !== undefined) {
      out[field.key] = clampNum(val, field.min, field.max, READER_STYLE_DEFAULTS[field.key]);
    }
  }
  return out;
}

export function normalizeReaderToggleSettings(
  raw: Partial<ReaderToggleSettings> | null | undefined,
): ReaderToggleSettings {
  if (!raw || typeof raw !== "object") return { ...READER_TOGGLE_DEFAULTS };
  return {
    fontScale:
      Math.round(
        clampNum(raw.fontScale, FONT_SCALE_MIN, FONT_SCALE_MAX, READER_TOGGLE_DEFAULTS.fontScale) *
          10,
      ) / 10,
    showTocNumbers:
      typeof raw.showTocNumbers === "boolean"
        ? raw.showTocNumbers
        : READER_TOGGLE_DEFAULTS.showTocNumbers,
    showContentNumbers:
      typeof raw.showContentNumbers === "boolean"
        ? raw.showContentNumbers
        : READER_TOGGLE_DEFAULTS.showContentNumbers,
    headingFontScale:
      typeof raw.headingFontScale === "boolean"
        ? raw.headingFontScale
        : READER_TOGGLE_DEFAULTS.headingFontScale,
    rainbowHeadingColors:
      typeof raw.rainbowHeadingColors === "boolean"
        ? raw.rainbowHeadingColors
        : READER_TOGGLE_DEFAULTS.rainbowHeadingColors,
  };
}

export function loadReaderToggleSettings(): ReaderToggleSettings {
  try {
    const raw = window.localStorage.getItem(TOGGLE_STORAGE_KEY);
    if (raw) return normalizeReaderToggleSettings(JSON.parse(raw));
  } catch {}
  return { ...READER_TOGGLE_DEFAULTS };
}

export function saveReaderToggleSettings(settings: ReaderToggleSettings): void {
  try {
    window.localStorage.setItem(TOGGLE_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

export function loadReaderStyleSettings(): ReaderStyleSettings {
  try {
    const raw = window.localStorage.getItem(STYLE_STORAGE_KEY);
    if (raw) return normalizeReaderStyleSettings(JSON.parse(raw));
  } catch {}
  return { ...READER_STYLE_DEFAULTS };
}

export function saveReaderStyleSettings(settings: ReaderStyleSettings): void {
  try {
    window.localStorage.setItem(STYLE_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

export function buildReaderStyleVars(
  toggles: ReaderToggleSettings,
  style: ReaderStyleSettings,
): Record<string, string> {
  return {
    "--font-scale": String(toggles.fontScale),
    "--reader-font-size": `${style.bodyFontSize}px`,
    "--reader-line-height": String(style.lineHeight),
    "--readable-line-width": `${style.contentWidth}px`,
    "--toc-font-size": `${style.tocFontSize}px`,
    "--paragraph-spacing": `${style.paragraphSpacing}px`,
    "--list-item-spacing": `${style.listItemSpacing}px`,
    "--flat-heading-size": `${style.flatHeadingSize}px`,
    "--h1-size": `${style.h1Size}px`,
    "--h2-size": `${style.h2Size}px`,
    "--h3-size": `${style.h3Size}px`,
    "--h4-size": `${style.h4Size}px`,
    "--h5-size": `${style.h5Size}px`,
    "--h6-size": `${style.h6Size}px`,
    "--h1-margin-top": `${style.h1MarginTop}px`,
    "--h2-margin-top": `${style.h2MarginTop}px`,
    "--h3-margin-top": `${style.h3MarginTop}px`,
    "--h4-margin-top": `${style.h4MarginTop}px`,
    "--h5-margin-top": `${style.h5MarginTop}px`,
    "--h6-margin-top": `${style.h6MarginTop}px`,
    "--h1-margin-bottom": `${style.h1MarginBottom}px`,
    "--heading-margin-bottom": `${style.headingMarginBottom}px`,
  };
}
