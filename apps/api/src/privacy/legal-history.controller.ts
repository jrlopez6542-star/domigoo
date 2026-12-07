import { Controller, Get, Header, UseGuards } from "@nestjs/common";
import { Database } from "../database.js";
import { AdminGuard } from "../identity/admin.guard.js";
import { AdminRoles } from "../identity/admin-roles.js";
import {
  CURRENT_LEGAL_DOCUMENT_ORDER_BY,
  CURRENT_LEGAL_DOCUMENT_WHERE_SQL,
  type LegalDocumentStatus,
} from "./legal-documents.js";

const HISTORY_PAGE_LIMIT = 100;

type HistoryRow = {
  kind: string;
  version: string;
  status: LegalDocumentStatus;
  effectiveFrom: Date | null;
  current: boolean;
};

@Controller("v1/admin/legal-documents")
@UseGuards(AdminGuard)
@AdminRoles("SUPERADMIN")
export class LegalHistoryController {
  constructor(private readonly db: Database) {}

  @Get("history")
  @Header("Cache-Control", "private, no-store")
  async history(): Promise<{
    documents: Array<Omit<HistoryRow, "effectiveFrom"> & { effectiveFrom: string | null }>;
    truncated: boolean;
  }> {
    // No cargar contenido, identificadores, hashes ni evidencia de titulares.
    const { rows } = await this.db.pool.query<HistoryRow>(
      `WITH current_by_kind AS (
         SELECT DISTINCT ON (kind) id
         FROM legal_documents
         WHERE ${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}
         ORDER BY kind, ${CURRENT_LEGAL_DOCUMENT_ORDER_BY}
       )
       SELECT doc.kind::text AS kind, doc.version, doc.status::text AS status,
              doc."effectiveFrom", (current_by_kind.id IS NOT NULL) AS current
       FROM legal_documents AS doc
       LEFT JOIN current_by_kind ON current_by_kind.id = doc.id
       ORDER BY doc."publishedAt" DESC, doc.id DESC
       LIMIT $1`,
      [HISTORY_PAGE_LIMIT + 1],
    );
    return {
      documents: rows.slice(0, HISTORY_PAGE_LIMIT).map((row) => ({
        kind: row.kind,
        version: row.version,
        status: row.status,
        effectiveFrom: row.effectiveFrom?.toISOString() ?? null,
        current: row.current,
      })),
      truncated: rows.length > HISTORY_PAGE_LIMIT,
    };
  }
}
