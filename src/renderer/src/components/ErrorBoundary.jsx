import React from 'react';
import { AlertTriangle } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('ErrorBoundary caught:', error.message, error.stack);
    console.error('Component stack:', info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 32, display: 'flex', justifyContent: 'center' }}>
          <div className="card card-pad" style={{ maxWidth: 500, textAlign: 'center' }}>
            <AlertTriangle size={40} color="var(--danger)" style={{ marginBottom: 12 }} />
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, color: 'var(--danger)', marginBottom: 8 }}>Something went wrong</h2>
            <p style={{ fontSize: 13, color: 'var(--stone)', marginBottom: 16 }}>{this.state.error?.message}</p>
            <button className="btn btn-primary" onClick={() => { this.setState({ hasError: false }); window.location.hash = '#/'; }}>Go to Dashboard</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
