import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import {
  checkAndNormalizeChecklistWorksheet,
  type ChecklistImportCheckResult,
} from "../checklist-import-check";

// ヘルパー: 新規ワークブック/ワークシートを作成
const makeSheet = (name = "Data") => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(name);
  return { wb, ws };
};

describe("checkAndNormalizeChecklistWorksheet", () => {
  it("必須カラム「名前」が無い場合は ERROR(MISSING_REQUIRED_COLUMNS)", async () => {
    const { wb, ws } = makeSheet();
    // ヘッダ: 項番のみ、名前なし
    ws.addRow(["項番L1", "説明"]);
    // データ
    ws.addRow([1, "desc"]);

    const result = await checkAndNormalizeChecklistWorksheet(ws, {
      workbook: wb,
    });

    expect(result.status).toBe("error");
    expect(
      result.issues.some((i) => i.code === "MISSING_REQUIRED_COLUMNS")
    ).toBe(true);
  });

  it("チェック項目が無い場合は ERROR(EMPTY_CHECK_ITEMS)", async () => {
    const { wb, ws } = makeSheet();
    // ヘッダはあるがデータ行なし
    ws.addRow(["項番L1", "名前", "説明"]);

    const result = await checkAndNormalizeChecklistWorksheet(ws, {
      workbook: wb,
    });

    expect(result.status).toBe("error");
    expect(result.issues.some((i) => i.code === "EMPTY_CHECK_ITEMS")).toBe(
      true
    );
  });

  it("ヘッダのカラム欠落（例: L2欠落しL3あり）は WARN(HEADER_PACKED) として左詰め正規化", async () => {
    const { wb, ws } = makeSheet();
    // ⑤カラムに抜け: L1, L3, 名前, 説明
    ws.addRow(["項番L1", "項番L3", "名前", "説明"]);
    // データ例
    ws.addRow([1, "", "testA", "descA"]);
    ws.addRow([1, 2, "testB", "descB"]);

    const result = (await checkAndNormalizeChecklistWorksheet(ws, {
      workbook: wb,
    })) as ChecklistImportCheckResult;

    expect(["ok", "fixable"]).toContain(result.status);
    expect(result.issues.some((i) => i.code === "HEADER_PACKED")).toBe(true);

    // 正規化ヘッダは連番になる
    expect(result.normalizedHeader.slice(0, 2)).toEqual(["項番L1", "項番L2"]);
    expect(result.normalizedHeader[result.normalizedHeader.length - 2]).toBe(
      "名前"
    );
    expect(result.normalizedHeader[result.normalizedHeader.length - 1]).toBe(
      "説明"
    );

    // 正規化行の number 配列長はヘッダの最大深さに一致
    const maxDepth = result.normalizedHeader.filter((h) =>
      h.startsWith("項番L")
    ).length;
    for (const r of result.normalizedRows) {
      expect(r.numbering.length).toBe(maxDepth);
    }
  });

  it("行単位で項番が無い場合は WARN(NO_NUMBERING_ASSIGNED) として最上位レベルに採番", async () => {
    const { wb, ws } = makeSheet();
    ws.addRow(["項番L1", "項番L2", "名前", "説明"]);
    ws.addRow(["", "", "row1", "desc1"]); // 項番空

    const result = await checkAndNormalizeChecklistWorksheet(ws, {
      workbook: wb,
    });

    expect(["ok", "fixable"]).toContain(result.status);
    expect(result.issues.some((i) => i.code === "NO_NUMBERING_ASSIGNED")).toBe(
      true
    );

    // 正規化結果: 最上位の採番が付与される（例: [1, ""]）
    const row = result.normalizedRows[0];
    expect(row.name).toBe("row1");
    // 最初のレベルは 1 になる、2段目は "" 埋め
    expect(row.numbering[0]).toBe(1);
  });

  it("親が存在しない深さに入ろうとする場合は WARN(PROMOTED_LEVEL)", async () => {
    const { wb, ws } = makeSheet();
    ws.addRow(["項番L1", "項番L2", "項番L3", "名前", "説明"]);
    // いきなりL3のみ指定するようなケースを作る: [ "", "", 1 ]
    // ExcelJSでは空セルは undefined→"" と扱われるため、数値の配置で意図する例を表現
    ws.addRow(["", "", 1, "deep", "x"]);

    const result = await checkAndNormalizeChecklistWorksheet(ws, {
      workbook: wb,
    });

    expect(["ok", "fixable"]).toContain(result.status);
    expect(result.issues.some((i) => i.code === "PROMOTED_LEVEL")).toBe(true);
  });
});
