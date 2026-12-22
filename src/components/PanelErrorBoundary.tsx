import React from 'react';

interface Props {
  /** What the panel is, for the message ("Style settings"). */
  label: string;
  /** When this changes (another tab, another style, another project) the panel tries again. */
  resetKey?: string;
  children: React.ReactNode;
}

interface State {
  error: Error | null;
  resetKey?: string;
}

/**
 * Keeps one inspector panel's crash inside that panel: the tabs, the preview and the rest of the
 * studio keep working, and the panel shows what went wrong with a Retry button instead of taking the
 * whole app down to "Something went wrong" (or rendering nothing at all).
 */
export class PanelErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { error: null, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error ?? 'Unknown error')) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    // a new tab / style / project: try rendering again
    if (props.resetKey !== state.resetKey) return { resetKey: props.resetKey, error: null };
    return null;
  }

  componentDidCatch(error: unknown) {
    console.error(`${this.props.label} failed to render:`, error);
  }

  private retry = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="p-4 space-y-3 text-sm" style={{ padding: 16 }}>
        <p className="font-semibold text-[var(--text-primary)]">{this.props.label} could not open.</p>
        <p className="text-xs text-[var(--text-muted)] break-words">{error.message || 'Unknown error'}</p>
        <button type="button" onClick={this.retry} className="ui-btn ui-btn-primary">
          Retry
        </button>
      </div>
    );
  }
}
