import type { ReactNode } from "react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AppAuthGate } from "@/components/AppAuthGate";
import { Nav } from "@/components/Nav";
import { SiteFooter } from "@/components/SiteFooter";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Logged-in product shell: Talk / Devices / Account. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Nav variant="app" />
      <main id="main" className="container" tabIndex={-1}>
        <Suspense
          fallback={
            <div className="product-skeleton" aria-busy="true">
              <div className="product-skeleton-bar" />
              <div className="product-skeleton-card" />
            </div>
          }
        >
          <AppAuthGate>{children}</AppAuthGate>
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}
