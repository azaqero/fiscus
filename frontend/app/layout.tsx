import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fiscus — treasury, vesting and on-chain receipts",
  description:
    "A policy-controlled Cardano treasury with vesting streams and a verifiable on-chain audit trail.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
