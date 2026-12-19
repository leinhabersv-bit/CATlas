import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message?: string;
}

export class ErrorBoundary extends React.Component<{children: React.ReactNode}, ErrorBoundaryState> {
  state: ErrorBoundaryState = {hasError: false};

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : 'An unexpected display error occurred.';
    return {hasError: true, message};
  }

  componentDidCatch(error: unknown) {
    console.error('CATlas UI boundary caught error:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="catlas-error-boundary" role="alert">
        <div className="catlas-error-card">
          <p className="workspace-kicker">CATlas Recovery</p>
          <h1>Something went wrong</h1>
          <p className="workspace-note">
            CATlas hit an unexpected display error. Your saved schedule and connections are safe.
          </p>
          {this.state.message && (
            <details className="text-xs text-[var(--ink-2)]">
              <summary className="cursor-pointer select-none">Technical details</summary>
              <p className="mt-1 font-mono break-words">{this.state.message}</p>
            </details>
          )}
          <div className="catlas-error-actions">
            <button type="button" className="workspace-primary-button" onClick={() => window.location.reload()}>
              Reload CATlas
            </button>
            <a className="catlas-outline" href="/">
              Go to home
            </a>
          </div>
        </div>
      </div>
    );
  }
}
