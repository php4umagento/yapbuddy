import Link from "next/link";
import type { LegalBlock, LegalInline, LegalDocCopy } from "@/content/legal/types";
import { LegalDoc, LegalSection } from "@/components/LegalDoc";

function Inline({ parts }: { parts: LegalInline[] }) {
  return (
    <>
      {parts.map((part, i) => {
        if (typeof part === "string") return <span key={i}>{part}</span>;
        if ("strong" in part) return <strong key={i}>{part.strong}</strong>;
        if ("em" in part) return <em key={i}>{part.em}</em>;
        if ("code" in part) return <code key={i}>{part.code}</code>;
        if ("mail" in part)
          return (
            <a key={i} href={`mailto:${part.mail}`}>
              {part.mail}
            </a>
          );
        return (
          <Link key={i} href={part.href}>
            {part.link}
          </Link>
        );
      })}
    </>
  );
}

function Block({ block }: { block: LegalBlock }) {
  if ("p" in block) {
    return (
      <p>
        <Inline parts={block.p} />
      </p>
    );
  }
  if ("ul" in block) {
    return (
      <ul>
        {block.ul.map((item, i) => (
          <li key={i}>
            <Inline parts={item} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="legal-table-wrap">
      <table className="legal-table">
        <thead>
          <tr>
            {block.table.headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.table.rows.map((row, ri) => (
            <tr key={ri}>
              {row.map((cell, ci) => (
                <td key={ci}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LegalDocView(props: {
  disclaimer: string;
  doc: LegalDocCopy;
}) {
  return (
    <LegalDoc title={props.doc.title} updated={props.doc.updated} disclaimer={props.disclaimer}>
      {props.doc.sections.map((section) => (
        <LegalSection key={section.title} id={section.id} title={section.title}>
          {section.blocks.map((block, i) => (
            <Block key={i} block={block} />
          ))}
        </LegalSection>
      ))}
    </LegalDoc>
  );
}
