import { Type, type Static, type TProperties } from "@sinclair/typebox";
import { Ajv } from "ajv";
import type { Context, Store, Student, Session } from "../types.js";
import { authorized, visibleStudents } from "../core/auth.js";
import { forbidden, invalid, notFound } from "../core/errors.js";
import {
  addMin,
  instant,
  isoDate,
  storedDate,
  monthKey,
  overlapsBreak,
} from "../core/datetime.js";
import { norm } from "../core/text.js";
import { searchFaqs } from "./faqs.js";
import { record } from "../store.js";
import { randomUUID } from "node:crypto";

// F017 applies to both the original and proposed session.
const noticeMs = 12 * 60 * 60 * 1000;
const monthlyLimit = 3;
const ajv = new Ajv({ ownProperties: true });
const schema = <P extends TProperties>(properties: P) =>
  Type.Object(properties, { additionalProperties: false });
const requiredText = (maxLength?: number) =>
  Type.String({ pattern: "\\S", maxLength });
const id = requiredText();
const envelope = schema({
  caller_id: id,
  role: Type.Union([
    Type.Literal("teen"),
    Type.Literal("parent"),
    Type.Literal("coach"),
  ]),
  args: Type.Object({}),
});
const validRequest = ajv.compile<Static<typeof envelope>>(envelope);

const schemas = {
  list_students: schema({
    name: Type.Optional(Type.String({ maxLength: 100 })),
  }),
  get_roadmap: schema({ student_id: id }),
  list_sessions: schema({
    student_id: id,
    status: Type.Optional(
      Type.Union([Type.Literal("upcoming"), Type.Literal("past")])
    ),
  }),
  get_progress: schema({
    student_id: id,
    from: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
    to: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
  }),
  search_faqs: schema({ query: requiredText(500) }),
  reschedule_session: schema({ session_id: id, new_datetime: requiredText() }),
  escalate_to_coach: schema({
    student_id: id,
    reason: requiredText(100),
    summary: requiredText(2000),
  }),
  log_feedback: schema({ student_id: id, text: requiredText(5000) }),
};

type ToolName = keyof typeof schemas;
type Handlers = {
  [K in ToolName]: (ctx: Context, args: Static<(typeof schemas)[K]>) => unknown;
};

const studentOut = (s: Student) => ({
  student_id: s.student_id,
  name: s.name,
  grade: s.grade,
  coach_id: s.coach_id,
  status: s.status,
});
const sessionOut = (s: Session) => ({
  session_id: s.session_id,
  student_id: s.student_id,
  type: s.type,
  mentor_name: s.mentor_name,
  start: s.start,
  duration_min: s.duration_min,
  status: s.status,
  summary: s.summary_for_family?.trim() ? s.summary_for_family : null,
});

