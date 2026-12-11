import type { Metadata } from "next";

import Login from "@/components/Login";

export const metadata: Metadata = {
  title: "Sign in — Fiscus",
};

export default function LoginPage() {
  return (
    <main className="auth-wrap">
      <div className="auth-card">
        <span className="eyebrow">Fiscus</span>
        <h1>Sign in to your workspace</h1>
        <p>
          Connect a Cardano wallet and sign a message to prove ownership. No
          password, no seed phrase.
        </p>
        <Login />
        <p className="auth-links">
          <a href="/">← Back to the public treasury view</a>
        </p>
      </div>
    </main>
  );
}
