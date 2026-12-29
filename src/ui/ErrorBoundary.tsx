import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected rendering error.' };
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="fallback-screen" role="alert">
          <div className="fallback-card">
            <div className="fallback-tag">SYSTEM FAULT</div>
            <h1>WebGL2 Renderer Unavailable</h1>
            <p>{this.state.message}</p>
            <button type="button" className="hud-btn-primary" onClick={() => window.location.reload()}>
              Reload Flight Deck
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