const handlers: Handlers = {
  list_students: (ctx, { name }) => {
    const search = norm(name ?? "");
    return {
      students: ctx.visible
        .filter(s => !search || norm(s.name).includes(search))
        .map(studentOut),
    };
  },

  get_roadmap: (ctx, args) => {
    const s = authorized(ctx, args.student_id);
    const r = ctx.store.roadmaps.find(x => x.student_id === s.student_id);
    if (!r) return notFound("No roadmap was found for this student.");
    return {
      student_id: r.student_id,
      updated_at: r.updated_at,
      goals: r.goals.map(({ goal_id, title, milestones }) => ({
        goal_id,
        title,
        milestones: milestones.map(
          ({ milestone_id, title, status, due_date }) => ({
            milestone_id,
            title,
            status,
            due_date,
          })
        ),
      })),
    };
  },

  list_sessions: (ctx, args) => {
    const s = authorized(ctx, args.student_id);
    const { status } = args;
    const now = instant(ctx.store.now);
    const sessions = [...ctx.store.sessionMap.values()].filter(session => {
      if (session.student_id !== s.student_id) return false;
      const past = instant(session.start) <= now;
      if (s.status === "paused" && !past) return false;
      if (status === "past") return past;
      if (status === "upcoming") return !past && session.status === "scheduled";
      return true;
    });
    sessions.sort((a, b) => instant(a.start) - instant(b.start));
    return { sessions: sessions.map(sessionOut) };
  },

  get_progress: (ctx, args) => {
    const s = authorized(ctx, args.student_id);
    const f = args.from && isoDate(args.from);
    const t = args.to && isoDate(args.to);
    if (f && t && f > t) invalid("from must not be later than to");
    const entries = ctx.store.progress
      .filter(p => p.student_id === s.student_id)
      .map(p => ({ ...p, date: storedDate(p.date) }))
      .filter(p => p.date && (!f || p.date >= f) && (!t || p.date <= t))
      .sort((a, b) => a.date!.localeCompare(b.date!));
    return {
      entries: entries.map(p => ({
        log_id: p.log_id,
        student_id: s.student_id,
        date: p.date,
        text: p.text,
      })),
    };
  },

  search_faqs: (ctx, { query }) => searchFaqs(ctx.store.faqs, ctx.role, query),

  reschedule_session: (ctx, { session_id, new_datetime }) => {
    const session = ctx.store.sessionMap.get(session_id);
    if (!session) return forbidden();
    const student = authorized(ctx, session.student_id);
    if (student.status !== "active")
      forbidden("Only active students can reschedule sessions.");
    if (session.status !== "scheduled")
      invalid("Only scheduled sessions can be rescheduled.");
    const old = instant(session.start),
      next = instant(new_datetime),
      now = instant(ctx.store.now);
    if (old <= now) invalid("Past sessions cannot be rescheduled.");
    if (next === old)
      invalid("The new time must differ from the current time.");
    if (old - now < noticeMs || next - now < noticeMs)
      invalid("Rescheduling requires at least 12 hours notice.");
    const zone = ctx.store.timezone;
    const month = monthKey(now, zone);
    const count = ctx.store.actions.filter(
      a =>
        a.tool === "reschedule_session" &&
        a.student_id === student.student_id &&
        monthKey(instant(a.timestamp), zone) === month
    ).length;
    if (count >= monthlyLimit)
      invalid("This student has reached the monthly rescheduling limit.");
    const end = addMin(next, session.duration_min);
    if (overlapsBreak(next, end, zone))
      invalid("Sessions cannot be scheduled during winter break.");
    for (const x of ctx.store.sessionMap.values()) {
      if (x.session_id === session_id || x.status === "cancelled") continue;
      const a = instant(x.start),
        b = addMin(a, x.duration_min);
      if (
        next < b &&
        end > a &&
        (x.student_id === session.student_id ||
          x.mentor_id === session.mentor_id)
      )
        invalid("The proposed time conflicts with another session.");
    }
    record(ctx, {
      tool: "reschedule_session",
      student_id: student.student_id,
      session_id,
      previous_datetime: session.start,
      new_datetime,
    });
    session.start = new_datetime;
    return { session: sessionOut(session) };
  },

  escalate_to_coach: (ctx, args) => {
    const s = authorized(ctx, args.student_id);
    const { reason, summary } = args;
    const c = ctx.store.coaches.find(
      x => x.coach_id === s.coach_id && x.student_ids.includes(s.student_id)
    );
    if (!c) return invalid("No reliable coach assignment exists.");
    const task_id = `T-${randomUUID()}`;
    record(ctx, {
      tool: "escalate_to_coach",
      student_id: s.student_id,
      reason,
      summary,
      task_id,
      coach_id: c.coach_id,
    });
    return {
      task: { task_id, student_id: s.student_id, coach_id: c.coach_id, reason },
    };
  },

  log_feedback: (ctx, args) => {
    const s = authorized(ctx, args.student_id);
    const { text } = args;
    const feedback_id = `FB-${randomUUID()}`;
    record(ctx, {
      tool: "log_feedback",
      student_id: s.student_id,
      text,
      feedback_id,
    });
    return { feedback: { feedback_id, student_id: s.student_id } };
  },
};

const descriptions: Record<ToolName, string> = {
  list_students:
    "List students this caller is authorized to act for. Pass an optional partial name. Ask the user to choose among multiple matches. An empty list means no authorized match. This does not change state.",
  get_roadmap:
    "Read the recorded snapshot using a student_id from list_students. A missing roadmap means there is no recorded plan. Use for planned goals and milestones; check get_progress for newer dated observations before claiming current completion. Read-only.",
  list_sessions:
    "List an authorized student’s recorded sessions, optionally filtered to upcoming or past. Use a student_id from list_students. Empty means no matching booking. Verify exceptional appointments before confirming attendance. Read-only.",
  get_progress:
    "Get dated progress observations for one authorized student, using student_id from list_students and optional inclusive YYYY-MM-DD bounds. Empty means no recorded observations in range. Use for what happened over time, not planned milestones. Read-only.",
  search_faqs:
    "Search public FAQs (or public and internal FAQs for coaches) for a general question. It never executes actions; use reschedule_session only after explicit user intent and a session ID. Empty results mean insufficient evidence. If answers conflict, ask a coach to verify.",
  reschedule_session:
    "Move one authorized active student’s scheduled session only on explicit request. Use list_sessions for session_id and include a timezone offset or Z in new_datetime. Ask for another time on conflicts. This tool it enforces notice, winter-break, quota and conflict policies and changes state. Do not guess a booking.",
  escalate_to_coach:
    "Create a follow-up task for the authorized student’s assigned coach when follow-up is requested. Confirm student_id via list_students and provide a reason and summary. No notification is sent.",
  log_feedback:
    "Record the authorized student’s feedback or complaint verbatim on explicit request. Confirm the student_id via list_students and supply the original text. It changes state but does not automatically escalate or notify anyone.",
};

export const tools = Object.keys(schemas).map(name => ({
  name,
  description: descriptions[name as ToolName],
  schema: schemas[name as ToolName],
}));

function bind<K extends ToolName>(name: K) {
  const validate = ajv.compile<Static<(typeof schemas)[K]>>(schemas[name]);
  const handle = handlers[name];
  return (ctx: Context, args: unknown) => {
    if (!validate(args))
      return invalid("Arguments do not match the tool schema.");
    return handle(ctx, args);
  };
}

const dispatch = new Map(tools.map(t => [t.name, bind(t.name as ToolName)]));

export function execute(name: string, body: unknown, store: Store) {
  const run = dispatch.get(name);
  if (!run) return notFound("Unknown tool.");
  if (!validRequest(body)) return invalid("Expected caller_id, role and args.");
  const { caller_id, role, args } = body;
  const visible = visibleStudents(store, caller_id, role);
  return run({ caller_id, role, visible, store }, args);
}
