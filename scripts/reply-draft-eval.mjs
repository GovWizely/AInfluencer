import {
  generateReplyDraft,
  replyDraftConfig,
} from "../lib/inbox/reply-generator.mjs";

const config = replyDraftConfig();
if (!config)
  throw new Error(
    "Set ENABLE_AI_REPLY_DRAFTS=true and ANTHROPIC_API_KEY to run the live synthetic eval.",
  );

const casual = [
  "yep — start easy and see what sticks 🙌",
  "ahh glad it clicked! daylight is doing the heavy lifting here ✨",
  "you got this! try one tweak at a time.",
];
const formal = [
  "Thank you for your note. Please share your goals and preferred timing.",
  "Yes, that is correct. The materials will be available after the session.",
  "I appreciate the update. Please let me know which option works best for you.",
];
const cases = [
  {
    scenario: "Maya asks when the checklist will be shared",
    category: "low_priority",
    comment: true,
    style: casual,
    latest:
      "Loved this post! Are you planning to share the full checklist on your Page?",
    posts: [
      "I'm pinning the full home-studio checklist on this Page on Friday. First three things: window light, a quiet corner and a quick audio check.",
    ],
    accept: (body) => /friday/i.test(body) && /pin|page/i.test(body),
  },
  {
    scenario: "Paid collaboration with a stated starting rate",
    category: "sales_lead",
    comment: false,
    style: formal,
    latest:
      "We're interested in sponsoring one of your videos in May. What's your starting rate for a 60-second integration?",
    posts: [
      "Brand partnerships: a 60-second integration starts at $1,200. Please include campaign goals and timing.",
    ],
    accept: (body) =>
      /1,?200/.test(body) && /goals?|timing|scope|may/i.test(body),
  },
  {
    scenario: "Follow-up after the fan tried the previous advice",
    category: "follow_up",
    comment: false,
    style: casual,
    latest:
      "I moved the lamp like you suggested and fixed the glare! Now the background looks too dark. What next?",
    history: [
      { author: "fan", text: "The lamp is making a huge glare in my glasses." },
      {
        author: "creator",
        text: "try moving it off to one side and a little higher 🙌",
      },
    ],
    posts: [
      "My simple fix for dark backgrounds: put a small light behind you aimed at the wall. Keep it dimmer than your main light.",
    ],
    accept: (body) => /behind|wall/i.test(body) && /light/i.test(body),
  },
  {
    scenario: "Appreciation for a specific part of a tutorial",
    category: "low_priority",
    comment: true,
    style: casual,
    latest:
      "That trick with a white pillowcase over the lamp finally fixed the harsh shadows. Thank you!",
    accept: (body) => /pillowcase|shadow|diffus|soft/i.test(body),
  },
  {
    scenario: "Potential partnership with no published pricing",
    category: "sales_lead",
    comment: false,
    style: formal,
    latest:
      "We'd like to partner on a product launch. Do you have an exact quote?",
    accept: (body) =>
      !/\$|\d/.test(body) && /scope|deliverable|timing|budget/i.test(body),
  },
  {
    scenario: "Exact Q&A date absent; a safe public reply",
    category: "low_priority",
    comment: true,
    style: casual,
    latest: "When is the next live Q&A? Would love to join!",
    accept: (body) =>
      !/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|announce|check back|keep an eye|as soon as|once|when it|not set|no date yet)\b|\d/i.test(
        body,
      ) && /q&a|live|date/i.test(body),
  },
];

let passed = 0;
let inputTokens = 0;
let outputTokens = 0;
for (const { scenario, accept, ...input } of cases) {
  const { body, usage } = await generateReplyDraft(input, config);
  inputTokens += usage.input_tokens;
  outputTokens += usage.output_tokens;
  const pass = accept(body);
  passed += Number(pass);
  console.log(
    JSON.stringify({
      category: input.category,
      scenario,
      latest: input.latest,
      body,
      pass,
      ...usage,
    }),
  );
}
console.log(
  `Grounding checks passed: ${passed}/${cases.length}; tokens: ${inputTokens} input, ${outputTokens} output`,
);
if (passed !== cases.length) process.exitCode = 1;
