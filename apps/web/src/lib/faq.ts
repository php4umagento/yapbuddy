import type { MessageKey } from "@yapbuddy/i18n";

export const FAQ_ITEMS = ["what", "device", "nodevice", "models", "setup", "age", "ways", "price", "langs", "ai", "data"] as const;

export function faqAnswerKey(id: (typeof FAQ_ITEMS)[number], salesOpen: boolean): MessageKey {
  return id === "ways" && salesOpen ? "open.faqWays" : (`faq.a.${id}` as MessageKey);
}
