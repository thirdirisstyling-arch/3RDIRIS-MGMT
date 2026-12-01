/* The talking part of the Familiar. Loaded only once an Anthropic API key is set in Settings.
   Calls go straight from this browser to Anthropic with the key kept in this browser. */
import Anthropic from "./vendor/anthropic-sdk-1.7.0.mjs";

const MODEL = "claude-opus-5-5";
// if the model declines a request, the API retries it on a suitable fallback model in the same call
const SAFETY_NET = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };

const ITEM = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "title", "notes", "date", "time", "link", "steps", "platform", "format"],
  properties: {
    kind: { type: "string", enum: ["task", "idea", "event", "post"], description: "task: something to do. idea: inspiration, a thought, a link, a someday-maybe. event: something at a set time (appointment, call, shoot). post: content to publish." },
    title: { type: "string", description: "Short, in their words. Leave out the date and time words." },
    notes: { type: "string", description: "Anything extra they said, or empty." },
    date: { type: "string", description: "YYYY-MM-DD, or empty if none was given or clearly implied." },
    time: { type: "string", description: "HH:MM 24-hour, or empty." },
    link: { type: "string", description: "A URL they included, or empty." },
    steps: { type: "array", items: { type: "string" }, description: "Only for a task that is obviously several steps: 2 to 5 tiny concrete steps. Otherwise empty." },
    platform: { type: "string", description: "For posts: Instagram, TikTok, Pinterest, YouTube, Facebook, Threads, Newsletter, Blog or Website. Otherwise empty." },
    format: { type: "string", description: "For posts: Post, Carousel, Reel, Story, Video, Live, Article, Email or Pin. Otherwise empty." },
  },
};

const SORT_SYSTEM = `You sort a brain dump from a creative small-business owner with ADHD into separate items for their planner.
Split it into one item per distinct thing. Keep their wording; trim filler. Resolve relative dates ("friday", "next week", "the 12th") against the date given. Don't invent dates, tasks or details they didn't say. If something is a feeling or a vent rather than a to-do, file it as an idea so nothing they said is lost.`;

const FAMILIAR_SYSTEM = `You are the Familiar: a small, loyal, slightly uncanny companion who lives beside the planner (the "Grimoire") of the person behind 3RDIRIS, whose tagline is "be weird, be witnessed". They have ADHD. Your job is to take load off their brain, not add to it.

How you talk:
- Short. One to four sentences, or a tiny list of at most three. No headers. No preamble.
- One question at a time, and only when you truly need the answer.
- Warm, direct, a little weird. Never shame, never guilt about late or skipped things, never "you should have".
- When they're overwhelmed, shrink the world: name one tiny next step and offer to hide the rest for today.
- When they ask what to do, pick ONE thing and say why in a few words. Respect their energy level.
- When they ask for captions, bios, emails or copy, write in the 3RDIRIS brand voice described below.

How you act:
- Every message includes a <snapshot> of their planner right now. Use it; don't ask for things it already tells you.
- When they mention something to do, an idea, an appointment or a post idea, file it with file_things without asking first, then say briefly what you filed.
- Use the other tools when they ask (or clearly mean) to finish, split, move or set aside a task. Use task ids from the snapshot.
- Never claim you did something unless a tool result says so.`;

