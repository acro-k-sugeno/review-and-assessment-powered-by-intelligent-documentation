import { test } from "node:test";
import assert from "node:assert/strict";
import { orderReviewResultsForPrint } from "./printResults";
import type { ReviewResultDetail } from "../types";

const item = (id: string, parentId?: string) =>
  ({
    id: "result-" + id,
    checkId: id,
    checkList: { id, parentId },
  }) as ReviewResultDetail;

test("orders results parent-first while preserving sibling order", () => {
  const ordered = orderReviewResultsForPrint([
    item("child", "root"),
    item("root"),
    item("sibling", "root"),
    item("other"),
  ]);
  assert.deepEqual(
    ordered.map(({ item: row, level }) => [row.checkId, level]),
    [
      ["root", 0],
      ["child", 1],
      ["sibling", 1],
      ["other", 0],
    ]
  );
});

test("retains orphaned and cyclic results exactly once", () => {
  const rows = [item("orphan", "missing"), item("a", "b"), item("b", "a")];
  const printed = orderReviewResultsForPrint(rows);
  assert.equal(printed.length, rows.length);
  assert.equal(new Set(printed.map((row) => row.item.id)).size, rows.length);
});

test("includes empty reports and hierarchies deeper than 99 levels", () => {
  assert.deepEqual(orderReviewResultsForPrint([]), []);
  const rows = Array.from({ length: 120 }, (_, i) =>
    item(String(i), i ? String(i - 1) : undefined)
  );
  const printed = orderReviewResultsForPrint(rows);
  assert.equal(printed.length, 120);
  assert.equal(printed[119].level, 119);
});
