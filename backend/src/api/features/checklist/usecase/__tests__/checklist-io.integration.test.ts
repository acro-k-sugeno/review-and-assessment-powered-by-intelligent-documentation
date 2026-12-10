import { describe, it, expect } from "vitest";
import { PrismaClient } from "../../../../../../prisma/client";
import { makePrismaCheckRepository } from "../../domain/repository";
import { CHECK_LIST_STATUS } from "../../domain/model/checklist";
import { ulid, monotonicFactory } from "ulid";
// Opt in only against a dedicated, disposable MySQL database.
describe.skipIf(!process.env.CHECKLIST_IO_DB_URL)(
  "checklist Excel persistence (MySQL)",
  () => {
    it("stores reference pages and hierarchy atomically, and rolls back a failed import", async () => {
      const client = new PrismaClient({
        datasources: { db: { url: process.env.CHECKLIST_IO_DB_URL } },
      });
      const repo = await makePrismaCheckRepository(client);
      const setId = ulid();
      const next = monotonicFactory();
      const rootId = next();
      const childId = next();
      const set = {
        id: setId,
        name: "Excel integration test",
        description: "test",
        createdAt: new Date(),
        documents: [
          {
            id: ulid(),
            filename: "test.pdf",
            s3Key: "test.pdf",
            fileType: "pdf",
            uploadDate: new Date(),
            status: CHECK_LIST_STATUS.COMPLETED,
          },
        ],
      };
      const items = [
        {
          id: rootId,
          setId,
          name: "parent",
          description: "parent",
          referencePage: 5,
        },
        {
          id: childId,
          setId,
          parentId: rootId,
          name: "child",
          description: "child",
          referencePage: 7,
        },
      ];
      try {
        await repo.storeImportedCheckListSet({
          checkListSet: set,
          ownerUserId: "io-test",
          items,
        });
        const saved = await repo.findCheckListItems(setId, undefined, true);
        expect(saved.map((item) => item.referencePage)).toEqual([5, 7]);
        expect(saved[1].parentId).toBe(rootId);
        expect((await repo.findCheckListSetDetailById(setId)).userId).toBe(
          "io-test"
        );
        // Reuse an existing item primary key to force a failure after set/doc creation.
        const failedId = ulid();
        await expect(
          repo.storeImportedCheckListSet({
            checkListSet: {
              ...set,
              id: failedId,
              documents: [{ ...set.documents[0], id: ulid() }],
            },
            ownerUserId: "io-test",
            items: [{ ...items[0], setId: failedId }],
          })
        ).rejects.toThrow();
        expect(
          await client.checkListSet.findUnique({ where: { id: failedId } })
        ).toBeNull();
        expect(
          await client.checkListDocument.count({
            where: { checkListSetId: failedId },
          })
        ).toBe(0);
      } finally {
        await repo.deleteCheckListSetById({ checkListSetId: setId });
        await client.$disconnect();
      }
    });
  }
);