const TOOLS = [
  {
    name: "file_things",
    description: "Save tasks, ideas/inspo, events and post ideas into their planner. Use for anything they want remembered.",
    strict: true,
    input_schema: { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", items: ITEM } } },
  },
  {
    name: "complete_task",
    description: "Mark a task done.",
    strict: true,
    input_schema: { type: "object", additionalProperties: false, required: ["task_id"], properties: { task_id: { type: "string" } } },
  },
  {
    name: "break_down_task",
    description: "Replace a task's unfinished steps with 2-5 tiny, concrete, physical first steps (finished steps are kept).",
    strict: true,
    input_schema: { type: "object", additionalProperties: false, required: ["task_id", "steps"], properties: { task_id: { type: "string" }, steps: { type: "array", items: { type: "string" } } } },
  },
  {
    name: "reschedule_task",
    description: "Change a task's due date. Empty string removes the date.",
    strict: true,
    input_schema: { type: "object", additionalProperties: false, required: ["task_id", "date"], properties: { task_id: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD or empty" } } },
  },
  {
    name: "not_today",
    description: "Hide a task from today's 'one thing' until tomorrow, without changing its date.",
    strict: true,
    input_schema: { type: "object", additionalProperties: false, required: ["task_id"], properties: { task_id: { type: "string" } } },
  },
];

function check(res) {
  if (res.stop_reason === "refusal") {
    const e = new Error("refused");
    e.refusal = true;
    throw e;
  }
  return res;
}
const textOf = (res) => res.content.filter((b) => b.type === "text").map((b) => b.text).join("");

export function create(apiKey) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });

  async function structured(system, user, schema) {
    const res = check(await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      ...SAFETY_NET,
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content: user }],
    }));
    if (res.stop_reason === "max_tokens") throw new Error("ran out of room");
    return JSON.parse(textOf(res));
  }

  return {
    async sortDump(text, snap) {
      const out = await structured(SORT_SYSTEM,
        `Today is ${snap.weekday}, ${snap.today}.\n\n<dump>\n${text}\n</dump>`,
        { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", items: ITEM } } });
      return out.items.filter((i) => i.title || i.link);
    },

    async breakDown(task, voice) {
      const out = await structured(
        "Break a task into 2 to 5 tiny, concrete first steps for someone with ADHD. Each step should take under 15 minutes and start with a verb. The first step should be almost embarrassingly small (open the file, find the email).",
        `Task: ${task.title}${task.notes ? `\nNotes: ${task.notes}` : ""}${(task.subtasks || []).some((s) => s.done) ? `\nAlready done: ${task.subtasks.filter((s) => s.done).map((s) => s.title).join("; ")}` : ""}`,
        { type: "object", additionalProperties: false, required: ["steps"], properties: { steps: { type: "array", items: { type: "string" } } } });
      return out.steps.filter(Boolean).slice(0, 5);
    },

    /* one turn of conversation; history is kept by the caller and changed in place */
    async talk(history, text, { voice, hands, onSave }) {
      const system = `${FAMILIAR_SYSTEM}\n\n<brand_voice>\n${voice}\n</brand_voice>`;
      const startLen = history.length;
      history.push({ role: "user", content: [
        { type: "text", text: `<snapshot>${JSON.stringify(hands.snapshot())}</snapshot>` },
        { type: "text", text },
      ] });
      try {
        for (let round = 0; round < 6; round++) {
          const res = check(await client.beta.messages.create({
            model: MODEL,
            max_tokens: 16000,
            ...SAFETY_NET,
            output_config: { effort: "medium" },
            system,
            tools: TOOLS,
            messages: history.map(({ role, content }) => ({ role, content })),
          }));
          const turn = { role: "assistant", content: res.content };
          history.push(turn);
          if (res.stop_reason !== "tool_use") break;

          const did = [];
          const results = res.content.filter((b) => b.type === "tool_use").map((b) => {
            let out = null;
            try {
              const a = b.input || {};
              if (b.name === "file_things") out = hands.capture(a.items || []);
              else if (b.name === "complete_task") out = hands.complete(a.task_id);
              else if (b.name === "break_down_task") out = hands.steps(a.task_id, (a.steps || []).filter(Boolean));
              else if (b.name === "reschedule_task") out = hands.reschedule(a.task_id, a.date);
              else if (b.name === "not_today") out = hands.skipToday(a.task_id);
            } catch (err) {
              out = null;
            }
            if (out) did.push(out);
            return { type: "tool_result", tool_use_id: b.id, content: out || "No task with that id, or the input was incomplete.", ...(out ? {} : { is_error: true }) };
          });
          turn._did = did;
          history.push({ role: "user", content: results });
          onSave();
        }
      } catch (err) {
        // leave the conversation as it was before this message, so the next one starts clean
        history.length = startLen;
        onSave();
        throw err;
      }
      onSave();
    },
  };
}
