import React from 'react';
import { signalIntroReady } from '../utils/introController';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred in the editor.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
    // let the opening intro go so the error screen is seen
    signalIntroReady();
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as { error?: string };
        if (parsed?.error) friendly = parsed.error;
      } catch {
        // plain error message
      }

      return (
        <div className="min-h-screen flex items-center justify-center p-8 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
          <div role="alert" className="ui-dialog max-w-md w-full p-6 sm:p-7 space-y-4">
            <span className="ui-eyebrow">Studio paused</span>
            <h2 className="font-display text-[30px] leading-tight">Something went wrong</h2>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed break-words">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="ui-btn ui-btn-primary ui-btn-lg ui-btn-pill"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
