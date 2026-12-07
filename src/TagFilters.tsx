import { useId, useLayoutEffect, useRef, useState } from "react";
import { inferPageSourceType, type Page, type PageThreadStats, type Taxonomy } from "./model";
import { Icon } from "./Icon";
import { RatingFilterStars } from "./PageRating";

export type RatingFilter = 1 | 2 | 3 | 4 | 5 | "unrated";
export type SourceFilter =
  | ""
  | "web"
  | "video_transcript"
  | "podcast_transcript"
  | "markdown_ai"
  | "markdown_handwritten";
export type ThreadStatusFilter = "" | "open" | "pending_review" | "resolved";
export type TagFilter = {
  category: string;
  tags: string[];
  ratings?: RatingFilter[];
  source?: SourceFilter;
  threadStatus?: ThreadStatusFilter;
};

const ratingSteps = [1, 2, 3, 4, 5] as const;
const SOURCE_OPTIONS: ReadonlyArray<{ id: Exclude<SourceFilter, "">; label: string }> = [
  { id: "web", label: "网页" },
  { id: "video_transcript", label: "视频" },
  { id: "podcast_transcript", label: "播客" },
  { id: "markdown_ai", label: "本地 AI 稿" },
  { id: "markdown_handwritten", label: "本地手写稿" },
];
const THREAD_STATUS_OPTIONS: ReadonlyArray<{ id: Exclude<ThreadStatusFilter, "">; label: string }> = [
  { id: "open", label: "待 AI 回复" },
  { id: "pending_review", label: "待我验收" },
  { id: "resolved", label: "已解决" },
];

const matchesRating = (page: Page, ratings: readonly RatingFilter[] = []) =>
  !ratings.length || ratings.some(rating => rating === "unrated" ? page.rating === undefined : page.rating === rating);

export function matchesSourceFilter(page: Page, source?: SourceFilter): boolean {
  if (!source) return true;
  const st = inferPageSourceType(page);
  if (source === "markdown_ai") return st === "markdown_doc" && (page.docOrigin || "ai_generated") === "ai_generated";
  if (source === "markdown_handwritten") return st === "markdown_doc" && page.docOrigin === "handwritten";
  return st === source;
}

export function matchesThreadStatusFilter(
  page: Page,
  threadStatus?: ThreadStatusFilter,
  threadStatsByPage?: Record<string, PageThreadStats>,
): boolean {
  if (!threadStatus) return true;
  const st = threadStatsByPage?.[page.id];
  if (!st) return false;
  if (threadStatus === "open") return st.open > 0;
  if (threadStatus === "pending_review") return st.pendingReview > 0;
  if (threadStatus === "resolved") return st.resolved > 0;
  return true;
}

export function matchesTagFilter(
  page: Page,
  filter: TagFilter,
  taxonomy?: Taxonomy,
  threadStatsByPage?: Record<string, PageThreadStats>,
) {
  return (!filter.category || (taxonomy ? page.categoryId : page.category) === filter.category)
    && filter.tags.every(tag => (taxonomy ? page.tagIds ?? [] : page.tags).includes(tag))
    && matchesRating(page, filter.ratings)
    && matchesSourceFilter(page, filter.source)
    && matchesThreadStatusFilter(page, filter.threadStatus, threadStatsByPage);
}

const defaultHeight = 180;
const minimumHeight = 84;
const clamp = (height: number, max: number) => Math.max(minimumHeight, Math.min(height, max));

