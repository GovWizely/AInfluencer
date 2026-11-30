"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { LOGIN_PATH } from "@/lib/auth/routes";
import { getCurrentUser } from "@/lib/auth/session";
import { facebookConfig } from "@/lib/facebook/config";
import { storeFacebookComments } from "@/lib/facebook/inbox";
import { facebook } from "@/lib/facebook/meta";
import { categorySchema } from "@/lib/inbox/categories.mjs";
import { replySchema } from "@/lib/inbox/schemas";
import { instagramConfig } from "@/lib/instagram/config";
import { storeMessages } from "@/lib/instagram/inbox";
import { instagram } from "@/lib/instagram/meta";
import {
  closedWindowMessage,
  instagramCommentId,
  isDemoAccount,
  replyWindowOpen,
} from "@/lib/instagram/replies";
import { readAccountCredentials } from "@/lib/social/credentials";
import { createClient } from "@/lib/supabase/server";
import { youtubeConfig } from "@/lib/youtube/config";
import { YouTubeReconnectError } from "@/lib/youtube/google";
import { storeYouTubeComments, youtubeForAccount } from "@/lib/youtube/inbox";
import { tiktokConfig } from "@/lib/tiktok/config";
import { tiktokSession } from "@/lib/tiktok/inbox";

export type ReplyFormState = {
  error: string | null;
  body?: string;
  sentAt?: number;
};

