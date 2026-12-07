import { CONTENT_STAGES, contentStageMeta, type ContentStage } from "./model";

export function StageChevron({
  stage,
  variant = "compact",
  className = "",
}: {
  stage: ContentStage;
  variant?: "compact" | "expanded";
  className?: string;
}) {
  const current = contentStageMeta(stage);
  const fullTitle = `内容阶段 ${stage}/4：${current.name}（${current.description}）`;

  if (variant === "expanded") {
    return (
      <div
        className={`lm-stage-chevron lm-stage-expanded stage-${stage}${className ? ` ${className}` : ""}`}
        data-stage={stage}
        title={fullTitle}
        aria-label={fullTitle}
      >
        {CONTENT_STAGES.map((item) => {
          const state =
            item.stage === stage ? "current" : item.stage < stage ? "done" : "todo";
          return (
            <span
              key={item.stage}
              className={`lm-stage-seg ${state}`}
              title={`${item.stage}/4 ${item.name}：${item.description}`}
            >
              {item.short}
            </span>
          );
        })}
      </div>
    );
  }

  return (
    <span
      className={`lm-stage-chevron lm-stage-compact stage-${stage}${className ? ` ${className}` : ""}`}
      data-stage={stage}
      title={fullTitle}
      aria-label={fullTitle}
    >
      <span className="lm-stage-micro-track" aria-hidden="true">
        {CONTENT_STAGES.map((item) => {
          const state =
            item.stage === stage ? "current" : item.stage < stage ? "done" : "todo";
          return <span key={item.stage} className={`lm-stage-micro-seg ${state}`} />;
        })}
      </span>
      <span className="lm-stage-label">{current.short}</span>
    </span>
  );
}
