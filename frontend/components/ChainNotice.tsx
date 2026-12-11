"use client";

/**
 * Chain reads fail for reasons the user can act on: wrong provider URL, expired
 * API key, offline. Show the reason with a retry, never a bare error string.
 */
export default function ChainNotice({
  error,
  loading,
  onRetry,
  onConfigure,
}: {
  error: string | null;
  loading?: boolean;
  onRetry: () => void;
  onConfigure?: () => void;
}) {
  if (error) {
    return (
      <section className="chain-notice" role="alert">
        <div>
          <span className="eyebrow">Chain read failed</span>
          <p className="chain-message">{error}</p>
        </div>
        <div className="chain-actions">
          <button onClick={onRetry}>Retry</button>
          {onConfigure && (
            <button className="secondary" onClick={onConfigure}>
              Check connection
            </button>
          )}
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <section className="chain-notice loading" role="status">
        <span className="tx-spinner" aria-hidden="true" />
        Reading the chain…
      </section>
    );
  }

  return null;
}
