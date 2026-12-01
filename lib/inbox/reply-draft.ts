import type { InboxCategory } from "./categories.mjs";
import type { Tables } from "../supabase/database.types";

type Message = Pick<
  Tables<"messages">,
  "direction" | "body" | "is_unsent" | "external_id"
>;
type DraftContext = "lead" | "question" | "appreciation" | "general";

const unavailable =
  /^View this (?:message|comment) on (?:Instagram|Facebook|YouTube|TikTok)\.$/;

export function replyDraftContext(
  messages: readonly Message[],
  {
    category,
    comment,
    originalCommentId,
  }: {
    category: InboxCategory | null;
    comment: boolean;
    originalCommentId?: string;
  },
): DraftContext | null {
  if (category === "spam") return null;

  // Public replies go to the original comment, not to a nested reply.
  if (
    comment &&
    messages.some((m) => m.direction === "outbound" && !m.is_unsent)
  )
    return null;
  const target = comment
    ? originalCommentId
      ? messages.find((m) => m.external_id === originalCommentId)
      : messages[0]
    : messages.findLast((m) => !m.is_unsent);
  if (target?.direction !== "inbound" || target.is_unsent) return null;
  const body = target.body.trim();
  if (!body || unavailable.test(body)) return null;

  if (category === "sales_lead") return "lead";
  if (/[?？](?:\s|$)/u.test(body)) return "question";
  if (
    /^(?:thank(?:s| you)(?:[!.]*$| for (?:sharing|posting|explaining)\b)|(?:i )?love (?:it|this)\b|(?:great|nice) (?:post|video|work)\b)/i.test(
      body,
    )
  )
    return "appreciation";
  return "general";
}

const greetings = {
  lead: [
    "Thanks for reaching out",
    "Hey, thanks for reaching out",
    "Thank you for getting in touch",
  ],
  question: [
    "Thanks for the question",
    "Hey, thanks for asking",
    "Thank you for your question",
  ],
  appreciation: [
    "Thanks for the kind words",
    "Aw, thanks so much",
    "Thank you for the kind words",
  ],
  general: [
    "Thanks for reaching out",
    "Hey, thanks for the note",
    "Thank you for your message",
  ],
} as const satisfies Record<DraftContext, readonly [string, string, string]>;

const friendlyEmoji = ["😊", "🙌", "❤️", "✨", "🙂", "🙏"];
const tones = [0, 1, 2] as const;
const punctuationMarks = [".", "!"] as const;

function formatDraft(
  context: DraftContext,
  tone: (typeof tones)[number],
  punctuation: (typeof punctuationMarks)[number],
  emoji?: string,
) {
  const opening = `${greetings[context][tone]}${punctuation}`;
  if (context === "lead")
    return `${opening} Could you share a few more details?`;
  return emoji ? `${opening} ${emoji}` : opening;
}

// Do not train the style heuristic on drafts the creator accepted as-is.
const generatedDrafts = new Set(
  (Object.keys(greetings) as DraftContext[]).flatMap((context) =>
    tones.flatMap((tone) =>
      punctuationMarks.flatMap((mark) =>
        (context === "appreciation"
          ? [undefined, ...friendlyEmoji]
          : [undefined]
        ).map((emoji) => formatDraft(context, tone, mark, emoji)),
      ),
    ),
  ),
);

export function makeReplyDraft(
  context: DraftContext,
  recentReplies: readonly string[],
) {
  const examples = recentReplies
    .map((body) => body.trim())
    .filter(
      (body) => body && !unavailable.test(body) && !generatedDrafts.has(body),
    );
  const casual = examples.filter((body) =>
    /^(?:hey|hi|thanks|aw+|awesome|yep)\b/i.test(body),
  ).length;
  const formal = examples.filter((body) =>
    /^(?:hello|thank you|i appreciate|dear)\b/i.test(body),
  ).length;
  const repeated = (count: number) => count >= 2 && count > examples.length / 2;
  const tone = repeated(casual) ? 1 : repeated(formal) ? 2 : 0;
  const punctuation = repeated(
    examples.filter((body) => body.includes("!")).length,
  )
    ? "!"
    : ".";
  const emoji =
    context === "appreciation"
      ? friendlyEmoji.find((symbol) =>
          repeated(examples.filter((body) => body.includes(symbol)).length),
        )
      : undefined;
  return formatDraft(context, tone, punctuation, emoji);
}
