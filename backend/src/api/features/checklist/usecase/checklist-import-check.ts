import ExcelJS from "exceljs";

/**
 * インポート検査で検出する問題の型
 */
export type ChecklistImportIssue = {
  level: "WARN" | "ERROR";
  code:
    | "MISSING_REQUIRED_COLUMNS"
    | "EMPTY_CHECK_ITEMS"
    | "UNREADABLE_EXCEL"
    | "HEADER_PACKED"
    | "PROMOTED_LEVEL"
    | "RENUMBERED_SIBLINGS"
    | "PACKED_ROW_NUMBERING"
    | "NO_NUMBERING_ASSIGNED";
  message: string;
  row?: number;
  detail?: unknown;
};

/**
 * インポート検査の結果
 */
export type ChecklistImportCheckResult = {
  status: "ok" | "fixable" | "error";
  issues: ChecklistImportIssue[];
  normalizedHeader: string[]; // 例: ["項番L1","項番L2",...,"名前","説明"]
  normalizedRows: Array<{
    numbering: (number | "")[];
    name: string;
    description: string;
    originalOrder: number;
  }>;
};

type NumberingCol = { level: number; col: number };

/**
 * Excel ワークシートの内容を検査し、準正常系は警告とともに「正規化後の採番」を返す。
 * 異常系は ERROR を返し、status === 'error' となる。
 *
 * 注意:
 * - 既存の import/extract 関数には手を入れないため、この関数はチェック専用。
 * - 呼び出し側で status を見てエラーハンドリング/確認ダイアログ/強制インポート等の判断を行う。
 */
