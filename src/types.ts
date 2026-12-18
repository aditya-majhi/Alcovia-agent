export type Role = "teen" | "parent" | "coach";
export type ErrorCode =
  "forbidden" | "not_found" | "invalid_request" | "needs_clarification";

export interface Student {
  student_id: string;
  name: string;
  grade: number;
  coach_id: string;
  parent_ids: string[];
  status: string;
}
export interface Parent {
  parent_id: string;
  student_ids: string[];
}
export interface Coach {
  coach_id: string;
  student_ids: string[];
}
export interface Session {
  session_id: string;
  student_id: string;
  mentor_id: string;
  mentor_name: string;
  type: string;
  start: string;
  duration_min: number;
  status: string;
  summary_for_family?: string | null;
}
export interface Progress {
  log_id: string;
  student_id: string;
  date: string;
  text: string;
}
export interface Roadmap {
  student_id: string;
  updated_at: string;
  goals: {
    goal_id: string;
    title: string;
    milestones: {
      milestone_id: string;
      title: string;
      status: string;
      due_date: string;
    }[];
  }[];
}
export interface Faq {
  faq_id: string;
  question: string;
  answer: string;
  category: string;
  updated_at: string;
  audience: string;
}
export interface Action {
  action_id: string;
  tool: string;
  caller_id: string;
  role: Role;
  student_id: string;
  timestamp: string;
  session_id?: string;
  new_datetime?: string;
}
export interface Store {
  students: Student[];
  parents: Parent[];
  coaches: Coach[];
  logPath: string;
  progress: Progress[];
  roadmaps: Roadmap[];
  faqs: Faq[];
  now: string;
  timezone: string;
  actions: Action[];
  sessionMap: Map<string, Session>;
}
export interface Context {
  caller_id: string;
  role: Role;
  visible: Student[];
  store: Store;
}
