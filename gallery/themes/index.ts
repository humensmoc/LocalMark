import precisionCss from "./precision.css?raw";

export interface ThemeScheme {
  id: string;
  label: string;
  tagline: string;
  css: string;
}

export const THEME_SCHEMES: ThemeScheme[] = [
  {
    id: "original",
    label: "原版现状",
    tagline: "当前线上 0.4.12 默认样式（基准对照）",
    css: "",
  },
  {
    id: "minimal-linear",
    label: "方案 A · 极简精密 v2",
    tagline: "仪表盘式结构：侧栏左侧图标轨、仪表盘命令栏+图标轨、设置页双栏文档式、网页端左侧筛选列；靛蓝强调色、等宽数字、去掉发光背景",
    css: precisionCss,
  },
  {
    id: "frosted-glass",
    label: "方案 B · 毛玻璃（待深改）",
    tagline: "待方案 A 改造力度确认后，按同等深度重构 Raycast / Arc 毛玻璃深色风",
    css: "",
  },
  {
    id: "editorial-craft",
    label: "方案 C · 人文编排（待深改）",
    tagline: "待方案 A 改造力度确认后，按同等深度重构 Anthropic / Readwise 换色编排风",
    css: "",
  },
  {
    id: "crisp-utility",
    label: "方案 D · 清透层次（待深改）",
    tagline: "待方案 A 改造力度确认后，按同等深度重构 Stripe / Figma 清透层次风",
    css: "",
  },
];
