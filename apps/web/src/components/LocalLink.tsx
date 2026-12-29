"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";
import { useI18n } from "@/lib/i18n";
import { localizedHref } from "@/lib/localePath";

/** next/link that keeps the visitor in their language on public pages. */
export default function LocalLink({ href, ...props }: ComponentProps<typeof NextLink>) {
  const { locale } = useI18n();
  return <NextLink {...props} href={typeof href === "string" ? localizedHref(href, locale) : href} />;
}
