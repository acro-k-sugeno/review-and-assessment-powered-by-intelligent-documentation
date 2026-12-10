import { describe, it, expect, vi, beforeEach } from "vitest";
import ExcelJS from "exceljs";
import { Readable } from "node:stream";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import {
  createCheckListFromExcel,
  exportCheckList,
  importCheckList,
  getChecklistImportUrl,
} from "../checklist-io";
import { CheckRepository } from "../../domain/repository";
import { CHECK_LIST_STATUS } from "../../domain/model/checklist";
const user = { userId: "user-1", isAdmin: false };
const source = {
  id: "source",
  name: "チェック[試験](1.0)",
  description: "説明",
  userId: user.userId,
  documents: [
    {
      id: "doc",
      filename: "rules.pdf",
      s3Key: "rules.pdf",
      fileType: "pdf",
      uploadDate: new Date(),
      status: CHECK_LIST_STATUS.COMPLETED,
    },
  ],
  processingStatus: CHECK_LIST_STATUS.COMPLETED,
  isEditable: true,
  hasError: false,
};
function repository() {
  return {
    findCheckListSetDetailById: vi.fn().mockResolvedValue(source),
    findCheckListItems: vi.fn().mockResolvedValue([]),
    findAllCheckListSets: vi
      .fn()
      .mockResolvedValue({ items: [{ name: source.name }], totalPages: 1 }),
    storeImportedCheckListSet: vi.fn().mockResolvedValue(undefined),
  };
}
async function buffer(rows: (string | number)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Checklist Export");
  rows.forEach((row) => ws.addRow(row));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const key = "checklist/excel/import/user-1/upload/test.xlsx";
describe("LITRA compatible checklist Excel IO", () => {
  beforeEach(() => {
    process.env.DOCUMENT_BUCKET = "test-bucket";
  });
  it("exports hierarchy, names, descriptions and reference pages, then imports as a new revision", async () => {
    const repo = repository();
    repo.findCheckListItems.mockResolvedValue([
      {
        id: "parent",
        setId: source.id,
        name: "親",
        description: "親説明",
        referencePage: 3,
      },
      {
        id: "child",
        setId: source.id,
        parentId: "parent",
        name: "子",
        description: "条件",
        referencePage: 7,
      },
    ]);
    let exported: Buffer;
    const send = vi.fn(async (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        exported = command.input.Body as Buffer;
        return {};
      }
      return { Body: Readable.from([exported!]) };
    });
    const deps = {
      repo: repo as unknown as CheckRepository,
      s3Client: { send } as unknown as S3Client,
    };
    const result = await exportCheckList({ setId: source.id, user, deps });
    expect(result.fileName).toBe(source.name + "_エクスポート.xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exported!);
    expect(wb.worksheets[0].getRow(1).values).toEqual([
      ,
      "項番L1",
      "項番L2",
      "名前",
      "説明",
      "参照ページ",
    ]);
    await importCheckList({
      setId: source.id,
      checkListFileKey: key,
      user,
      deps,
    });
    const saved = repo.storeImportedCheckListSet.mock.calls[0][0];
    expect(saved.checkListSet.name).toBe("チェック[試験](1.1)");
    expect(saved.checkListSet.id).not.toBe(source.id);
    expect(saved.ownerUserId).toBe(user.userId);
    expect(
      saved.items.map((i: { name: string; referencePage: number }) => [
        i.name,
        i.referencePage,
      ])
    ).toEqual([
      ["親", 3],
      ["子", 7],
    ]);
    expect(saved.items[1].parentId).toBe(saved.items[0].id);
    expect(saved.items[0].id < saved.items[1].id).toBe(true);
    expect(saved.checkListSet.documents[0].s3Key).toBe(
      source.documents[0].s3Key
    );
    expect(saved.checkListSet.documents[0].id).not.toBe("doc");
  });
  it("normalizes numbering and reference pages with LITRA rules", async () => {
    const data = await buffer([
      ["項番L1", "項番L3", "名前", "参照ページ"],
      [9, "", "親", "5.9"],
      [9, 8, "子", -1],
      ["", "", "別", "abc"],
    ]);
    const repo = repository();
    const send = vi.fn().mockResolvedValue({ Body: Readable.from([data]) });
    await importCheckList({
      setId: source.id,
      checkListFileKey: key,
      user,
      deps: {
        repo: repo as unknown as CheckRepository,
        s3Client: { send } as unknown as S3Client,
      },
    });
    const items = repo.storeImportedCheckListSet.mock.calls[0][0].items;
    expect(
      items.map((i: { referencePage?: number }) => i.referencePage)
    ).toEqual([5, undefined, undefined]);
    expect(items[1].parentId).toBe(items[0].id);
    expect(items[2].parentId).toBeUndefined();
  });
  it.each(["other-user", "invalid-key"])(
    "rejects access before reading S3: %s",
    async (mode) => {
      const repo = repository();
      const send = vi.fn();
      const params = {
        setId: source.id,
        checkListFileKey:
          mode === "invalid-key"
            ? "checklist/excel/import/user-2/file.xlsx"
            : key,
        user:
          mode === "other-user" ? { userId: "user-2", isAdmin: false } : user,
        deps: {
          repo: repo as unknown as CheckRepository,
          s3Client: { send } as unknown as S3Client,
        },
      };
      await expect(importCheckList(params)).rejects.toThrow();
      expect(send).not.toHaveBeenCalled();
      expect(repo.storeImportedCheckListSet).not.toHaveBeenCalled();
      if (mode === "other-user")
        await expect(exportCheckList(params)).rejects.toThrow();
    }
  );
  it.each(["corrupt", "missing-header", "empty"])(
    "rejects invalid Excel without saving: %s",
    async (mode) => {
      const data =
        mode === "corrupt"
          ? Buffer.from("bad")
          : await buffer(mode === "empty" ? [["名前"]] : [["説明"], ["data"]]);
      const repo = repository();
      const send = vi.fn().mockResolvedValue({ Body: Readable.from([data]) });
      await expect(
        importCheckList({
          setId: source.id,
          checkListFileKey: key,
          user,
          deps: {
            repo: repo as unknown as CheckRepository,
            s3Client: { send } as unknown as S3Client,
          },
        })
      ).rejects.toThrow();
      expect(repo.storeImportedCheckListSet).not.toHaveBeenCalled();
    }
  );
  it("rejects non-xlsx upload requests", async () => {
    await expect(
      getChecklistImportUrl({ filename: "bad.pdf", user })
    ).rejects.toThrow();
  });
});

describe("new checklist from LITRA Excel", () => {
  it("creates a named checklist from Excel without a source set", async () => {
    process.env.DOCUMENT_BUCKET = "test-bucket";
    const data = await buffer([
      ["項番L1", "名前", "説明", "参照ページ"],
      [1, "確認項目", "確認条件", 4],
    ]);
    const repo = repository();
    const send = vi.fn().mockResolvedValue({ Body: Readable.from([data]) });
    const result = await createCheckListFromExcel({
      name: "新規チェックリスト",
      description: "説明",
      filename: "checklist.xlsx",
      checkListFileKey: key,
      user,
      deps: {
        repo: repo as unknown as CheckRepository,
        s3Client: { send } as unknown as S3Client,
      },
    });
    const saved = repo.storeImportedCheckListSet.mock.calls[0][0];
    expect(saved.checkListSet.id).toBe(result.setId);
    expect(saved.checkListSet.name).toBe("新規チェックリスト");
    expect(saved.checkListSet.documents[0].fileType).toBe("application/xlsx");
    expect(saved.items[0].referencePage).toBe(4);
    expect(repo.findCheckListSetDetailById).not.toHaveBeenCalled();
  });
});
