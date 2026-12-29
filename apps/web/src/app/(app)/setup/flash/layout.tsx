import type { ReactNode } from "react";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Flash device", description: "Install YapBuddy firmware on your device over USB." };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
