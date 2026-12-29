import type { Locale } from "@yapbuddy/i18n";

export type LegalInline =
  | string
  | { strong: string }
  | { em: string }
  | { code: string }
  | { mail: string }
  | { link: string; href: string };

export type LegalBlock =
  | { p: LegalInline[] }
  | { ul: LegalInline[][] }
  | {
      table: {
        headers: string[];
        rows: string[][];
      };
    };

export type LegalSection = {
  id?: string;
  title: string;
  blocks: LegalBlock[];
};

export type LegalDocCopy = {
  title: string;
  updated: string;
  sections: LegalSection[];
};

export type LegalDocs = Record<Locale, LegalDocCopy>;
