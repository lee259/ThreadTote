import { expect, it } from "vitest";
import { parseSessionPath } from "./format";

it("keeps the date and hour separate and shows a short rollout ID", () => {
  const session = parseSessionPath(
    "sessions/rollout-2026-12-03T09-02-13-e3417d2f-71cd-4ce5-945f-16d85085e129.jsonl",
  );
  expect(session.title).toBe("2026-12-03 09:02:13");
  expect(session.shortId).toBe("5085e129");
  expect(parseSessionPath("rollout-2026-12-03T09-02-13-").title).toBe("2026-12-03 09:02:13");
});
