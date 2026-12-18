import type { ErrorCode } from "../types.js";

export class DomainError extends Error {
  constructor(
    public code: ErrorCode,
    message: string
  ) {
    super(message);
  }
}

export const invalid = (m: string): never => {
  throw new DomainError("invalid_request", m);
};

export const forbidden = (
  m = "You are not allowed to access that resource."
): never => {
  throw new DomainError("forbidden", m);
};

export const notFound = (
  m = "The requested resource was not found."
): never => {
  throw new DomainError("not_found", m);
};

export const clarify = (m: string): never => {
  throw new DomainError("needs_clarification", m);
};
