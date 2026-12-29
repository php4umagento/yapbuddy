import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

export const generateMetadata = () => pageMetadata("privacy", "/privacy");

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