export async function checkAndNormalizeChecklistWorksheet(
  worksheet: ExcelJS.Worksheet,
  _opts?: { workbook?: ExcelJS.Workbook }
): Promise<ChecklistImportCheckResult> {
  const issues: ChecklistImportIssue[] = [];
  const normalizedRows: ChecklistRow[] = [];

  // 1) ヘッダ解析
  const headerRow = worksheet.getRow(1);
  if (!headerRow || headerRow.cellCount === 0) {
    // 「チェック項目がない」に該当させる
    issues.push({
      level: "ERROR",
      code: "EMPTY_CHECK_ITEMS",
      message:
        "チェック項目の行が見つかりません。Excelファイルの内容を確認してください。",
    });
    const result = makeResult([], [], issues);
    result.status = "error";
    return result;
  }

  const numberingCols: NumberingCol[] = [];
  let nameCol = 0;
  let descCol = 0;

  headerRow.eachCell((cell, colNumber) => {
    const raw = (cell.value?.toString() ?? "").trim();
    if (!raw) return;
    const m = /^項番L(\d+)$/.exec(raw);
    if (m) {
      const level = parseInt(m[1], 10);
      if (!Number.isNaN(level) && level > 0) {
        numberingCols.push({ level, col: colNumber });
      }
      return;
    }
    if (raw === "名前") {
      nameCol = colNumber;
      return;
    }
    if (raw === "説明") {
      descCol = colNumber;
      return;
    }
  });

  if (!nameCol) {
    issues.push({
      level: "ERROR",
      code: "MISSING_REQUIRED_COLUMNS",
      message:
        "必須カラム（名前）が見つかりません。Excelファイルのヘッダーを確認してください。",
    });
    const result = makeResult([], [], issues);
    result.status = "error";
    return result;
  }

  // レベル昇順で並べ替え
  numberingCols.sort((a, b) => a.level - b.level);

  // 2) ヘッダの欠落レベルを検出（例: L2 が無く L3 がある）
  const presentLevels = numberingCols.map((c) => c.level);
  const expectedContinuousLevels = makeContinuousLevels(presentLevels);
  const headerPacked = !arraysEqual(presentLevels, expectedContinuousLevels);
  if (headerPacked && numberingCols.length > 0) {
    issues.push({
      level: "WARN",
      code: "HEADER_PACKED",
      message: "欠落している項番列があるため、項番を左詰めで補正しました。",
      detail: { presentLevels, normalizedLevels: expectedContinuousLevels },
    });
  }

  // レベルマッピング（例: 実レベル [1,3] -> 正規化レベル [1,2]）
  const levelMap = new Map<number, number>();
  for (let i = 0; i < presentLevels.length; i++) {
    const original = presentLevels[i];
    const normalized = i + 1;
    levelMap.set(original, normalized);
  }

  // 3) データ抽出（2行目以降で「名前」がある行のみ）
  const lastRowNum = worksheet.lastRow?.number || 1;
  const rawRows: ExtractedRow[] = [];
  for (let rowNumber = 2; rowNumber <= lastRowNum; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    if (!row) continue;

    const nameVal = row.getCell(nameCol).value;
    if (!nameVal) continue;
    const name = nameVal.toString();

    const description = descCol
      ? (row.getCell(descCol).value?.toString() ?? "")
      : "";

    // 現存ヘッダ上の「項番Lx」から値を収集し、正規化レベル順に左詰め
    const collected: (number | "")[] = [];
    for (const nc of numberingCols) {
      const cell = row.getCell(nc.col);
      const parsed = parseNumberCell(cell.value);
      collected.push(parsed);
    }

    // 行単位の左詰め（[1,"",2] -> [1,2]）
    const rowPacked = packRowNumbers(collected);
    const packedChanged = !arraysEqual(collected, rowPacked);

    rawRows.push({
      originalOrder: rowNumber,
      name,
      description,
      originalNumbers: collected,
      packedNumbers: rowPacked,
      packedChanged,
    });
  }

  if (rawRows.length === 0) {
    issues.push({
      level: "ERROR",
      code: "EMPTY_CHECK_ITEMS",
      message:
        "チェック項目の行が見つかりません。Excelファイルの内容を確認してください。",
    });
    const result = makeResult([], [], issues);
    result.status = "error";
    return result;
  }

  // 4) ストリーム走査で完全再採番（兄弟順は出現順で 1..n）
  //    親が存在しない階層は繰り上げる（PROMOTED_LEVEL）
  const counters: number[] = []; // 現在の採番カウンタ（深さごと）
  let maxDepth = 0;

  for (const r of rawRows) {
    // 先頭が空で深いレベルから開始している場合を検出し、繰り上げ警告（PROMOTED_LEVEL）を追加
    const firstNonEmptyIndex = r.originalNumbers.findIndex((n) => n !== "");
    if (firstNonEmptyIndex > 0) {
      issues.push({
        level: "WARN",
        code: "PROMOTED_LEVEL",
        message: "親が存在しないため、階層を繰り上げました。",
        row: r.originalOrder,
        detail: {
          from: firstNonEmptyIndex + 1,
          reason: "leading-empty-levels",
        },
      });
    }
    // 希望深さ（packed の非空数）。すべて空の場合は 1 を割り当て
    let desiredDepth = r.packedNumbers.filter((n) => n !== "").length;
    if (desiredDepth === 0) {
      desiredDepth = 1;
      issues.push({
        level: "WARN",
        code: "NO_NUMBERING_ASSIGNED",
        message: "項番がないため、最上位レベルとして作成しました。",
        row: r.originalOrder,
      });
    }

    // 親がいない階層に入ろうとしている場合は繰り上げ
    if (desiredDepth > counters.length + 1) {
      issues.push({
        level: "WARN",
        code: "PROMOTED_LEVEL",
        message: "親が存在しないため、階層を繰り上げました。",
        row: r.originalOrder,
        detail: { from: desiredDepth, to: counters.length + 1 },
      });
      desiredDepth = counters.length + 1;
    }

    // counters を desiredDepth に合わせて更新し、今回の行の採番を決定
    let normalizedNumbers: number[] = [];
    if (counters.length === 0) {
      // 初回行
      if (desiredDepth !== 1) {
        issues.push({
          level: "WARN",
          code: "PROMOTED_LEVEL",
          message: "親が存在しないため、階層を繰り上げました。",
          row: r.originalOrder,
          detail: { from: desiredDepth, to: 1 },
        });
        desiredDepth = 1;
      }
      counters.push(1);
      normalizedNumbers = [1];
    } else {
      if (desiredDepth <= counters.length) {
        // 同階層 or 上位に戻る
        // まず desiredDepth にトリム
        while (counters.length > desiredDepth) {
          counters.pop();
        }
        // 同階層でインクリメント
        counters[counters.length - 1] =
          (counters[counters.length - 1] ?? 0) + 1;
      } else if (desiredDepth === counters.length + 1) {
        // 一段深く入る
        counters.push(1);
      }
      normalizedNumbers = counters.slice();
    }

    maxDepth = Math.max(maxDepth, normalizedNumbers.length);

    // 行単位の左詰めや再採番の差異を警告として反映
    if (r.packedChanged) {
      issues.push({
        level: "WARN",
        code: "PACKED_ROW_NUMBERING",
        message: "行内の項番の欠落を補正しました。",
        row: r.originalOrder,
      });
    }
    // 元の数値（packed 版）と normalized の比較
    const packedNumsOnly = r.packedNumbers.filter((n) => n !== "") as number[];
    if (!arraysEqual(packedNumsOnly, normalizedNumbers)) {
      issues.push({
        level: "WARN",
        code: "RENUMBERED_SIBLINGS",
        message: "同一親配下の採番順を上から順に振り直しました。",
        row: r.originalOrder,
        detail: { from: packedNumsOnly, to: normalizedNumbers },
      });
    }

    normalizedRows.push({
      numbering: normalizedNumbers,
      name: r.name,
      description: r.description,
      originalOrder: r.originalOrder,
    });
  }

  // 5) normalizedHeader の構築（最大深さに合わせて L1..Lmax を作成）
  const numberingHeaders: string[] = [];
  for (let i = 1; i <= maxDepth; i++) {
    numberingHeaders.push(`項番L${i}`);
  }
  const normalizedHeader = [...numberingHeaders, "名前", "説明"];

  // 6) 出力整形：numbering 配列は Lmax 長に揃え、末尾を "" で埋める
  const finalizedRows = normalizedRows.map((r) => {
    const nums = Array.from({ length: maxDepth }, (_, i) =>
      i < r.numbering.length ? r.numbering[i] : ""
    );
    return {
      numbering: nums,
      name: r.name,
      description: r.description,
      originalOrder: r.originalOrder,
    };
  });

  // 7) ステータス決定
  const hasError = issues.some((i) => i.level === "ERROR");
  const hasWarn = issues.some((i) => i.level === "WARN");

  const result: ChecklistImportCheckResult = {
    status: hasError ? "error" : hasWarn ? "fixable" : "ok",
    issues,
    normalizedHeader,
    normalizedRows: finalizedRows,
  };

  return result;
}

