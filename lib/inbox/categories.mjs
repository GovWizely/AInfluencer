// @ts-check

import { z } from "zod";

/** @typedef {import("@/lib/supabase/database.types").Enums<"inbox_category">} InboxCategory */

export const categories = /** @type {const} */ ([
  "sales_lead",
  "follow_up",
  "low_priority",
  "spam",
]);
export const categorySchema = z.enum(categories);

/** @type {Record<InboxCategory, string>} */
export const categoryLabels = {
  sales_lead: "Sales leads",
  follow_up: "Follow up",
  low_priority: "Low priority",
  spam: "Spam",
};
