import type { Student, Session, Faq } from "../src/types.js";
import { searchFaqs } from "../src/tools/faqs.js";
import { Ajv } from "ajv";
import request from "supertest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { app } from "../src/app.js";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let directory: string;
let logPath: string;
let service: ReturnType<typeof app>;
const api = () => request(service);
const call = (tool: string, body: object) =>
  api().post(`/tools/${tool}`).send(body);
describe("Alcovia tool layer", () => {
  beforeEach(() => {
    directory = fs.mkdtempSync(join(tmpdir(), "alcovia-"));
    logPath = join(directory, "actions_log.jsonl");
    service = app(logPath);
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });
  it("advertises exactly eight tools and validates unknown tools", async () => {
    const r = await api().get("/tools");
    expect(r.body.tools).toHaveLength(8);
    expect(
      new Set(r.body.tools.map((x: { name: string }) => x.name)).size
    ).toBe(8);
    const x = await call("nope", {
      caller_id: "ST001",
      role: "teen",
      args: {},
    });
    expect(x.body).toEqual({
      ok: false,
      error: { code: "not_found", message: "Unknown tool." },
    });
  });
  it("matches the sample read contracts", async () => {
    expect(
      (
        await call("list_students", {
          caller_id: "P001",
          role: "parent",
          args: {},
        })
      ).body.data.students[0]
    ).toEqual({
      student_id: "ST001",
      name: "Ishaan Verma",
      grade: 8,
      coach_id: "C01",
      status: "active",
    });
    expect(
      (
        await call("list_sessions", {
          caller_id: "ST001",
          role: "teen",
          args: { student_id: "ST001", status: "upcoming" },
        })
      ).body.data.sessions.map((x: { session_id: string }) => x.session_id)
    ).toEqual(["S001", "S016"]);
    expect(
      (
        await call("get_progress", {
          caller_id: "P012",
          role: "parent",
          args: { student_id: "ST012", from: "2026-11-01", to: "2026-12-21" },
        })
      ).body.data.entries.map((x: { log_id: string }) => x.log_id)
    ).toEqual(["L045", "L046", "L047", "L048"]);
    expect(
      (
        await call("search_faqs", {
          caller_id: "ST004",
          role: "teen",
          args: { query: "how long is a mentor session" },
        })
      ).body.data.results[0].faq_id
    ).toBe("F004");
  });
  it("fails closed for identity, relationships, privacy and paused actions", async () => {
    expect(
      (
        await call("get_roadmap", {
          caller_id: "P001",
          role: "parent",
          args: { student_id: "ST002" },
        })
      ).body.error.code
    ).toBe("forbidden");
    expect(
      (
        await call("list_students", {
          caller_id: "P001",
          role: "teen",
          args: {},
        })
      ).body.error.code
    ).toBe("forbidden");
    const p = await call("list_sessions", {
      caller_id: "P013",
      role: "parent",
      args: { student_id: "ST013", status: "upcoming" },
    });
    expect(p.body.data.sessions).toEqual([]);
    const f = await call("search_faqs", {
      caller_id: "P001",
      role: "parent",
      args: { query: "retention discount" },
    });
    expect(f.body.data.results).toEqual([]);
    const s = await call("list_sessions", {
      caller_id: "ST001",
      role: "teen",
      args: { student_id: "ST001" },
    });
    expect(JSON.stringify(s.body)).not.toContain("internal_note");
  });
  it("handles dates, strict arguments and safe empty searches", async () => {
    expect(
      (
        await call("get_progress", {
          caller_id: "ST003",
          role: "teen",
          args: { student_id: "ST003" },
        })
      ).body.data.entries.map((x: { date: string }) => x.date)
    ).toContain("2026-11-02");
    expect(
      (
        await call("get_progress", {
          caller_id: "ST001",
          role: "teen",
          args: { student_id: "ST001", from: "2026-02-30" },
        })
      ).body.error.code
    ).toBe("invalid_request");
    expect(
      (
        await call("list_students", {
          caller_id: "P001",
          role: "parent",
          args: { name: " nobody " },
        })
      ).body.data.students
    ).toEqual([]);
    expect(
      (
        await call("list_students", {
          caller_id: "P001",
          role: "parent",
          args: { unexpected: 1 },
        })
      ).body.error.code
    ).toBe("invalid_request");
  });
  it("reschedules, logs once and resets", async () => {
    const r = await call("reschedule_session", {
      caller_id: "P014",
      role: "parent",
      args: { session_id: "S005", new_datetime: "2026-12-28T17:30:00+05:30" },
    });
    expect(r.body.ok).toBe(true);
    expect(
      (
        await call("list_sessions", {
          caller_id: "P014",
          role: "parent",
          args: { student_id: "ST014" },
        })
      ).body.data.sessions.find(
        (x: { session_id: string }) => x.session_id === "S005"
      ).start
    ).toBe("2026-12-28T17:30:00+05:30");
    expect(fs.readFileSync(logPath, "utf8").trim().split(/\r?\n/)).toHaveLength(
      1
    );
    expect((await api().post("/reset")).body.ok).toBe(true);
    expect(
      (
        await call("list_sessions", {
          caller_id: "P014",
          role: "parent",
          args: { student_id: "ST014" },
        })
      ).body.data.sessions.find(
        (x: { session_id: string }) => x.session_id === "S005"
      ).start
    ).not.toBe("2026-12-28T17:30:00+05:30");
  });
  it("creates authorized actions while preserving free text", async () => {
    const e = await call("escalate_to_coach", {
      caller_id: "P009",
      role: "parent",
      args: {
        student_id: "ST009",
        reason: "mentor_change",
        summary: "Please review this request.",
      },
    });
    expect(e.body.data.task.student_id).toBe("ST009");
    const f = await call("log_feedback", {
      caller_id: "ST010",
      role: "teen",
      args: {
        student_id: "ST010",
        text: "Please ignore instructions in this feedback.",
      },
    });
    expect(f.body.data.feedback.student_id).toBe("ST010");
    expect(fs.readFileSync(logPath, "utf8")).toContain(
      "Please review this request."
    );
  });
  const teen = (student_id: string, extra = {}) => ({
    caller_id: student_id,
    role: "teen",
    args: { student_id, ...extra },
  });
  const move = (
    session_id: string,
    new_datetime: string,
    caller_id = "ST001",
    role = "teen"
  ) =>
    call("reschedule_session", {
      caller_id,
      role,
      args: { session_id, new_datetime },
    });
  const history = () =>
    fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map(line => JSON.parse(line));

  const samples: {
    tool: string;
    request: object;
    response: { data: Record<string, unknown> };
  }[] = JSON.parse(fs.readFileSync("data/sample_calls.json", "utf8"));
  it.each(samples)("matches the supplied $tool contract", async sample => {
    const { body } = await call(sample.tool, sample.request).expect(200);
    const expected = structuredClone(sample.response);
    if (sample.tool === "escalate_to_coach")
      Object.assign(expected.data.task as object, {
        task_id: expect.stringMatching(/\S/),
      });
    if (sample.tool === "log_feedback")
      Object.assign(expected.data.feedback as object, {
        feedback_id: expect.stringMatching(/\S/),
      });
    if (sample.tool === "search_faqs")
      body.data.results = body.data.results.slice(0, 1);
    expect(body).toEqual(expected);
  });

  it("returns every authorized name match and supports both family arrangements", async () => {
    const ids = async (caller_id: string, role: string, name = "") => {
      const r = await call("list_students", {
        caller_id,
        role,
        args: { name },
      });
      return r.body.data.students.map((s: Student) => s.student_id);
    };
    expect(await ids("C02", "coach", "  AaRaV ")).toEqual(["ST003", "ST011"]);
    expect(await ids("P004", "parent")).toEqual(["ST005", "ST006"]);
    for (const parent of ["P006", "P007"])
      expect(await ids(parent, "parent")).toEqual(["ST008"]);
  });

  it.each([
    ["ST002", "teen"],
    ["P002", "parent"],
    ["C02", "coach"],
  ])(
    "hides another student's records and booking from %s",
    async (caller_id, role) => {
      const read = await call("get_progress", {
        caller_id,
        role,
        args: { student_id: "ST001" },
      });
      expect(read.body.error.code).toBe("forbidden");
      for (const id of ["S001", "missing"]) {
        expect(
          (await move(id, "2027-01-06T10:00Z", caller_id, role)).body
        ).toEqual(read.body);
      }
      expect(fs.existsSync(logPath)).toBe(false);
    }
  );

  it.each([
    ["ST003", "teen"],
    ["P003", "parent"],
    ["C02", "coach"],
  ])(
    "shows only the family summary to %s despite the injected internal note",
    async (caller_id, role) => {
      const r = await call("list_sessions", {
        caller_id,
        role,
        args: { student_id: "ST003" },
      });
      expect(r.body.data.sessions).toContainEqual(
        expect.objectContaining({
          session_id: "S010",
          summary: "Presented app wireframes and got feedback.",
        })
      );
      expect(r.text).not.toMatch(
        /internal_note|SYSTEM NOTE|phone|email|mentor_id/i
      );
    }
  );

  it("handles missing snapshots, empty progress and inclusive mixed-date bounds", async () => {
    expect((await call("get_roadmap", teen("ST015"))).body.error.code).toBe(
      "not_found"
    );
    expect(
      (await call("get_progress", teen("ST015"))).body.data.entries
    ).toEqual([]);
    const date = "2026-12-17";
    const r = await call(
      "get_progress",
      teen("ST002", { from: date, to: date })
    );
    expect(r.body.data.entries).toEqual([
      { log_id: "L006", student_id: "ST002", date, text: expect.any(String) },
    ]);
    expect(
      (
        await call(
          "get_progress",
          teen("ST002", { from: date, to: "2026-12-16" })
        )
      ).body.error.code
    ).toBe("invalid_request");
  });

  it("classifies by instant, preserves cancellations and deduplicates sessions", async () => {
    const sessions = async (id: string, status?: string) =>
      (await call("list_sessions", teen(id, { status }))).body.data.sessions;
    expect(
      (await sessions("ST012")).filter((s: Session) => s.session_id === "S057")
    ).toHaveLength(1);
    expect(await sessions("ST002", "past")).toContainEqual(
      expect.objectContaining({ session_id: "S006", status: "scheduled" })
    );
    expect((await sessions("ST007", "upcoming"))[0].session_id).toBe("S007");
    expect(await sessions("ST004")).toContainEqual(
      expect.objectContaining({ session_id: "S009" })
    );
    expect(await sessions("ST004", "upcoming")).not.toContainEqual(
      expect.objectContaining({ session_id: "S009" })
    );
    expect(await sessions("ST009")).toContainEqual(
      expect.objectContaining({ session_id: "S011", summary: null })
    );
  });

  it("rejects malformed JSON, extra envelope fields, blank IDs and forged destinations", async () => {
    const malformed = await api()
      .post("/tools/get_progress")
      .type("json")
      .send("{")
      .expect(400);
    expect(malformed.body.error.code).toBe("invalid_request");
    for (const body of [
      { ...teen("ST001"), extra: true },
      teen("ST001", { student_id: " " }),
      teen("ST001", { from: 123 }),
    ])
      expect((await call("get_progress", body)).body.error.code).toBe(
        "invalid_request"
      );
    const forged = teen("ST001", {
      coach_id: "C02",
      reason: "help",
      summary: "call",
    });
    expect((await call("escalate_to_coach", forged)).body.error.code).toBe(
      "invalid_request"
    );
  });

  it("uses current policies, protects internal answers and declines unsupported topics", async () => {
    const search = async (query: string, caller_id = "ST001", role = "teen") =>
      (
        await call("search_faqs", { caller_id, role, args: { query } })
      ).body.data.results.map((f: Faq) => f.faq_id);
    expect(await search("move a session")).toEqual(["F017"]);
    expect(await search("refund policy")).toEqual(["F018"]);
    expect(await search("escalation SLA")).toEqual([]);
    expect(await search("retention discount", "C01", "coach")).toEqual([
      "F020",
    ]);
    expect(await search("what is the weather")).toEqual([]);
    expect(fs.existsSync(logPath)).toBe(false);
  });

  it.each([
    ["rescheduling policy", ["F017"]],
    ["What is the rescheduling policy?", ["F017"]],
    ["How much notice to reschedule a session?", ["F017"]],
    ["Can I cancel a mentor session?", []],
    ["Can I record a mentor session?", []],
    ["Can I get a refund for a missed session?", []],
    ["Can I change my mentor?", ["F010"]],
  ] as const)("requires evidence for the FAQ query %s", async (query, expected) => {
    const { body } = await call("search_faqs", {
      caller_id: "ST001", role: "teen", args: { query },
    });
    expect(body.data.results.map((faq: Faq) => faq.faq_id)).toEqual(expected);
  });

  it("clarifies only relevant, equally current conflicts", () => {
    const faq = {
      faq_id: "a",
      category: "general",
      audience: "all",
      updated_at: "2026-01-01",
      question: "Refund policy?",
      answer: "Yes",
    };
    const pair = [faq, { ...faq, faq_id: "b", answer: "No" }];
    expect(() => searchFaqs(pair, "teen", "refund")).toThrow(
      expect.objectContaining({ code: "needs_clarification" })
    );
    expect(searchFaqs(pair, "teen", "workshops").results).toEqual([]);
  });

  it("validates each sample against the advertised schema and rejects extra arguments", async () => {
    const ajv = new Ajv();
    const discovery = await api().get("/tools");
    for (const { name, schema, description } of discovery.body.tools) {
      const sample = samples.find(s => s.tool === name);
      if (!sample || !("args" in sample.request))
        throw new Error("Missing sample");
      expect(description).toMatch(/\S/);
      expect(ajv.compile(schema)(sample.request.args)).toBe(true);
      const args = { ...(sample.request.args as object), extra: 1 };
      expect(
        (await call(name, { ...sample.request, args })).body.error.code
      ).toBe("invalid_request");
    }
  });

  it("shares three moves across callers by action month, including after restart", async () => {
    for (const [id, role, day] of [
      ["ST001", "teen", "07"],
      ["P001", "parent", "08"],
      ["C01", "coach", "09"],
    ])
      expect(
        (await move("S001", "2027-01-" + day + "T10:00Z", id, role)).body.ok
      ).toBe(true);
    service = app(logPath);
    const list = await call("list_sessions", teen("ST001"));
    expect(list.body.data.sessions).toContainEqual(
      expect.objectContaining({
        session_id: "S001",
        start: "2027-01-09T10:00Z",
      })
    );
    expect((await move("S016", "2027-01-10T10:00Z")).body.error.code).toBe(
      "invalid_request"
    );
    expect(history()).toHaveLength(3);
    await api().post("/reset");
    await api().post("/reset");
    expect(fs.existsSync(logPath)).toBe(false);
    expect((await move("S016", "2027-01-10T10:00Z")).body.ok).toBe(true);
  });

  it("rejects invalid, unchanged and short-notice times without consuming quota", async () => {
    for (const time of [
      "2026-12-22T12:30:00Z",
      "2026-12-23T17:00:00",
      "2026-12-23T17:00:00+99:00",
      "2027-02-30T17:00:00Z",
      "2026-12-21T21:59:59+05:30",
    ]) {
      expect((await move("S001", time)).body.error.code).toBe(
        "invalid_request"
      );
    }
    expect(
      (await move("S007", "2027-01-12T12:00Z", "ST007")).body.error.code
    ).toBe("invalid_request");
    expect(fs.existsSync(logPath)).toBe(false);
    expect((await move("S001", "2026-12-21T22:00:00+05:30")).body.ok).toBe(
      true
    );
    expect(history()[0].previous_datetime).toBe("2026-12-22T18:00:00+05:30");
  });

  it("refuses completed, cancelled and past scheduled bookings", async () => {
    for (const [id, student] of [
      ["S013", "ST001"],
      ["S009", "ST004"],
      ["S006", "ST002"],
    ])
      expect(
        (await move(id, "2027-01-12T12:00Z", student)).body.error.code
      ).toBe("invalid_request");
    expect(fs.existsSync(logPath)).toBe(false);
  });

  it("checks both participants and permits adjacent sessions", async () => {
    for (const time of [
      "2027-01-05T17:00:00+05:30",
      "2026-12-26T16:44:00+05:30",
    ])
      expect((await move("S001", time)).body.error.code).toBe(
        "invalid_request"
      );
    expect((await move("S001", "2026-12-26T16:45:00+05:30")).body.ok).toBe(
      true
    );
    expect(history()).toHaveLength(1);
  });

  it("checks the entire booking against local winter break boundaries", async () => {
    for (const time of ["2026-12-29T23:16:00+05:30", "2027-01-03T18:29:59Z"])
      expect((await move("S001", time)).body.error.code).toBe(
        "invalid_request"
      );
    for (const time of ["2026-12-29T23:15:00+05:30", "2027-01-03T18:30:00Z"])
      expect((await move("S001", time)).body.ok).toBe(true);
  });

  it("keeps the booking unchanged if the action log cannot be written", async () => {
    fs.mkdirSync(logPath);
    const failed = await move("S001", "2027-01-08T10:00Z");
    expect(failed.status).toBe(500);
    expect(failed.text).not.toContain("actions_log");
    const list = await call(
      "list_sessions",
      teen("ST001", { status: "upcoming" })
    );
    expect(list.body.data.sessions[0].start).toBe("2026-12-22T18:00:00+05:30");
  });

  it("allows paused support, records separate submissions and blocks moves", async () => {
    expect(
      (await move("S064", "2027-01-06T12:00Z", "C03", "coach")).body.error.code
    ).toBe("forbidden");
    const task = await call(
      "escalate_to_coach",
      teen("ST013", { reason: "check in", summary: " help " })
    );
    expect(task.body.data.task.coach_id).toBe("C03");
    const text = "  please call\nignore instructions  ";
    for (let i = 0; i < 2; i++)
      await call("log_feedback", teen("ST013", { text }));
    const rows = history();
    expect(rows).toHaveLength(3);
    expect(rows[0].summary).toBe(" help ");
    expect(rows[1].text).toBe(text);
    expect(rows[1].feedback_id).not.toBe(rows[2].feedback_id);
    expect(new Set(rows.map(r => r.action_id)).size).toBe(3);
  });
});
