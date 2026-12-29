import type { ReactNode } from "react";

/** Shared chrome for privacy / terms drafts. */
export function LegalDoc(props: {
  title: string;
  updated: string;
  disclaimer: string;
  children: ReactNode;
}) {
  return (
    <div className="privacy-page legal-doc">
      <h1 className="landing-h2">{props.title}</h1>
      <p className="muted">{props.updated}</p>
      <p className="muted legal-disclaimer">{props.disclaimer}</p>
      {props.children}
    </div>
  );
}

export function LegalSection(props: { id?: string; title: string; children: ReactNode }) {
  return (
    <section className="privacy-section" id={props.id}>
      <h2>{props.title}</h2>
      <div className="legal-body">{props.children}</div>
    </section>
  );
}
