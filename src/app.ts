import express, { type ErrorRequestHandler } from "express";
import { createStore, reset } from "./store.js";
import { DomainError } from "./core/errors.js";
import { execute, tools } from "./tools/registry.js";
export const app = (logPath?: string) => {
  const api = express();
  let store = createStore(logPath);

  api.use(express.json({ limit: "100kb" }));

  api.get("/tools", (_req, res) => res.json({ tools }));

  api.post("/tools/:tool_name", (req, res) => {
    const data = execute(req.params.tool_name, req.body, store);
    res.json({ ok: true, data });
  });

  api.post("/reset", (_req, res) => {
    reset(logPath);
    store = createStore(logPath);
    res.json({ ok: true, data: {} });
  });

  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof DomainError) {
      res.json({
        ok: false,
        error: { code: error.code, message: error.message },
      });
      return;
    }
    const malformed = error.status >= 400 && error.status < 500;
    res.status(malformed ? 400 : 500).json({
      ok: false,
      error: {
        code: "invalid_request",
        message: malformed
          ? "Invalid request body."
          : "The request could not be processed.",
      },
    });
  };
  api.use(handleError);
  return api;
};
