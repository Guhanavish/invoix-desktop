import React from 'react';
import { AlertTriangle, Copy, RefreshCw, RotateCcw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, showDetails: false, resetKey: 0, copied: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('ErrorBoundary caught:', error.message, error.stack);
    console.error('Component stack:', info.componentStack);
    this.componentStack = info.componentStack;
  }

  // Remounts the subtree instead of just re-rendering the same broken tree, so
  // a transient failure (bad data in one component) gets a fresh mount.
  handleReset = () => {
    this.setState((prev) => ({ hasError: false, error: null, showDetails: false, resetKey: prev.resetKey + 1 }));
  };

  handleReload = () => {
    window.location.reload();
  };

  handleCopy = async () => {
    const { error } = this.state;
    const details = [
      `Message: ${error?.message || 'Unknown error'}`,
      error?.stack ? `Stack:\n${error.stack}` : '',
      this.componentStack ? `Component stack:${this.componentStack}` : '',
    ].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: 'Copied' });
    } catch (err) {
      this.setState({ copied: 'Could not copy' });
    }
    setTimeout(() => this.setState({ copied: '' }), 2500);
  };

  render() {
    if (this.state.hasError) {
      const { error, showDetails, copied } = this.state;
      return (
        <div style={{ padding: 32, display: 'flex', justifyContent: 'center' }}>
          <div className="card card-pad" style={{ maxWidth: 540, width: '100%', textAlign: 'center' }}>
            <AlertTriangle size={40} color="var(--danger)" style={{ marginBottom: 12 }} />
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, color: 'var(--danger)', marginBottom: 8 }}>
              Something went wrong
            </h2>
            <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 16 }}>
              This screen hit an unexpected error. Your saved data is untouched. Try again, or reload the app if it keeps happening.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
              <button type="button" className="btn btn-primary" onClick={this.handleReset}>
                <RotateCcw size={14} /> Try again
              </button>
              <button type="button" className="btn btn-secondary" onClick={this.handleReload}>
                <RefreshCw size={14} /> Reload app
              </button>
              <button type="button" className="btn btn-ghost" onClick={this.handleCopy}>
                <Copy size={14} /> {copied || 'Copy details'}
              </button>
            </div>
            <button
              type="button"
              className="btn btn-link"
              style={{ fontSize: 12 }}
              onClick={() => this.setState({ showDetails: !showDetails })}
              aria-expanded={showDetails}
            >
              {showDetails ? 'Hide details' : 'Show details'}
            </button>
            {showDetails && (
              <pre
                style={{
                  textAlign: 'left',
                  marginTop: 10,
                  padding: 10,
                  borderRadius: 8,
                  background: 'var(--paper-2)',
                  border: '1px solid var(--line)',
                  fontSize: 11,
                  maxHeight: 200,
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {String(error?.message || 'Unknown error')}
                {error?.stack ? `\n\n${error.stack}` : ''}
              </pre>
            )}
          </div>
        </div>
      );
    }
    return <React.Fragment key={this.state.resetKey}>{this.props.children}</React.Fragment>;
  }
}
