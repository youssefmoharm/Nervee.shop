import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logError } from '../../lib/sentry';
import { ErrorState } from './ui';

/**
 * Keeps a crash inside one admin page: the sidebar, header and other pages
 * keep working, and navigating away (resetKey = path) clears the error.
 */
export class PageErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logError('Admin page crashed:', error, { componentStack: info.componentStack });
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (this.state.error) {
      return (
        <ErrorState
          error={
            new Error(
              'This page hit an unexpected problem. Try again, or open another page from the menu.',
            )
          }
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}
