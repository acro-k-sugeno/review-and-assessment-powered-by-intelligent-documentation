/**
 * チェックリスト項目関連のルート定義
 */
import { FastifyInstance } from "fastify";
import {
  createChecklistFromExcelHandler,
  exportChecklistHandler,
  importChecklistHandler,
  getChecklistImportUrlHandler,
  createChecklistItemHandler,
  createChecklistSetHandler,
  deleteChecklistDocumentHandler,
  deleteChecklistItemHandler,
  deleteChecklistSetHandler,
  getChecklistItemHandler,
  getChecklistPresignedUrlHandler,
  getChecklistItemsHandler,
  getChecklistSetByIdHandler,
  updateChecklistItemHandler,
  getAllChecklistSetsHandler,
  duplicateChecklistSetHandler,
  detectAmbiguityHandler,
  bulkAssignToolConfigurationHandler,
  getAvailableModelsHandler,
  updateChecklistItemModelHandler,
} from "./handlers";

/**
 * チェックリスト関連のルートを登録
 * @param fastify Fastifyインスタンス
 */
export function registerChecklistRoutes(fastify: FastifyInstance): void {
  fastify.post("/checklist-sets/import", {
    schema: {
      body: {
        type: "object",
        required: ["name", "filename", "checkListFileKey"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 255 },
          description: { type: "string" },
          filename: { type: "string", minLength: 1, maxLength: 255 },
          checkListFileKey: { type: "string", minLength: 1 },
        },
      },
    },
    handler: createChecklistFromExcelHandler,
  });
  fastify.get("/checklist-sets/:setId/export", {
    handler: exportChecklistHandler,
  });
  fastify.post("/checklist-sets/:setId/import", {
    schema: {
      body: {
        type: "object",
        required: ["checkListFileKey"],
        properties: { checkListFileKey: { type: "string", minLength: 1 } },
      },
    },
    handler: importChecklistHandler,
  });
  fastify.post("/documents/checklist/import/presigned-url", {
    schema: {
      body: {
        type: "object",
        required: ["filename"],
        properties: {
          filename: { type: "string", minLength: 1, maxLength: 255 },
        },
      },
    },
    handler: getChecklistImportUrlHandler,
  });
  // チェックリストセット一覧取得エンドポイント
  fastify.get("/checklist-sets", {
    handler: getAllChecklistSetsHandler,
  });

  // チェックリストセット詳細取得エンドポイント
  fastify.get("/checklist-sets/:setId", {
    handler: getChecklistSetByIdHandler,
  });

  // チェックリストセット作成エンドポイント
  fastify.post("/checklist-sets", {
    handler: createChecklistSetHandler,
  });

  // チェックリストセット削除エンドポイント
  fastify.delete("/checklist-sets/:checklistSetId", {
    handler: deleteChecklistSetHandler,
  });

  // チェックリストセット複製エンドポイント
  fastify.post("/checklist-sets/:checklistSetId/duplicate", {
    handler: duplicateChecklistSetHandler,
  });

  // チェックリストドキュメントpresigned-url取得エンドポイント
  fastify.post("/documents/checklist/presigned-url", {
    handler: getChecklistPresignedUrlHandler,
  });
  // チェックリストドキュメント削除エンドポイント
  fastify.delete("/documents/checklist/:key", deleteChecklistDocumentHandler);

  // チェックリスト項目一覧取得エンドポイント
  fastify.get("/checklist-sets/:setId/items", {
    handler: getChecklistItemsHandler,
  });

  // チェックリスト項目詳細取得エンドポイント
  fastify.get("/checklist-sets/:setId/items/:itemId", {
    handler: getChecklistItemHandler,
  });

  // チェックリスト項目作成エンドポイント
  fastify.post("/checklist-sets/:setId/items", {
    handler: createChecklistItemHandler,
  });

  // チェックリスト項目更新エンドポイント
  fastify.put("/checklist-sets/:setId/items/:itemId", {
    handler: updateChecklistItemHandler,
  });

  // チェックリスト項目削除エンドポイント
  fastify.delete("/checklist-sets/:setId/items/:itemId", {
    handler: deleteChecklistItemHandler,
  });

  // 曖昧さ検知エンドポイント
  fastify.post("/checklist-sets/:setId/detect-ambiguity", {
    handler: detectAmbiguityHandler,
  });

  // 一括ツール設定割り当てエンドポイント
  fastify.patch("/checklist-items/bulk/tool-configuration", {
    handler: bulkAssignToolConfigurationHandler,
  });

  // モデル一覧取得エンドポイント
  fastify.get("/models", {
    handler: getAvailableModelsHandler,
  });

  // チェックリスト項目モデル ID 更新エンドポイント
  fastify.patch("/checklist-sets/:setId/items/:itemId/model", {
    handler: updateChecklistItemModelHandler,
  });
}
