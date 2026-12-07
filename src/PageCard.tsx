import { formatThreadStatsBadge, inferPageContentStage, type Page, type PageThreadStats } from "./model";
import { SiteIcon } from "./SiteIcon";
import { RatingDots } from "./PageRating";
import { StageChevron } from "./StageChevron";
import { MediaBadge } from "./MediaBadge";

export function formatCardDate(date: Date, now: Date = new Date()): string {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return date.getFullYear() === now.getFullYear()
    ? `${mm}-${dd}`
    : `${date.getFullYear()}-${mm}-${dd}`;
}

/** The same webpage summary in the library, sidebar and grouped highlights. */
export function PageCard({ page, open, selected, selectedTags = [], selection, threadStats, className = "" }: {
  page: Page; open: (page: Page) => void; selected?: boolean; selectedTags?: string[];
  selection?: { checked: boolean; toggle: () => void }; threadStats?: PageThreadStats | null; className?: string;
}) {
  const videoCount = page.videoMarks?.length ?? 0;
  const webNotes = Math.max(0, threadStats?.webNotes ?? 0);
  const notes = [...page.annotations, ...(page.videoMarks ?? [])].filter(mark => mark.note.trim()).length + webNotes;
  const qaBadge = formatThreadStatsBadge(threadStats);
  const webHighlights = Math.max(0, threadStats?.webHighlights ?? 0);
  const highlightCount = page.annotations.length + webHighlights;
  const contentStage = inferPageContentStage(page);
  const createdAt = new Date(page.createdAt);
  const createdDate = formatCardDate(createdAt);
  const hasStats = highlightCount > 0 || videoCount > 0 || Boolean(qaBadge);
  return <article className={`result-card webpage-card page-surface${(selection ? selection.checked : selected) ? " selected-article" : ""}${selection ? " multi-select-card" : ""} ${className}`}
    onClickCapture={selection ? event => {
      // Native checkbox/label clicks toggle via onChange; other card surfaces
      // (including the title button) select instead of opening the detail.
      if ((event.target as Element).closest(".article-checkbox")) return;
      event.preventDefault(); event.stopPropagation(); selection.toggle();
    } : undefined}
    data-page-id={page.id} onClick={event => {
      if (event.defaultPrevented || (event.target as Element).closest("button,a,input,textarea,select,[role='button']") || window.getSelection()?.toString()) return;
      open(page);
    }}>
    {selection && <label className="article-checkbox" onClick={e => e.stopPropagation()}>
      <input type="checkbox" aria-label={`选择文章：${page.title}`} checked={selection.checked} onChange={selection.toggle} />选择
    </label>}
    <SiteIcon site={page} backdrop />
    <div className="site-heading"><SiteIcon site={page} />
      <button className="title tag-page-title" title={page.title} aria-pressed={selection ? selection.checked : selected} onClick={() => open(page)}>{page.title}</button>
      <MediaBadge page={page} />
    </div>
    <div className="page-card-meta">
      <div className="result-taxonomy">
        <span className="result-category">{page.category}</span>
        {page.tags.map(tag => <span className={`result-tag${selectedTags.includes(tag) ? " selected" : ""}`} key={tag}>{tag}</span>)}
      </div>
      <RatingDots rating={page.rating} />
    </div>
    {page.comment?.trim() && <div className="result-comment"><p title={page.comment}>{page.comment.replace(/\s+/g, " ").trim()}</p></div>}
    <div className={`page-card-footer${hasStats ? " has-stats" : ""}`}>
      {hasStats && <div className="result-stats" aria-label={`${highlightCount} 条高亮${videoCount ? `，${videoCount} 条视频标注` : ""}${notes ? `，${notes} 条批注` : ""}${qaBadge ? `，${qaBadge.text} ${qaBadge.label}` : ""}`}>
        {highlightCount > 0 && <span><strong>{highlightCount}</strong><span>高亮</span></span>}
        {videoCount > 0 && <span><strong>{videoCount}</strong><span>视频</span></span>}
        {notes > 0 && <span><strong>{notes}</strong><span>批注</span></span>}
        {qaBadge && (
          <span
            className={`result-stat-qa${qaBadge.hasReview ? " has-review" : qaBadge.hasPending ? " has-pending" : " all-done"}`}
            title={qaBadge.title}
          >
            <strong>{qaBadge.text}</strong>
            <span>{qaBadge.label}</span>
          </span>
        )}
      </div>}
      <div className="page-card-footer-right">
        <StageChevron stage={contentStage} variant="compact" />
        <time className="page-card-date" dateTime={page.createdAt} title={`创建时间：${createdAt.toLocaleString("zh-CN")}`}>
          {createdDate}
        </time>
      </div>
    </div>
  </article>;
}
