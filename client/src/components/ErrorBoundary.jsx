import { Component } from 'react';

// Catches render crashes so users see a message (with the error text for
// debugging) instead of a blank white screen.
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('UI crash:', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const details = `${error?.name || 'Error'}: ${error?.message || String(error)}`;
    return (
      <div dir="rtl" className="min-h-screen flex items-center justify-center p-4">
        <div className="card p-6 max-w-md w-full text-center space-y-4">
          <div className="text-4xl">😕</div>
          <h2 className="text-lg font-bold">משהו השתבש בתצוגה</h2>
          <p className="text-sm text-slate-500">
            הנתונים שלכם בטוחים. רעננו את הדף ונסו שוב. אם זה חוזר, שלחו צילום מסך של הפירוט שלמטה.
          </p>
          <pre dir="ltr" className="text-xs text-left bg-slate-100 rounded-app p-3 overflow-auto max-h-40 whitespace-pre-wrap break-words">
            {details}
          </pre>
          <div className="flex gap-2 justify-center">
            <button className="btn-primary" onClick={() => window.location.reload()}>
              רענון הדף
            </button>
            <a className="btn-ghost" href="/">
              לדף הבית
            </a>
          </div>
        </div>
      </div>
    );
  }
}
