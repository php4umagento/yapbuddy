import type { ReactNode } from "react";
import { Nav } from "@/components/Nav";
import { SiteFooter } from "@/components/SiteFooter";

/** Marketing shell: landing + self-host docs + legal. Theme lives on body. */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Nav variant="marketing" />
      <main id="main" className="container container-marketing" tabIndex={-1}>{children}</main>
      <SiteFooter />
    </>
  );
}
