import type { Context, Store, Student } from "../types.js";
import { forbidden } from "./errors.js";

export function visibleStudents(
  store: Store,
  id: string,
  role: Context["role"]
) {
  if (role === "teen") {
    const student = store.students.find(s => s.student_id === id);
    return student ? [student] : forbidden();
  }
  const account =
    role === "parent"
      ? store.parents.find(p => p.parent_id === id)
      : store.coaches.find(c => c.coach_id === id);
  if (!account) return forbidden();
  return store.students.filter(
    s =>
      account.student_ids.includes(s.student_id) &&
      (role === "parent" ? s.parent_ids.includes(id) : s.coach_id === id)
  );
}

export function authorized(ctx: Context, id: string): Student {
  return ctx.visible.find(s => s.student_id === id) ?? forbidden();
}
