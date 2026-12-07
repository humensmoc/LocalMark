export type EditableMarkTarget = {
  threadId: string | null;
  annotationId: string;
  quoteText: string;
  headingContext: string;
  color: string;
  question: string;
};

type ThreadLike = {
  id: string;
  annotationId: string;
  quoteText: string;
  headingContext: string;
  color: string;
  question: string;
};

type LocalMarkLike = {
  id: string;
  text: string;
  note: string;
  color: string;
  headingContext: string;
};

/**
 * Map a clicked highlight target to the editable annotation it represents.
 *
 * `targetId` is either a thread id (highlight backed by an annotation thread)
 * or `local:<markId>` (a highlight that only exists in the page payload).
 */
export function resolveAnnotationEditTarget(
  targetId: string,
  threads: ThreadLike[],
  localMarks: LocalMarkLike[],
): EditableMarkTarget | null {
  if (!targetId) return null;
  const thread = threads.find((t) => t.id === targetId);
  if (thread) {
    return {
      threadId: thread.id,
      annotationId: thread.annotationId,
      quoteText: thread.quoteText,
      headingContext: thread.headingContext,
      color: thread.color || "yellow",
      question: thread.question || "",
    };
  }
  if (!targetId.startsWith("local:")) return null;
  const local = localMarks.find((m) => `local:${m.id}` === targetId);
  if (!local) return null;
  return {
    threadId: null,
    annotationId: local.id,
    quoteText: local.text,
    headingContext: local.headingContext,
    color: local.color || "yellow",
    question: local.note || "",
  };
}
