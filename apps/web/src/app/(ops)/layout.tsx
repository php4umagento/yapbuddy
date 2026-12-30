import type { ReactNode } from "react";
import type { Metadata } from "next";
import { Nav } from "@/components/Nav";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Owner/operator shell: Admin only. Flash lives under Account for any user. */
export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Nav variant="ops" />
      <main id="main" className="container container-ops" tabIndex={-1}>{children}</main>
    </>
  );
}
