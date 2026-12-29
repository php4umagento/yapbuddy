import type { ReactNode } from "react";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Talk", description: "Talk to your YapBuddy in the browser." };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
