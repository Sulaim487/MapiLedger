import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class FirebaseErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MapiLedger caught runtime error:', error.message, info.componentStack);
  }

  render() {
    if (this.state.error) {
      let friendlyMessage = 'An unexpected error occurred while syncing your ledger.';
      try {
        const parsed = JSON.parse(this.state.error.message) as {
          error?: string;
          operationType?: string;
        };
        if (parsed.error) {
          friendlyMessage = `Cloud sync permission or connectivity issue (${parsed.operationType ?? 'operation'}): ${parsed.error}`;
        }
      } catch {
        if (this.state.error.message) {
          friendlyMessage = this.state.error.message;
        }
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F7F4EE] p-6 text-[#1B1A17]">
          <div className="max-w-md w-full rounded-lg border border-[#DDD7CA] bg-[#FAF8F4] p-6 space-y-4">
            <p className="text-xs font-medium text-[#9A4024]">MapiLedger Recovery</p>
            <h1 className="font-display text-2xl font-semibold text-[#1B1A17]">
              Unable to complete request
            </h1>
            <p className="text-sm text-[#57534A]">{friendlyMessage}</p>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="rounded-md bg-[#1E5B58] px-4 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#164644] cursor-pointer"
            >
              Return to Ledger
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
