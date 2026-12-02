import Link from "next/link";
import type { ReactNode } from "react";
import { DomigooShell } from "@/components/domigoo-shell";
import { getWebServerConfig } from "@/lib/env";
import {
  extractLegalDocumentMetadata,
  LEGAL_DOC_MAP,
  parseMarkdownBlocks,
  readLegalMarkdown,
  tokenizeLegalInline,
  type LegalDocSlug,
} from "@/lib/legal";
import { sanitizeMarkdownHref } from "@/lib/portal-helpers";

function mapLegalHref(href: string): string {
  if (href.endsWith("terminos-y-condiciones.md")) return "/legal/terminos";
  if (href.endsWith("politica-tratamiento-datos.md")) return "/privacidad";
  if (href.endsWith("terminos-domiciliarios.md")) return "/legal/domiciliarios";
  if (href.endsWith("terminos-restaurantes.md")) return "/legal/restaurantes";
  if (href.endsWith("autorizacion-tratamiento-datos.md")) return "/legal/autorizacion";
  return href;
}

function renderInline(text: string): ReactNode[] {
  const tokens = tokenizeLegalInline(text);
  return tokens.map((token, idx) => {
    if (token.type === "text") {
      return token.value;
    }
    if (token.type === "bold") {
      return <strong key={idx}>{renderInline(token.value)}</strong>;
    }
    if (token.type === "code") {
      return (
        <code key={idx} className="dg-legal-code">
          {token.value}
        </code>
      );
    }
    if (token.type === "pending") {
      return (
        <mark
          key={idx}
          data-testid="legal-pending-field"
          className="dg-legal-pending"
          title="Campo pendiente de definición antes de la publicación definitiva"
        >
          {token.value}
        </mark>
      );
    }
    const safeHref = sanitizeMarkdownHref(mapLegalHref(token.href));
    if (safeHref === null) {
      return token.label;
    }
    if (safeHref.startsWith("/") || safeHref.startsWith("#")) {
      return (
        <Link key={idx} href={safeHref} className="dg-inline-link">
          {token.label}
        </Link>
      );
    }
    return (
      <a
        key={idx}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="dg-inline-link"
      >
        {token.label}
      </a>
    );
  });
}

export function LegalDocumentView({ slug }: { slug: LegalDocSlug }) {
  const { appName, adminAppUrl } = getWebServerConfig();
  const markdown = readLegalMarkdown(slug);
  const blocks = parseMarkdownBlocks(markdown);
  const metadata = extractLegalDocumentMetadata(markdown);

  return (
    <DomigooShell appName={appName} adminAppUrl={adminAppUrl} activeRoute="legal">
      <div className="dg-legal-container">
        <div className="dg-legal-back">
          <Link href="/" className="dg-inline-link">
            ← Volver al inicio
          </Link>
        </div>

        <div role="status" data-testid="legal-draft-banner" className="dg-legal-draft-banner">
          Borrador en revisión legal — Estos textos son un borrador de trabajo pendiente de revisión
          por abogado colombiano antes de su publicación definitiva.
        </div>

        <section
          aria-label="Estado y versión del documento"
          data-testid="legal-document-meta"
          className="dg-legal-meta"
        >
          <div className="dg-legal-meta-item">
            <span className="dg-legal-meta-label">Documento</span>
            <strong data-testid="legal-document-version">{metadata.versionLabel}</strong>
          </div>
          {metadata.draftDate ? (
            <div className="dg-legal-meta-item">
              <span className="dg-legal-meta-label">Fecha del borrador</span>
              <span>{metadata.draftDate}</span>
            </div>
          ) : null}
          <div className="dg-legal-meta-item">
            <span className="dg-legal-meta-label">Vigencia</span>
            <span data-testid="legal-document-effective">
              {metadata.effectiveDateIsPending ? (
                <>
                  Pendiente{" "}
                  <mark
                    data-testid="legal-pending-field"
                    className="dg-legal-pending"
                    title="Fecha de vigencia pendiente de aprobación y publicación definitiva"
                  >
                    {metadata.effectiveDateRaw ?? "[FECHA DE ENTRADA EN VIGENCIA]"}
                  </mark>
                </>
              ) : (
                metadata.effectiveDateRaw
              )}
            </span>
          </div>
        </section>

        <nav aria-label="Documentos legales" className="dg-legal-nav">
          {(Object.keys(LEGAL_DOC_MAP) as LegalDocSlug[]).map((itemSlug) => {
            const item = LEGAL_DOC_MAP[itemSlug];
            const isCurrent = itemSlug === slug;
            return (
              <Link
                key={itemSlug}
                href={item.route}
                aria-current={isCurrent ? "page" : undefined}
                className={
                  isCurrent ? "dg-legal-nav-link dg-legal-nav-link--active" : "dg-legal-nav-link"
                }
              >
                {item.title}
              </Link>
            );
          })}
        </nav>

        <article className="dg-legal-article">
          {blocks.map((block, idx) => {
            if (block.type === "hr") {
              return <hr key={idx} className="dg-legal-hr" />;
            }
            if (block.type === "heading") {
              if (block.level === 1) {
                return (
                  <h1 key={idx} className="dg-legal-h1">
                    {renderInline(block.text)}
                  </h1>
                );
              }
              if (block.level === 2) {
                return (
                  <h2 key={idx} className="dg-legal-h2">
                    {renderInline(block.text)}
                  </h2>
                );
              }
              return (
                <h3 key={idx} className="dg-legal-h3">
                  {renderInline(block.text)}
                </h3>
              );
            }
            if (block.type === "blockquote") {
              return (
                <blockquote key={idx} className="dg-legal-quote">
                  {block.lines.map((line, lIdx) => (
                    <p key={lIdx} style={{ margin: "4px 0" }}>
                      {renderInline(line)}
                    </p>
                  ))}
                </blockquote>
              );
            }
            if (block.type === "list") {
              const Tag = block.ordered ? "ol" : "ul";
              return (
                <Tag key={idx} className="dg-legal-list">
                  {block.items.map((item, itemIdx) => (
                    <li key={itemIdx} style={{ marginBottom: 6 }}>
                      {renderInline(item)}
                    </li>
                  ))}
                </Tag>
              );
            }
            if (block.type === "table") {
              return (
                <div key={idx} className="dg-legal-table-wrap">
                  <table className="dg-legal-table">
                    <thead>
                      <tr>
                        {block.headers.map((header, hIdx) => (
                          <th key={hIdx}>{renderInline(header)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} data-label={block.headers[cIdx] ?? ""}>
                              {renderInline(cell)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }
            return (
              <p key={idx} className="dg-legal-paragraph">
                {renderInline(block.text)}
              </p>
            );
          })}
        </article>
      </div>
    </DomigooShell>
  );
}
