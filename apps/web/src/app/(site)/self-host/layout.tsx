import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

export const generateMetadata = () => pageMetadata("selfHost", "/self-host");

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
