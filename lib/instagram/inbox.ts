import "server-only";

import { triageConfig } from "@/lib/inbox/triage-config.mjs";
import { triageConversation } from "@/lib/inbox/triage.mjs";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TablesInsert } from "@/lib/supabase/database.types";

import type { Instagram } from "./meta";

type Account = { id: string; external_id: string };
type Participant = { id: string; username?: string };
type Message = Omit<TablesInsert<"messages">, "conversation_id">;

const triageConcurrency = 5;

export function messageBody(text: string | null | undefined) {
  return Array.from(text?.trim() || "View this message on Instagram.")
    .slice(0, 2000)
    .join("");
}

async function threadId(
  accountId: string,
  externalId: string,
  participant: Participant,
) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("conversations")
    .upsert(
      {
        account_id: accountId,
        external_id: externalId,
        participant_external_id: participant.id,
        participant_handle: participant.username || "Instagram user",
      },
      { onConflict: "account_id,external_id", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (data) return data.id;
  const existing = admin
    .from("conversations")
    .select("id")
    .eq("account_id", accountId)
    .eq("external_id", externalId);
  const result = await existing.single();
  if (result.error) throw result.error;
  if (participant.username) {
    const { error } = await admin
      .from("conversations")
      .update({ participant_handle: participant.username })
      .eq("id", result.data.id);
    if (error) throw error;
  }
  return result.data.id;
}

export async function storeMessages(
  conversationId: string,
  messages: Message[],
) {
  if (!messages.length) return;
  const { error } = await createAdminClient()
    .from("messages")
    .upsert(
      messages.map((message) => ({
        ...message,
        conversation_id: conversationId,
      })),
      { onConflict: "conversation_id,external_id", ignoreDuplicates: true },
    );
  if (error) throw error;
}

function createInstagramTriage() {
  const admin = createAdminClient();
  const config = triageConfig();
  return async (id: string) => {
    try {
      await triageConversation(admin, id, config);
    } catch {
      console.error("Instagram conversation could not be sorted");
    }
  };
}

export async function triageInstagramThreads(ids: Iterable<string>) {
  const triage = createInstagramTriage();
  const threads = Array.from(ids);
  for (let i = 0; i < threads.length; i += triageConcurrency) {
    await Promise.all(threads.slice(i, i + triageConcurrency).map(triage));
  }
}

async function storeThread(
  account: Account,
  thread: string,
  messages: Awaited<ReturnType<Instagram["messages"]>>,
) {
  const participant = messages
    .flatMap((message) => [message.from, ...message.to.data])
    .find((person) => person.id !== account.external_id);
  if (!participant) return;
  const id = await threadId(account.id, thread, participant);
  await storeMessages(
    id,
    messages.map((message) => {
      const inbound = message.from.id === participant.id;
      return {
        external_id: message.id,
        direction: inbound ? "inbound" : "outbound",
        sent_by: inbound ? "fan" : "creator",
        body: messageBody(message.message),
        sent_at: new Date(message.created_time).toISOString(),
      };
    }),
  );
  return id;
}

export async function importFirstMessages(
  account: Account,
  api: Instagram,
  signal: AbortSignal,
) {
  for await (const thread of api.conversations(undefined, signal)) {
    const messages = await api.messages(thread.id, 2, signal);
    signal.throwIfAborted();
    await storeThread(account, thread.id, messages);
    return;
  }
}

export async function importMessages(account: Account, api: Instagram) {
  let partial = false;
  const triage = createInstagramTriage();
  const waiting: string[] = [];
  const active = new Set<Promise<void>>();

  function startNext() {
    const id = waiting.shift();
    if (!id) return;
    const task = triage(id).finally(() => {
      active.delete(task);
      startNext();
    });
    active.add(task);
  }

  try {
    for await (const thread of api.conversations()) {
      const messages = await api.messages(thread.id).catch(() => {
        partial = true;
        return [];
      });
      const id = await storeThread(account, thread.id, messages);
      if (id) {
        waiting.push(id);
        if (active.size < triageConcurrency) startNext();
      }
    }
  } finally {
    while (active.size) await Promise.all(active);
  }
  if (partial)
    throw new Error("Some Instagram conversations could not be loaded");
}

export async function storeIncomingMessage(
  account: Account,
  api: Instagram,
  sender: string,
  message: Message,
) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("conversations")
    .select("id")
    .eq("account_id", account.id)
    .eq("participant_external_id", sender)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data) {
    await storeMessages(data.id, [message]);
    return data.id;
  }
  for await (const thread of api.conversations(sender)) {
    const participant = await api
      .participant(sender)
      .catch(() => ({ id: sender }));
    const id = await threadId(account.id, thread.id, participant);
    await storeMessages(id, [message]);
    return id;
  }
  throw new Error("Instagram conversation is not available yet");
}

export async function redactUnsentMessage(
  accountId: string,
  participantId: string,
  messageId: string,
) {
  const admin = createAdminClient();
  const threads = await admin
    .from("conversations")
    .select("id")
    .eq("account_id", accountId)
    .eq("participant_external_id", participantId);
  if (threads.error) throw threads.error;
  if (!threads.data.length) return [];
  const { data, error } = await admin
    .from("messages")
    .update({ body: "This message was unsent on Instagram.", is_unsent: true })
    .in(
      "conversation_id",
      threads.data.map(({ id }) => id),
    )
    .eq("external_id", messageId)
    .select("conversation_id, direction");
  if (error) throw error;
  return data
    .filter((row) => row.direction === "inbound")
    .map((row) => row.conversation_id);
}
