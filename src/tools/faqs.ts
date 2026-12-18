import type { Faq, Role } from "../types.js";
import { clarify } from "../core/errors.js";
import { norm, tokens } from "../core/text.js";

const stop = new Set(
  "a an the is are do does how what when where can i my we to for in on of if there be get it with policy much many times per required please tell me about".split(
    " "
  )
);
const contextWords = new Set(["session", "mentor", "coach", "student", "programme"]);
const synonyms = new Map(
  Object.entries({
    move: "reschedule",
    rescheduling: "reschedule",
    rescheduled: "reschedule",
    booking: "session",
    sessions: "session",
    duration: "long",
    length: "long",
    refunds: "refund",
    program: "programme",
    miss: "misses",
    missed: "misses",
    workshops: "workshop",
    payments: "payment",
    pause: "paused",
    switch: "change",
    discounts: "discount",
    tracking: "tracked",
  })
);

function keywords(text: string) {
  return tokens(text)
    .filter(w => !stop.has(w))
    .map(w => synonyms.get(w) ?? w);
}

export function searchFaqs(faqs: Faq[], role: Role, query: string) {
  const current = new Map<string, Faq[]>();
  for (const faq of faqs) {
    if (faq.audience !== "all" && faq.audience !== "internal") continue;
    if (
      role !== "coach" &&
      (faq.audience === "internal" || norm(faq.category) === "internal")
    )
      continue;
    const key = norm(faq.question);
    const latest = current.get(key);
    if (!latest || faq.updated_at > latest[0].updated_at)
      current.set(key, [faq]);
    else if (faq.updated_at === latest[0].updated_at) latest.push(faq);
  }

  const terms = [...new Set(keywords(query))];
  const specific = terms.filter(t => !contextWords.has(t));
  const matches = [];
  for (const versions of current.values()) {
    const { faq_id, question, answer, updated_at, category } = versions[0];
    const words = keywords(question);
    const hits = terms.filter(t => words.includes(t));
    if (!hits.length) continue;
    const secondary = keywords(answer);
    const extra = terms.filter(
      t => !hits.includes(t) && secondary.includes(t)
    ).length;
    // One FAQ must support the whole request, including any conditions.
    if (specific.some(t => !hits.includes(t) && !secondary.includes(t))) continue;
    if (!specific.length && hits.length !== terms.length) continue;
    if (hits.length + extra < terms.length / 2) continue;
    if (versions.some(f => f.answer !== answer)) {
      return clarify(
        "Equally recent FAQ answers disagree. Verify the policy with a coach."
      );
    }
    const phrase = words.join(" ") === terms.join(" ");
    const categoryHit = keywords(category).some(w => terms.includes(w));
    const score =
      hits.length * 3 + extra + Number(categoryHit) + (phrase ? 5 : 0);
    matches.push({ score, faq: { faq_id, question, answer, updated_at } });
  }
  matches.sort((a, b) => b.score - a.score);
  return { results: matches.map(m => m.faq) };
}
