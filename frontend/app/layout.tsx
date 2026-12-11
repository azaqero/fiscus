import type { Metadata } from "next";
import "./globals.css";

import { SessionProvider } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Fiscus — treasury, vesting and on-chain receipts",
  description:
    "A policy-controlled Cardano treasury with vesting streams and a verifiable on-chain audit trail.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
