-- Solo tipos; no siembra, publicación ni cambios de versiones/evidencias existentes.
ALTER TYPE "LegalDocumentKind" ADD VALUE IF NOT EXISTS 'PRIVACY_POLICY';
ALTER TYPE "LegalDocumentKind" ADD VALUE IF NOT EXISTS 'DATA_PROCESSING_AUTH';
