import { expect, it, vi } from "vitest";
import { getAllChecklistSets } from "./checklist-set";
import { CHECK_LIST_STATUS } from "../domain/model/checklist";
import type { CheckRepository } from "../domain/repository";

it("keeps the owner, completion status and pagination when searching checklists", async () => {
  const findAllCheckListSets = vi.fn();
  const filters = {
    ownerUserId: "user-1",
    status: CHECK_LIST_STATUS.COMPLETED,
    search: "申請",
    page: 2,
    limit: 5,
  };
  await getAllChecklistSets({
    ...filters,
    deps: { repo: { findAllCheckListSets } as unknown as CheckRepository },
  });
  expect(findAllCheckListSets).toHaveBeenCalledWith(
    expect.objectContaining(filters)
  );
});