/* 内部ユーティリティ */

type ChecklistRow = {
  numbering: number[];
  name: string;
  description: string;
  originalOrder: number;
};

type ExtractedRow = {
  originalOrder: number;
  name: string;
  description: string;
  originalNumbers: (number | "")[];
  packedNumbers: (number | "")[];
  packedChanged: boolean;
};

function makeResult(
  headerNumbering: string[],
  rows: ChecklistRow[],
  issues: ChecklistImportIssue[]
): ChecklistImportCheckResult {
  const normalizedHeader = [...headerNumbering, "名前", "説明"];
  const normalizedRows = rows.map((r) => ({
    numbering: r.numbering,
    name: r.name,
    description: r.description,
    originalOrder: r.originalOrder,
  }));
  return {
    status: "ok",
    issues,
    normalizedHeader,
    normalizedRows,
  };
}

function makeContinuousLevels(levels: number[]): number[] {
  if (levels.length === 0) return [];
  return Array.from({ length: levels.length }, (_, i) => i + 1);
}

function arraysEqual<T>(a: T[], b: T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// セル値を数値 or "" に正規化（"3" -> 3、 "3.0" -> 3、その他は ""）
function parseNumberCell(val: ExcelJS.CellValue): number | "" {
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.trunc(val);
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "") return "";
    // 数字として解釈可能なら整数化
    const n = Number(trimmed);
    if (Number.isFinite(n)) {
      return Math.trunc(n);
    }
  }
  return "";
}

// 行内の欠落を左詰め ([1,"",2,""] -> [1,2])
function packRowNumbers(numbers: (number | "")[]): (number | "")[] {
  const packed = numbers.filter((n) => n !== "") as number[];
  return packed;
}
