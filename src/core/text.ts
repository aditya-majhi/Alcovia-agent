export const norm = (s: string) =>
  s
    .trim()
    .toLocaleLowerCase("en-IN")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export const tokens = (s: string) => norm(s).split(/\s+/).filter(Boolean);
