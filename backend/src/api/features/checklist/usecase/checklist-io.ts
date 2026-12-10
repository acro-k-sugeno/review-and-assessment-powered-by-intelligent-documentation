import ExcelJS from "exceljs";
import { CHECK_LIST_STATUS } from "../domain/model/checklist";
import {
  CheckRepository,
  makePrismaCheckRepository,
} from "../domain/repository";
import { ulid } from "ulid";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { Readable } from "stream";
import { checkAndNormalizeChecklistWorksheet } from "./checklist-import-check";
import {
  assertHasOwnerAccessOrThrow,
  RequestUser,
} from "../../../core/middleware/authorization";
import { ValidationError } from "../../../core/errors/application-errors";
import {
  getS3Client,
  getPresignedUrl,
  getDownloadPresignedUrl,
} from "../../../core/s3";
import { monotonicFactory } from "ulid";

export const exportCheckList = async (params: {
  setId: string;
  user: RequestUser;
  deps?: {
    repo?: CheckRepository;
    s3Client?: S3Client;
  };
}): Promise<{ fileKey: string; fileName: string }> => {
  const repo = params.deps?.repo || (await makePrismaCheckRepository());
  const s3Client = params.deps?.s3Client || getS3Client();

  // 1. チェックリストセットの詳細情報取得
  const checkListSetDetail = await repo.findCheckListSetDetailById(
    params.setId
  );
  assertHasOwnerAccessOrThrow(params.user, checkListSetDetail.userId);

  // 2. チェックリストの全項目を取得（一度すべて取得）
  const allItems = await repo.findCheckListItems(params.setId, undefined, true);

  // 親子関係を表す項目に階層と親子番号を割り当てるためのツリー構築関数
  type CheckListItemWithChildren = (typeof allItems)[number] & {
    children: CheckListItemWithChildren[];
    referencePage?: number;
  };

  // MapでIDから要素参照を作成
  const itemMap = new Map<string, CheckListItemWithChildren>();
  for (const item of allItems) {
    itemMap.set(item.id, { ...item, children: [] });
  }

  // ツリーのルートリストを作成（親IDがnullまたは空文字のもの）
  const rootItems: CheckListItemWithChildren[] = [];
  for (const item of itemMap.values()) {
    if (!item.parentId) {
      rootItems.push(item);
    } else {
      const parent = itemMap.get(item.parentId);
      if (parent) {
        parent.children.push(item);
      } else {
        // 親が見つからなければルート扱い
        rootItems.push(item);
      }
    }
  }

  // Excelワークブック/シート作成
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Checklist Export");

  // 最大深度を特定するためのヘルパー関数
  const getMaxDepth = (
    items: CheckListItemWithChildren[],
    depth = 1
  ): number => {
    let max = depth;
    for (const item of items) {
      if (item.children.length > 0) {
        max = Math.max(max, getMaxDepth(item.children, depth + 1));
      }
    }
    return max;
  };

  const maxDepth = getMaxDepth(rootItems);

  // ヘッダー行を定義 (項番L1〜LmaxDepth + 名前,説明)
  const columns: { header: string; key: string; width: number }[] = [];
  for (let i = 1; i <= maxDepth; i++) {
    columns.push({
      header: `項番L${i}`,
      key: `numL${i}`,
      width: 10,
    });
  }
  columns.push({ header: "名前", key: "name", width: 50 });
  columns.push({ header: "説明", key: "description", width: 70 });
  columns.push({ header: "参照ページ", key: "referencePage", width: 15 });
  sheet.columns = columns;

  // 項番振りながらツリーを深さ優先で行単位に展開する関数
  type RowData = {
    [key: string]: number | string | undefined;
  };

  const rows: RowData[] = [];

  // 再帰的に走査、項番を付与
  const traverse = (
    items: CheckListItemWithChildren[],
    depth: number,
    prefix: number[]
  ) => {
    let count = 0;
    for (const item of items) {
      count++;
      const row: RowData = {};
      // 項番列のセット
      for (let i = 0; i < maxDepth; i++) {
        row[`numL${i + 1}`] = prefix[i] ?? "";
      }
      row[`numL${depth}`] = count;

      row["name"] = item.name;
      row["description"] = item.description ?? "";

      // 参照ページ: 設定がない場合は空セル
      row["referencePage"] =
        typeof item.referencePage === "number" && item.referencePage > 0
          ? Number(item.referencePage)
          : "";
      rows.push(row);

      if (item.children.length > 0) {
        traverse(item.children, depth + 1, [
          ...prefix.slice(0, depth - 1),
          count,
        ]);
      }
    }
  };

  traverse(rootItems, 1, []);

  // 行をシートに書き込み
  for (const r of rows) {
    sheet.addRow(r);
  }

  // バッファに変換しFileオブジェクトとして返却
  const bufferData = await workbook.xlsx.writeBuffer();
  const buffer = Buffer.from(bufferData);

  // S3バケット名取得（環境変数から）
  const bucketName = process.env.DOCUMENT_BUCKET;
  if (!bucketName) {
    throw new Error("DOCUMENT_BUCKET environment variable is not set");
  }

  // ファイルキー: checklist/excel/export/{ulid}/filename.xlsx
  const uniqueId = ulid();
  const fileName = `${checkListSetDetail.name}_エクスポート.xlsx`;
  const fileKey = `checklist/excel/export/${uniqueId}/${fileName}`;

  // S3アップロードコマンド作成
  const putCommand = new PutObjectCommand({
    Bucket: bucketName,
    Key: fileKey,
    Body: buffer,
    ContentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  // アップロード実行
  await s3Client.send(putCommand);

  return { fileKey, fileName };
};

type ItemNode = {
  id: string;
  name: string;
  description: string;
  parentId?: string;
  numbering: (number | "")[];
  referencePage?: number;
};

/**
 * Excelワークシートからチェックリストの親子関係を含む項目群を抽出する
 * @param worksheet - ExcelJS.Worksheet インスタンス
 * @returns ItemNodeの配列（親子関係構築済み）
 */
export async function extractChecklistItemsFromWorksheet(
  worksheet: ExcelJS.Worksheet
): Promise<ItemNode[]> {
  const columnIndexes = parseHeaderRow(worksheet.getRow(1));
  const dataRows = extractDataRows(worksheet, columnIndexes);
  await assignIdsSequentially(dataRows);
  return buildItemTree(dataRows);
}

// ヘッダー解析
function parseHeaderRow(headerRow: ExcelJS.Row): Record<string, number> {
  const columnIndexes: Record<string, number> = {};
  headerRow.eachCell((cell, colNumber) => {
    const val = cell.value?.toString() ?? "";
    columnIndexes[val] = colNumber;
  });
  return columnIndexes;
}

// データ行抽出
type ExcelRowData = {
  numbering: (number | "")[];
  name: string;
  description: string;
  originalOrder: number;
  id?: string;
  referencePage?: number;
};

function extractDataRows(
  worksheet: ExcelJS.Worksheet,
  columnIndexes: Record<string, number>
): ExcelRowData[] {
  const dataRows: ExcelRowData[] = [];
  const lastRow = worksheet.lastRow?.number || 1;

  for (let rowNumber = 2; rowNumber <= lastRow; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    if (!row || row.cellCount === 0) continue;

    const numbering: (number | "")[] = [];
    let idx = 1;
    let key = `項番L${idx}`;
    while (key in columnIndexes) {
      const colIndex = columnIndexes[key];
      if (!colIndex) break;
      const cell = row.getCell(colIndex);
      numbering.push(typeof cell.value === "number" ? cell.value : "");
      idx++;
      key = `項番L${idx}`;
    }

    const nameColIndex = columnIndexes["名前"];
    if (!nameColIndex) continue;
    const nameVal = row.getCell(nameColIndex).value;
    if (!nameVal) continue;

    const descColIndex = columnIndexes["説明"];
    const refColIndex = columnIndexes["参照ページ"];

    // 説明
    const description = descColIndex
      ? (row.getCell(descColIndex).value?.toString() ?? "")
      : "";

    // 参照ページ（正の整数のみ）
    let referencePage: number | undefined = undefined;
    if (refColIndex) {
      const v = row.getCell(refColIndex).value;
      if (typeof v === "number" && Number.isFinite(v)) {
        const n = Math.trunc(v);
        referencePage = n > 0 ? n : undefined;
      } else if (typeof v === "string") {
        const trimmed = v.trim();
        if (trimmed !== "") {
          const n = Math.trunc(Number(trimmed));
          referencePage = Number.isFinite(n) && n > 0 ? n : undefined;
        }
      }
    }

    dataRows.push({
      numbering,
      name: nameVal.toString(),
      description,
      originalOrder: rowNumber,
      referencePage,
    });
  }

  return dataRows.sort((a, b) => a.originalOrder - b.originalOrder);
}

// ID付与
async function assignIdsSequentially(dataRows: ExcelRowData[]): Promise<void> {
  const nextId = monotonicFactory();
  for (const row of dataRows) row.id = nextId();
}

// キー生成・階層判定
function makeKey(nums: (number | "")[], level: number): string {
  return nums
    .slice(0, level)
    .map((n) => (n === "" ? "_" : String(n)))
    .join("-");
}

function getCurrentLevel(nums: (number | "")[]): number {
  for (let i = 0; i < nums.length; i++) {
    if (nums[i] === "") return i;
  }
  return nums.length;
}

// ツリー構築
function buildItemTree(dataRows: ExcelRowData[]): ItemNode[] {
  const nodeMap = new Map<string, ItemNode>();
  const rootNodes: ItemNode[] = [];
  const pendingChildren: { node: ItemNode; parentKey: string }[] = [];

  for (const rowData of dataRows) {
    const currentLevel = getCurrentLevel(rowData.numbering);
    const parentKey =
      currentLevel > 1 ? makeKey(rowData.numbering, currentLevel - 1) : "";
    const parentNode = parentKey ? nodeMap.get(parentKey) : undefined;

    const newNode: ItemNode = {
      id: rowData.id!,
      name: rowData.name,
      description: rowData.description,
      parentId: parentNode?.id,
      numbering: rowData.numbering,
      referencePage: rowData.referencePage,
    };

    const currentKey = makeKey(rowData.numbering, currentLevel);
    nodeMap.set(currentKey, newNode);

    if (parentNode) {
      // 親あり
    } else if (parentKey) {
      // 親まだない
      pendingChildren.push({ node: newNode, parentKey });
    } else {
      rootNodes.push(newNode);
    }
  }

  for (const { node, parentKey } of pendingChildren) {
    const pNode = nodeMap.get(parentKey);
    if (pNode) node.parentId = pNode.id;
    else rootNodes.push(node);
  }

  return orderNodes(rootNodes, nodeMap);
}

// 並び替え
function orderNodes(
  rootNodes: ItemNode[],
  nodeMap: Map<string, ItemNode>
): ItemNode[] {
  const sortByNumberingStrict = (a: ItemNode, b: ItemNode) => {
    const maxLen = Math.max(a.numbering.length, b.numbering.length);
    for (let i = 0; i < maxLen; i++) {
      const na = a.numbering[i];
      const nb = b.numbering[i];
      if (na !== nb) {
        if (na === "") return 1;
        if (nb === "") return -1;
        return (na as number) - (nb as number);
      }
    }
    return 0;
  };

  const orderedNodes: ItemNode[] = [];
  const childrenMap = new Map<string, ItemNode[]>();

  for (const node of nodeMap.values()) {
    if (node.parentId) {
      if (!childrenMap.has(node.parentId)) childrenMap.set(node.parentId, []);
      childrenMap.get(node.parentId)!.push(node);
    }
  }

  const traverse = (node: ItemNode) => {
    orderedNodes.push(node);
    const children = childrenMap.get(node.id) || [];
    children.sort(sortByNumberingStrict).forEach(traverse);
  };

  rootNodes.sort(sortByNumberingStrict).forEach(traverse);
  return orderedNodes;
}

export const importCheckList = async (params: {
  setId: string;
  checkListFileKey: string;
  user: RequestUser;
  deps?: {
    repo?: CheckRepository;
    s3Client?: S3Client;
  };
}): Promise<{ setId: string }> => {
  const repo = params.deps?.repo || (await makePrismaCheckRepository());
  const s3Client = params.deps?.s3Client || getS3Client();

  const bucketName = process.env.DOCUMENT_BUCKET;
  if (!bucketName) {
    throw new ValidationError(
      "DOCUMENT_BUCKET environment variable is not set"
    );
  }

  const sourceCheckListSet = await repo.findCheckListSetDetailById(
    params.setId
  );
  assertHasOwnerAccessOrThrow(params.user, sourceCheckListSet.userId);
  if (!params.checkListFileKey?.startsWith(importPrefix(params.user.userId))) {
    throw new ValidationError("Invalid checklist import key");
  }
  const itemNodes = await readChecklistItems(params.checkListFileKey, s3Client);

  const baseName = sourceCheckListSet.name.replace(/\(1\.\d+\)$/, "");
  let maxRevision = -1;
  let page = 1;
  let totalPages = 1;
  do {
    const sets = await repo.findAllCheckListSets({
      page,
      limit: 100,
      ownerUserId: params.user.userId,
    });
    for (const set of sets.items) {
      if (!set.name.startsWith(baseName)) continue;
      const match = /^\(1\.(\d+)\)$/.exec(set.name.slice(baseName.length));
      if (match) maxRevision = Math.max(maxRevision, Number(match[1]));
    }
    totalPages = sets.totalPages;
    page++;
  } while (page <= totalPages);
  const newSetId = ulid();
  await repo.storeImportedCheckListSet({
    checkListSet: {
      id: newSetId,
      name: baseName + "(1." + (maxRevision + 1) + ")",
      description: sourceCheckListSet.description,
      createdAt: new Date(),
      documents: sourceCheckListSet.documents.map((doc) => ({
        ...doc,
        id: ulid(),
        status: CHECK_LIST_STATUS.COMPLETED,
      })),
    },
    ownerUserId: params.user.userId,
    items: itemNodes.map((item) => ({ ...item, setId: newSetId })),
  });
  return { setId: newSetId };
};

export const CHECKLIST_EXCEL_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const importPrefix = (userId: string) =>
  "checklist/excel/import/" + encodeURIComponent(userId) + "/";
export async function getChecklistImportUrl(params: {
  filename: string;
  user: RequestUser;
}): Promise<{ key: string; url: string }> {
  if (!params.filename || !params.filename.toLowerCase().endsWith(".xlsx"))
    throw new ValidationError("Excel (.xlsx) file required");
  const bucket = process.env.DOCUMENT_BUCKET;
  if (!bucket) throw new Error("DOCUMENT_BUCKET is not set");
  const key =
    importPrefix(params.user.userId) +
    ulid() +
    "/" +
    encodeURIComponent(params.filename);
  return {
    key,
    url: await getPresignedUrl(bucket, key, CHECKLIST_EXCEL_CONTENT_TYPE),
  };
}
export async function exportChecklistDownload(params: {
  setId: string;
  user: RequestUser;
}): Promise<{ exportedKey: string; fileName: string; url: string }> {
  const { fileKey, fileName } = await exportCheckList(params);
  return {
    exportedKey: fileKey,
    fileName,
    url: await getDownloadPresignedUrl(process.env.DOCUMENT_BUCKET!, fileKey),
  };
}

async function readChecklistItems(
  checkListFileKey: string,
  s3Client: S3Client
): Promise<ItemNode[]> {
  const bucketName = process.env.DOCUMENT_BUCKET;
  if (!bucketName) throw new Error("DOCUMENT_BUCKET is not set");
  // 1. S3からExcelファイルを取得
  const getObjectCommand = new GetObjectCommand({
    Bucket: bucketName,
    Key: checkListFileKey,
  });
  const response = await s3Client.send(getObjectCommand);

  if (!response.Body) {
    throw new ValidationError(
      "S3からファイルを取得できませんでした。Import した Excel ファイルを見直してください。"
    );
  }

  // 3. ExcelJSでバッファを読み込む
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.read(response.Body as Readable);
  } catch {
    // ③Excelが読み込めない場合
    throw new ValidationError(
      "Excelファイルを読み込めませんでした。Import した Excel ファイルを見直してください。"
    );
  }

  if (!workbook.worksheets || workbook.worksheets.length === 0) {
    const errMsg =
      "Excelファイルにワークシートが存在しません。Import した Excel ファイルを見直してください。";
    throw new ValidationError(errMsg);
  }

  // 4. 先頭シート取得
  const worksheet = workbook.worksheets[0];

  // 4.5 仕様に基づく検査・正規化（準正常系の自動補正／異常系の検出）
  const checkResult = await checkAndNormalizeChecklistWorksheet(worksheet, {
    workbook,
  });

  if (checkResult.status === "error") {
    // 異常系(インポート不可)に該当するため中断
    const messages = checkResult.issues
      .filter((i) => i.level === "ERROR")
      .map((i) => i.message)
      .join("\n");
    throw new ValidationError(
      messages ||
        "インポートできないデータが含まれています。Excelファイルを見直してください。"
    );
  }

  // 正規化済みのワークシートを作成し、既存の抽出ロジックへ接続
  const normalizedWb = new ExcelJS.Workbook();
  const normalizedWs = normalizedWb.addWorksheet("Normalized Import");

  // 元ワークシートから「参照ページ」列の位置を特定し、行番号ごとの値を取得
  let refPageCol = 0;
  const headerRow = worksheet.getRow(1);
  headerRow.eachCell((cell, colNumber) => {
    const raw = cell.value?.toString()?.trim() ?? "";
    if (raw === "参照ページ") {
      refPageCol = colNumber;
    }
  });
  const refPageByOriginalOrder = new Map<number, number | undefined>();
  const lastRowNumForRef = worksheet.lastRow?.number || 1;
  if (refPageCol > 0) {
    for (let rowNumber = 2; rowNumber <= lastRowNumForRef; rowNumber++) {
      const cellVal = worksheet.getRow(rowNumber).getCell(refPageCol).value;
      let page: number | undefined;
      if (typeof cellVal === "number" && Number.isFinite(cellVal)) {
        const n = Math.trunc(cellVal);
        page = n > 0 ? n : undefined;
      } else if (typeof cellVal === "string") {
        const trimmed = cellVal.trim();
        if (trimmed !== "") {
          const n = Math.trunc(Number(trimmed));
          page = Number.isFinite(n) && n > 0 ? n : undefined;
        }
      }
      refPageByOriginalOrder.set(rowNumber, page);
    }
  }

  // ヘッダー行（「参照ページ」を追加）
  const headerWithRef = [...checkResult.normalizedHeader, "参照ページ"];
  normalizedWs.addRow(headerWithRef);

  // データ行（numbering は空欄は ""、数値は number として設定）
  for (const r of checkResult.normalizedRows) {
    const row: (number | string)[] = [];
    for (const n of r.numbering) {
      row.push(n === "" ? "" : Number(n));
    }
    row.push(r.name);
    row.push(r.description ?? "");
    const refPage = refPageByOriginalOrder.get(r.originalOrder);
    row.push(typeof refPage === "number" ? refPage : "");
    normalizedWs.addRow(row);
  }

  // 5~7. 親子関係含むチェックリスト項目抽出処理を切り出した関数に委譲
  return extractChecklistItemsFromWorksheet(normalizedWs);
}
export async function createCheckListFromExcel(params: {
  name: string;
  description?: string;
  filename: string;
  checkListFileKey: string;
  user: RequestUser;
  deps?: { repo?: CheckRepository; s3Client?: S3Client };
}): Promise<{ setId: string }> {
  if (!params.name?.trim() || params.name.length > 255)
    throw new ValidationError(
      "Checklist name is required (max 255 characters)"
    );
  if (
    !params.filename?.toLowerCase().endsWith(".xlsx") ||
    !params.checkListFileKey?.startsWith(importPrefix(params.user.userId))
  )
    throw new ValidationError("Invalid checklist Excel file");
  const repo = params.deps?.repo || (await makePrismaCheckRepository());
  const items = await readChecklistItems(
    params.checkListFileKey,
    params.deps?.s3Client || getS3Client()
  );
  const setId = ulid();
  await repo.storeImportedCheckListSet({
    checkListSet: {
      id: setId,
      name: params.name,
      description: params.description ?? "",
      createdAt: new Date(),
      documents: [
        {
          id: ulid(),
          filename: params.filename,
          s3Key: params.checkListFileKey,
          fileType: "application/xlsx",
          uploadDate: new Date(),
          status: CHECK_LIST_STATUS.COMPLETED,
        },
      ],
    },
    ownerUserId: params.user.userId,
    items: items.map((item) => ({ ...item, setId })),
  });
  return { setId };
}
