import "server-only";

import { createHash } from "node:crypto";

import type { createAdminClient } from "@/lib/supabase/admin";
import { FAN_NAMES } from "@/scripts/demo/dm-templates.mjs";
import { seedDemo } from "@/scripts/demo/seed.mjs";

const pendingPreviews = new Map<string, Promise<void>>();

const videos = [
  { key: "tiktok-video-1", topic: "my phone editing setup", days_ago: 1 },
  { key: "tiktok-video-2", topic: "a 30-second lighting fix", days_ago: 4 },
  { key: "tiktok-video-3", topic: "how I plan a week of posts", days_ago: 9 },
];
const comments = [
  { video: 0, ask: "Which app do you edit in?", minutes_ago: 18, read: false },
  {
    video: 0,
    ask: "Can you do a part 2 on transitions?",
    minutes_ago: 95,
    read: false,
  },
  {
    video: 1,
    ask: "What light is that? It looks so soft!",
    minutes_ago: 240,
    read: false,
    answered: true,
  },
  {
    video: 1,
    ask: "Love this! Could you share your rates for a sponsored post?",
    minutes_ago: 610,
    read: true,
  },
  {
    video: 2,
    ask: "Do you batch film on one day?",
    minutes_ago: 1500,
    read: true,
    answered: true,
  },
  {
    video: 2,
    ask: "Want 10K real followers in 7 days? DM us now!",
    minutes_ago: 2900,
    read: true,
  },
];

function rank(seed: string) {
  return createHash("sha256").update(seed).digest("hex");
}

export function sampleTikTokInbox(
  handle: string,
  occupiedHandles: Iterable<string>,
  existingThreadKeys: ReadonlySet<string> = new Set(),
) {
  const fans = FAN_NAMES.map((fan, index) => ({
    fan,
    order: rank(`${handle}:${index}`),
  }))
    .sort((a, b) => a.order.localeCompare(b.order))
    .map(({ fan }) => fan);
  const usedHandles = new Set(occupiedHandles);
  usedHandles.add(handle);

  return {
    accounts: [
      {
        key: `preview:tiktok:${handle}`,
        platform: "tiktok",
        handle,
        display_name: null,
        bio: null,
        followers: 12400,
        posts: videos.map((video, index) => ({
          key: video.key,
          caption: `Here's ${video.topic} #creatortips`,
          days_ago: video.days_ago,
          like_count: 2100 - index * 450,
          comment_count: 140 - index * 30,
        })),
        conversations: comments
          .map((comment, index) => {
            const key = `tiktok-comment-${index + 1}`;
            if (existingThreadKeys.has(key)) return null;
            const [username, displayName] = fans[index % fans.length];
            let participantHandle = username
              .replace(/[^a-z0-9_.]/gi, "_")
              .toLowerCase();
            for (let variant = 2; usedHandles.has(participantHandle); variant++)
              participantHandle = `${username}_${variant}`.toLowerCase();
            usedHandles.add(participantHandle);
            const messages = [
              {
                key: `${key}:1`,
                direction: "inbound",
                body: comment.ask,
                minutes_ago: comment.minutes_ago,
              },
            ];
            if (comment.answered)
              messages.push({
                key: `${key}:2`,
                direction: "outbound",
                body: `Great question, @${participantHandle}! I'll cover it in my next video.`,
                minutes_ago: comment.minutes_ago - 10,
              });
            return {
              key,
              kind: "comment",
              post_key: videos[comment.video].key,
              participant_handle: participantHandle,
              participant_name: displayName,
              read: comment.read,
              messages,
            };
          })
          .filter((thread) => thread !== null),
      },
    ],
  };
}

export async function seedSampleTikTokInbox(
  admin: ReturnType<typeof createAdminClient>,
  ownerId: string,
  handle: string,
) {
  const previous = pendingPreviews.get(ownerId) ?? Promise.resolve();
  const seed = previous.then(async () => {
    const previewId = `demo:${ownerId}:preview:tiktok:${handle}`;
    const occupiedHandles = new Set<string>();
    const existingThreadKeys = new Set<string>();
    const { data, error } = await admin
      .from("conversations")
      .select(
        "external_id, participant_handle, account:social_accounts!inner(external_id)",
      )
      .eq("account.owner_id", ownerId)
      .eq("account.platform", "tiktok")
      .like("account.external_id", `demo:${ownerId}:preview:tiktok:%`);
    if (error) throw error;
    for (const row of data) {
      occupiedHandles.add(row.participant_handle);
      if (row.account.external_id === previewId)
        existingThreadKeys.add(row.external_id);
    }
    const fixture = sampleTikTokInbox(
      handle,
      occupiedHandles,
      existingThreadKeys,
    );
    if (fixture.accounts[0].conversations.length > 0)
      await seedDemo(admin, ownerId, fixture);
  });
  const settled = seed.catch(() => {});
  pendingPreviews.set(ownerId, settled);
  try {
    await seed;
  } finally {
    if (pendingPreviews.get(ownerId) === settled)
      pendingPreviews.delete(ownerId);
  }
}