export async function sendReply(
  conversationId: string,
  _prev: ReplyFormState,
  formData: FormData,
): Promise<ReplyFormState> {
  const body = String(formData.get("body") ?? "");
  const parsed = replySchema.safeParse({ conversationId, body });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid reply.", body };
  }

  if (!(await getCurrentUser())) redirect(LOGIN_PATH);

  const supabase = await createClient();
  const { data: conversation } = await supabase
    .from("conversations")
    .select(
      "id, kind, external_id, participant_external_id, last_inbound_at, post:posts(external_id), account:social_accounts!inner(id, external_id, platform)",
    )
    .eq("id", parsed.data.conversationId)
    .maybeSingle();
  if (!conversation)
    return { error: "We couldn't find this conversation.", body };

  if (
    !isDemoAccount(conversation.account.external_id) &&
    conversation.account.platform === "tiktok"
  ) {
    const config = tiktokConfig();
    if (!config || conversation.kind !== "comment" || !conversation.post) {
      return {
        error:
          "Replies aren't available here right now. Try replying on TikTok.",
        body,
      };
    }
    let sent;
    try {
      const api = await tiktokSession(config, conversation.account);
      sent = await api.reply(
        conversation.post.external_id,
        conversation.external_id,
        parsed.data.body,
      );
    } catch {
      return {
        error:
          "We couldn't post your reply. Check the comment on TikTok, or connect TikTok again from the inbox.",
        body,
      };
    }
    try {
      await storeMessages(conversation.id, [
        {
          external_id: sent,
          direction: "outbound",
          sent_by: "creator",
          body: parsed.data.body,
          sent_at: new Date().toISOString(),
        },
      ]);
    } catch {
      return {
        error: "Your reply was posted on TikTok but isn't visible here yet.",
      };
    }
    refresh();
    return { error: null, sentAt: Date.now() };
  }

  if (
    conversation.account.platform !== "instagram" &&
    conversation.account.platform !== "youtube" &&
    conversation.account.platform !== "facebook" &&
    !isDemoAccount(conversation.account.external_id)
  ) {
    return {
      error: "Replies aren't available here for this account yet.",
      body,
    };
  }

  if (!isDemoAccount(conversation.account.external_id)) {
    if (conversation.account.platform === "facebook") {
      const config = facebookConfig();
      if (!config) {
        return {
          error:
            "Replies aren't available here right now. Try replying on Facebook.",
          body,
        };
      }
      let sent;
      try {
        const credential = await readAccountCredentials(
          conversation.account.id,
        );
        if (!credential) {
          return {
            error:
              "Connect your Facebook Page again from the inbox to send a reply.",
            body,
          };
        }
        sent = await facebook(config, credential.accessToken).replyToComment(
          conversation.external_id,
          parsed.data.body,
        );
      } catch {
        return {
          error:
            "We couldn't send your reply. Check the comment on Facebook before trying again.",
          body,
        };
      }
      try {
        await storeFacebookComments(conversation.id, [
          {
            external_id: sent.id,
            direction: "outbound",
            sent_by: "creator",
            body: parsed.data.body,
            sent_at: new Date().toISOString(),
          },
        ]);
      } catch {
        return {
          error:
            "Your reply was posted on Facebook but isn't visible here yet.",
        };
      }
      refresh();
      return { error: null, sentAt: Date.now() };
    }

    const commentId = instagramCommentId(conversation.external_id);
    if (commentId) {
      const config = instagramConfig();
      if (!config) {
        return {
          error:
            "Replies aren't available here right now. Try replying on Instagram.",
          body,
        };
      }
      let sent;
      try {
        const credential = await readAccountCredentials(
          conversation.account.id,
        );
        if (
          !credential?.expiresAt ||
          Date.parse(credential.expiresAt) <= Date.now()
        ) {
          return {
            error:
              "Connect your Instagram again from the inbox to send a reply.",
            body,
          };
        }
        sent = await instagram(config, credential.accessToken).replyToComment(
          commentId,
          parsed.data.body,
        );
      } catch {
        return {
          error:
            "We couldn't send your reply. Check the comment on Instagram before trying again.",
          body,
        };
      }
      try {
        await storeMessages(conversation.id, [
          {
            external_id: sent.id,
            direction: "outbound",
            sent_by: "creator",
            body: parsed.data.body,
            sent_at: new Date().toISOString(),
          },
        ]);
      } catch {
        return {
          error:
            "Your reply was posted on Instagram but isn't visible here yet.",
        };
      }
      refresh();
      return { error: null, sentAt: Date.now() };
    }

    if (conversation.account.platform === "youtube") {
      const config = youtubeConfig();
      if (!config)
        return {
          error:
            "Replies aren't available here right now. Try replying on YouTube.",
          body,
        };
      let sent;
      try {
        const api = await youtubeForAccount(conversation.account.id, config);
        sent = await api.reply(conversation.external_id, parsed.data.body);
      } catch (error) {
        return {
          error:
            error instanceof YouTubeReconnectError
              ? "Connect your YouTube channel again from the inbox to send a reply."
              : "We couldn't send your reply. Check the comment on YouTube before trying again.",
          body,
        };
      }
      try {
        await storeYouTubeComments(conversation.id, [
          {
            external_id: sent.id,
            direction: "outbound",
            sent_by: "creator",
            body: parsed.data.body,
            sent_at: sent.snippet.publishedAt,
          },
        ]);
      } catch {
        return {
          error: "Your reply was posted on YouTube but isn't visible here yet.",
        };
      }
      refresh();
      return { error: null, sentAt: Date.now() };
    }
    if (!replyWindowOpen(conversation.last_inbound_at))
      return { error: closedWindowMessage, body };
    const config = instagramConfig();
    if (!config || !conversation.participant_external_id) {
      return {
        error:
          "Replies aren't available here right now. Try replying on Instagram.",
        body,
      };
    }
    let sent;
    try {
      const credential = await readAccountCredentials(conversation.account.id);
      if (
        !credential?.expiresAt ||
        Date.parse(credential.expiresAt) <= Date.now()
      ) {
        return {
          error: "Connect your Instagram again from the inbox to send a reply.",
          body,
        };
      }
      sent = await instagram(config, credential.accessToken).send(
        conversation.account.external_id,
        conversation.participant_external_id,
        parsed.data.body,
      );
    } catch {
      return {
        error:
          "We couldn't send your reply. Check the conversation on Instagram before trying again.",
        body,
      };
    }
    try {
      await storeMessages(conversation.id, [
        {
          external_id: sent.message_id,
          direction: "outbound",
          sent_by: "creator",
          body: parsed.data.body,
          sent_at: new Date().toISOString(),
        },
      ]);
    } catch {
      return {
        error: "Your reply was sent to Instagram but isn't visible here yet.",
      };
    }
    refresh();
    return { error: null, sentAt: Date.now() };
  }

  const { error } = await supabase.from("messages").insert({
    conversation_id: parsed.data.conversationId,
    direction: "outbound",
    sent_by: "creator",
    body: parsed.data.body,
  });
  if (error) {
    console.error("sendReply failed", { code: error.code });
    return { error: "We couldn't save your reply. Please try again.", body };
  }

  refresh();
  return { error: null, sentAt: Date.now() };
}

export async function markConversationRead(conversationId: string) {
  if (!z.uuid().safeParse(conversationId).success) return;
  if (!(await getCurrentUser())) return;

  const supabase = await createClient();
  const { error } = await supabase
    .from("conversations")
    .update({ read_at: new Date().toISOString() })
    .eq("id", conversationId);
  if (error) console.error("markConversationRead failed", { code: error.code });
}

export async function moveConversation(
  conversationId: string,
  _error: string | null,
  formData: FormData,
): Promise<string | null> {
  const category = categorySchema.safeParse(formData.get("category"));
  if (!category.success || !z.uuid().safeParse(conversationId).success)
    return "Choose a category to move this conversation.";
  if (!(await getCurrentUser())) redirect(LOGIN_PATH);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("move_inbox_conversation", {
    target_conversation_id: conversationId,
    target_category: category.data,
  });
  if (error || !data) return "We couldn't move this conversation. Try again.";

  refresh();
  return null;
}
