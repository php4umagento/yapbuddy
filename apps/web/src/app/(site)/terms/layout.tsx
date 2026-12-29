import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

export const generateMetadata = () => pageMetadata("terms", "/terms");

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
