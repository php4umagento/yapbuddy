import type { ReactNode } from "react";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account", description: "Your YapBuddy account, buddy settings and plan." };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
