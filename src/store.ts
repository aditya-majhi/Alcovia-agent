import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import type {
  Action,
  Coach,
  Context,
  Faq,
  Parent,
  Progress,
  Roadmap,
  Session,
  Store,
  Student,
} from "./types.js";

const root = path.resolve(process.cwd());
const file = (n: string) => path.join(root, "data", n);

const read = <T>(n: string) =>
  JSON.parse(fs.readFileSync(file(n), "utf8")) as T;

const uniq = <T>(items: T[], key: keyof T & string) => {
  const m = new Map<string, T>();
  for (const x of items) {
    const id = String(x[key]);
    const old = m.get(id);
    if (old && !isDeepStrictEqual(old, x))
      throw new Error(`Conflicting duplicate ${key}: ${id}`);
    m.set(id, x);
  }
  return [...m.values()];
};

const defaultLog = path.join(root, "actions_log.jsonl");

const loadActions = (logPath: string): Action[] => {
  if (!fs.existsSync(logPath)) return [];
  const actions = fs
    .readFileSync(logPath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map(x => JSON.parse(x) as Action);
  return uniq(actions, "action_id");
};

export const createStore = (logPath = defaultLog): Store => {
  const meta = read<{ now: string; timezone: string }>("meta.json");
  const store: Store = {
    students: uniq(read<Student[]>("students.json"), "student_id"),
    parents: uniq(read<Parent[]>("parents.json"), "parent_id"),
    coaches: uniq(read<Coach[]>("coaches.json"), "coach_id"),
    logPath,
    progress: uniq(read<Progress[]>("progress_logs.json"), "log_id"),
    roadmaps: uniq(read<Roadmap[]>("roadmaps.json"), "student_id"),
    faqs: uniq(read<Faq[]>("faqs.json"), "faq_id"),
    now: meta.now,
    timezone: meta.timezone,
    actions: loadActions(logPath),
    sessionMap: new Map(),
  };
  for (const s of uniq(read<Session[]>("sessions.json"), "session_id"))
    store.sessionMap.set(s.session_id, s);
  // Only resolve inconsistent references when one student matches.
  for (const row of [
    ...store.progress,
    ...store.roadmaps,
    ...store.sessionMap.values(),
  ]) {
    const matches = store.students.filter(
      s => s.student_id.toLowerCase() === row.student_id.toLowerCase()
    );
    if (matches.length > 1) throw new Error("Ambiguous student reference");
    if (matches.length === 1) row.student_id = matches[0].student_id;
  }
  for (const a of store.actions)
    if (
      a.tool === "reschedule_session" &&
      typeof a.session_id === "string" &&
      typeof a.new_datetime === "string"
    ) {
      const session = store.sessionMap.get(a.session_id);
      if (session?.student_id === a.student_id) session.start = a.new_datetime;
    }
  return store;
};

export const record = (
  { store, caller_id, role }: Context,
  details: { tool: string; student_id: string; [key: string]: unknown }
) => {
  const action: Action = {
    ...details,
    action_id: randomUUID(),
    caller_id,
    role,
    timestamp: store.now,
  };
  fs.appendFileSync(store.logPath, JSON.stringify(action) + "\n");
  store.actions.push(action);
};

export const reset = (logPath = defaultLog) => {
  if (fs.existsSync(logPath)) fs.unlinkSync(logPath);
};