export function TagFilters({
  pages,
  categories,
  tags,
  filter,
  change,
  matches,
  taxonomy,
  storageKey,
  title = "筛选网页",
  showRating = false,
  showSource = false,
  showThreadStatus = false,
  threadStatsByPage,
}: {
  pages: Page[]; categories: string[]; tags: string[]; filter: TagFilter;
  change: (value: TagFilter) => void; matches: (page: Page) => boolean;
  taxonomy?: Taxonomy; storageKey: string; title?: string; showRating?: boolean;
  showSource?: boolean; showThreadStatus?: boolean;
  threadStatsByPage?: Record<string, PageThreadStats>;
}) {
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const optionsId = useId();
  const drag = useRef<{ y: number; height: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [maximumHeight, setMaximumHeight] = useState(defaultHeight);
  const [contentHeight, setContentHeight] = useState(defaultHeight);
  const [preferences, setPreferences] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      const manual = saved?.manual === true;
      const sections = saved?.sections && typeof saved.sections === "object" ? saved.sections : {};
      return {
        collapsed: saved?.collapsed === true,
        manual,
        height: typeof saved?.height === "number" && Number.isFinite(saved.height) ? clamp(saved.height, manual ? 2000 : defaultHeight) : defaultHeight,
        sections: {
          category: sections.category === true,
          rating: sections.rating === true,
          tag: sections.tag === true,
          source: sections.source === true,
          threadStatus: sections.threadStatus === true,
        },
      };
    } catch {
      return {
        collapsed: false,
        manual: false,
        height: defaultHeight,
        sections: { category: false, rating: false, tag: false, source: false, threadStatus: false },
      };
    }
  });
  const height = clamp(preferences.manual ? preferences.height : Math.min(preferences.height, contentHeight), maximumHeight);
  function save(next: typeof preferences) {
    setPreferences(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep controls usable without storage. */ }
  }
  function toggleSection(key: "category" | "rating" | "tag" | "source" | "threadStatus") {
    save({ ...preferences, sections: { ...preferences.sections, [key]: !preferences.sections[key] } });
  }
  useLayoutEffect(() => {
    const parent = panel.current?.parentElement;
    if (!parent) return;
    // Reserve room for the results even when a saved height came from a taller window.
    const measure = () => setMaximumHeight(Math.max(minimumHeight,
      Math.min(window.innerHeight * .65, parent.clientHeight - 160)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  useLayoutEffect(() => {
    const box = panel.current, head = heading.current, scroll = options.current, inner = content.current;
    if (!box || !head || !scroll || !inner) return;
    const measure = () => {
      const boxStyle = getComputedStyle(box), headStyle = getComputedStyle(head), scrollStyle = getComputedStyle(scroll);
      const extra = [boxStyle.paddingTop, boxStyle.paddingBottom, boxStyle.borderTopWidth, boxStyle.borderBottomWidth,
        headStyle.marginTop, headStyle.marginBottom, scrollStyle.paddingTop, scrollStyle.paddingBottom]
        .reduce((total, value) => total + (parseFloat(value) || 0), 0);
      setContentHeight(Math.ceil(inner.getBoundingClientRect().height + head.getBoundingClientRect().height + extra));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(inner); observer.observe(head);
    return () => observer.disconnect();
  }, [
    preferences.collapsed,
    preferences.sections.category,
    preferences.sections.rating,
    preferences.sections.tag,
    preferences.sections.source,
    preferences.sections.threadStatus,
  ]);
  const categoryId = (page: Page) => taxonomy ? page.categoryId : page.category;
  const tagIds = (page: Page) => taxonomy ? page.tagIds ?? [] : page.tags;
  const categoryName = (id: string) => taxonomy?.categories.find(item => item.id === id)?.name ?? id;
  const tagName = (id: string) => taxonomy?.tags.find(item => item.id === id)?.name ?? id;
  const selectedRatings = filter.ratings ?? [];
  const searched = pages.filter(matches);
  const results = searched.filter(page => matchesTagFilter(page, filter, taxonomy, threadStatsByPage));
  const categoryOptions = [...new Set([...(taxonomy?.categories.map(item => item.id) ?? categories), ...(filter.category ? [filter.category] : [])])]
    .map(id => ({
      id,
      count: searched.filter(page =>
        categoryId(page) === id
        && filter.tags.every(tag => tagIds(page).includes(tag))
        && matchesRating(page, selectedRatings)
        && matchesSourceFilter(page, filter.source)
        && matchesThreadStatusFilter(page, filter.threadStatus, threadStatsByPage)).length,
    }))
    .filter(item => item.count > 0 || item.id === filter.category)
    .sort((a, b) => b.count - a.count);
  const ratingCandidates = searched.filter(page =>
    (!filter.category || categoryId(page) === filter.category)
    && filter.tags.every(tag => tagIds(page).includes(tag))
    && matchesSourceFilter(page, filter.source)
    && matchesThreadStatusFilter(page, filter.threadStatus, threadStatsByPage));
  const tagOptions = [...new Set([...(taxonomy?.tags.map(item => item.id) ?? tags), ...filter.tags])]
    .map(id => ({ id, count: results.filter(page => tagIds(page).includes(id)).length }))
    .filter(item => item.count > 0 || filter.tags.includes(item.id))
    .sort((a, b) => b.count - a.count);
  const sourceCandidates = searched.filter(page =>
    (!filter.category || categoryId(page) === filter.category)
    && filter.tags.every(tag => tagIds(page).includes(tag))
    && matchesRating(page, selectedRatings)
    && matchesThreadStatusFilter(page, filter.threadStatus, threadStatsByPage));
  const threadStatusCandidates = searched.filter(page =>
    (!filter.category || categoryId(page) === filter.category)
    && filter.tags.every(tag => tagIds(page).includes(tag))
    && matchesRating(page, selectedRatings)
    && matchesSourceFilter(page, filter.source));
  const activeSourceLabel = SOURCE_OPTIONS.find(item => item.id === filter.source)?.label ?? "";
  const activeThreadStatusLabel = THREAD_STATUS_OPTIONS.find(item => item.id === filter.threadStatus)?.label ?? "";
  const activeCount = Number(!!filter.category) + filter.tags.length + selectedRatings.length + Number(!!filter.source) + Number(!!filter.threadStatus);
  const selectedNames = [
    ...(filter.category ? [categoryName(filter.category)] : []),
    ...selectedRatings.map(rating => rating === "unrated" ? "未评分" : `${rating} 星`),
    ...filter.tags.map(tagName),
    ...(activeSourceLabel ? [activeSourceLabel] : []),
    ...(activeThreadStatusLabel ? [activeThreadStatusLabel] : []),
  ].join("、");
  function toggleRating(rating: RatingFilter) {
    change({ ...filter, ratings: selectedRatings.includes(rating)
      ? selectedRatings.filter(value => value !== rating) : [...selectedRatings, rating] });
  }
  function resize(value: number) { save({ ...preferences, manual: true, height: clamp(value, maximumHeight) }); }
  function resetHeight() { save({ ...preferences, manual: false, height: defaultHeight }); }
  function endDrag() { drag.current = null; setDragging(false); }
  return <section ref={panel} className={`filter-panel resizable-filters${preferences.collapsed ? " collapsed" : ""}`}
    aria-label={showRating ? "网页筛选条件" : "标签筛选条件"} style={{ height: preferences.collapsed ? "auto" : height }}>
    <div className="filter-heading" ref={heading}>
      <button className="filter-collapse" aria-expanded={!preferences.collapsed} aria-controls={optionsId}
        aria-label={preferences.collapsed ? (showRating ? "展开网页筛选" : "展开标签筛选") : (showRating ? "收起网页筛选" : "收起标签筛选")}
        onClick={() => save({ ...preferences, collapsed: !preferences.collapsed })}>
        <Icon name="arrow" size={13} /><b>{title}</b>
        <span>{preferences.collapsed ? "展开" : "收起"}</span>
      </button>
      {!!activeCount && <small className="filter-active-count" title={selectedNames}>已选 {activeCount} 项</small>}
      <button disabled={!activeCount} onClick={() => change({ category: "", tags: [] })}>清空筛选</button>
    </div>
    {!preferences.collapsed && <>
      <div className="filter-options" id={optionsId} ref={options}>
        <div className="filter-options-content" ref={content}>
          <div className="filter-section">
            <button
              type="button"
              className="filter-section-toggle"
              aria-expanded={!preferences.sections.category}
              onClick={() => toggleSection("category")}
            >
              <Icon name="arrow" size={11} />
              <span className="filter-section-title">主分类</span>
              <span className="filter-section-hint">单选</span>
              {filter.category && <span className="filter-section-badge">{categoryName(filter.category)}</span>}
            </button>
            {!preferences.sections.category && (
              <div className="filter-chips" role="group" aria-label="主分类筛选">
                <button className="filter-chip" aria-pressed={!filter.category} onClick={() => change({ ...filter, category: "" })}>全部</button>
                {categoryOptions.map(({ id, count }) => <button key={id} className="filter-chip" aria-pressed={filter.category === id}
                  onClick={() => change({ ...filter, category: filter.category === id ? "" : id })}><span>{categoryName(id)}</span><small>{count}</small></button>)}
              </div>
            )}
          </div>
          {showRating && (
            <div className="filter-section">
              <button
                type="button"
                className="filter-section-toggle"
                aria-expanded={!preferences.sections.rating}
                onClick={() => toggleSection("rating")}
              >
                <Icon name="arrow" size={11} />
                <span className="filter-section-title">评分</span>
                <span className="filter-section-hint">多选</span>
                {selectedRatings.length > 0 && <span className="filter-section-badge">已选 {selectedRatings.length}</span>}
              </button>
              {!preferences.sections.rating && (
                <div className="filter-chips" role="group" aria-label="评分筛选">
                  <button className="filter-chip" aria-pressed={!selectedRatings.length} onClick={() => change({ ...filter, ratings: [] })}>全部</button>
                  <button className="filter-chip" aria-label="未评分" title="未评分" aria-pressed={selectedRatings.includes("unrated")} onClick={() => toggleRating("unrated")}>
                    <RatingFilterStars rating={0} /><small>{ratingCandidates.filter(page => matchesRating(page, ["unrated"])).length}</small>
                  </button>
                  {ratingSteps.map(rating => <button key={rating} className="filter-chip" aria-label={`${rating} 星`} title={`${rating} 星`} aria-pressed={selectedRatings.includes(rating)}
                    onClick={() => toggleRating(rating)}>
                    <RatingFilterStars rating={rating} /><small>{ratingCandidates.filter(page => matchesRating(page, [rating])).length}</small>
                  </button>)}
                </div>
              )}
            </div>
          )}
          <div className="filter-section">
            <button
              type="button"
              className="filter-section-toggle"
              aria-expanded={!preferences.sections.tag}
              title="多个标签同时满足"
              onClick={() => toggleSection("tag")}
            >
              <Icon name="arrow" size={11} />
              <span className="filter-section-title">小标签</span>
              <span className="filter-section-hint">多选</span>
              {filter.tags.length > 0 && <span className="filter-section-badge">已选 {filter.tags.length}</span>}
            </button>
            {!preferences.sections.tag && (
              <div className="filter-chips" role="group" aria-label="小标签筛选">
                {tagOptions.map(({ id, count }) => <button key={id} className="filter-chip" aria-pressed={filter.tags.includes(id)}
                  onClick={() => change({ ...filter, tags: filter.tags.includes(id) ? filter.tags.filter(tag => tag !== id) : [...filter.tags, id] })}>
                  <span>{tagName(id)}</span><small>{count}</small>
                </button>)}
                {!tagOptions.length && <small>当前条件下没有可用的小标签。</small>}
              </div>
            )}
          </div>
          {showSource && (
            <div className="filter-section">
              <button
                type="button"
                className="filter-section-toggle"
                aria-expanded={!preferences.sections.source}
                onClick={() => toggleSection("source")}
              >
                <Icon name="arrow" size={11} />
                <span className="filter-section-title">媒介</span>
                <span className="filter-section-hint">单选</span>
                {activeSourceLabel && <span className="filter-section-badge">{activeSourceLabel}</span>}
              </button>
              {!preferences.sections.source && (
                <div className="filter-chips" role="group" aria-label="媒介筛选">
                  <button className="filter-chip" aria-pressed={!filter.source} onClick={() => change({ ...filter, source: "" })}>全部</button>
                  {SOURCE_OPTIONS.map(({ id, label }) => (
                    <button
                      key={id}
                      className="filter-chip"
                      aria-pressed={filter.source === id}
                      onClick={() => change({ ...filter, source: filter.source === id ? "" : id })}
                    >
                      <span>{label}</span>
                      <small>{sourceCandidates.filter(page => matchesSourceFilter(page, id)).length}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {showThreadStatus && (
            <div className="filter-section">
              <button
                type="button"
                className="filter-section-toggle"
                aria-expanded={!preferences.sections.threadStatus}
                onClick={() => toggleSection("threadStatus")}
              >
                <Icon name="arrow" size={11} />
                <span className="filter-section-title">问答状态</span>
                <span className="filter-section-hint">单选</span>
                {activeThreadStatusLabel && <span className="filter-section-badge">{activeThreadStatusLabel}</span>}
              </button>
              {!preferences.sections.threadStatus && (
                <div className="filter-chips" role="group" aria-label="问答状态筛选">
                  <button className="filter-chip" aria-pressed={!filter.threadStatus} onClick={() => change({ ...filter, threadStatus: "" })}>全部</button>
                  {THREAD_STATUS_OPTIONS.map(({ id, label }) => (
                    <button
                      key={id}
                      className="filter-chip"
                      aria-pressed={filter.threadStatus === id}
                      onClick={() => change({ ...filter, threadStatus: filter.threadStatus === id ? "" : id })}
                    >
                      <span>{label}</span>
                      <small>{threadStatusCandidates.filter(page => matchesThreadStatusFilter(page, id, threadStatsByPage)).length}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className={`filter-height-divider${dragging ? " dragging" : ""}`} role="separator" tabIndex={0}
        aria-label={showRating ? "调整网页筛选区域高度" : "调整标签区域高度"} aria-orientation="horizontal" aria-controls={optionsId}
        aria-valuemin={minimumHeight} aria-valuemax={Math.round(maximumHeight)} aria-valuenow={Math.round(height)} aria-valuetext={`${Math.round(height)} 像素`}
        title="拖动调整高度 · 上下方向键微调 · 双击恢复紧凑自动高度"
        onDoubleClick={resetHeight}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { y: event.clientY, height }; setDragging(true);
        }}
        onPointerMove={event => { if (drag.current) resize(drag.current.height + event.clientY - drag.current.y); }}
        onPointerUp={event => {
          if (drag.current) resize(drag.current.height + event.clientY - drag.current.y);
          endDrag();
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onKeyDown={event => {
          if (["ArrowUp", "ArrowDown", "Home", "End", "Enter"].includes(event.key)) {
            event.preventDefault();
            if (event.key === "Enter") { resetHeight(); return; }
            resize(event.key === "Home" ? minimumHeight : event.key === "End" ? maximumHeight
              : height + (event.key === "ArrowUp" ? -1 : 1) * (event.shiftKey ? 40 : 10));
          }
        }} />
    </>}
  </section>;
}
