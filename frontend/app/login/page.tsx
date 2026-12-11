import Login from "@/components/Login";

export default function LoginPage() {
  return (
    <main style={{ maxWidth: 480, margin: "80px auto", padding: 24 }}>
      <h1>Sign in to fiscus</h1>
      <p style={{ color: "#555" }}>
        Connect a Cardano wallet and sign a message to prove ownership. No
        password, no seed phrase.
      </p>
      <Login />
      <p style={{ marginTop: 24 }}>
        <a href="/">← Back to landing</a>
      </p>
    </main>
  );
}
