import { Component, type ReactNode } from "react";

/**
 * One part of the panel that stops drawing takes only itself down: the menu, the footer and the other screens stay.
 * `screen` names a whole screen, which gets the message below; without it a small part (the chat beside a screen)
 * shows `small`, or nothing.
 */
export class Failsafe extends Component<{ screen?: { id: string; label: string }; small?: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(err: unknown): { error: Error } {
    return { error: err instanceof Error ? err : new Error(String(err)) };
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const again = () => this.setState({ error: null });
    const { screen, small } = this.props;
    if (!screen) {
      return small ? (
        <aside className="panel panel-pad stack failed-part" role="alert">
          <span className="muted">{small}</span>
          <button type="button" className="btn small" onClick={again}>
            Try again
          </button>
        </aside>
      ) : null;
    }
    const other = screen.id === "settings" ? { label: "Open Overview", href: "#/overview" } : { label: "Open Settings", href: "#/settings" };
    return (
      <main className="main">
        <h1 className="page-title">{screen.label}</h1>
        <section className="panel panel-pad stack failed-screen" role="alert">
          <h2 className="section-title">This screen could not be shown</h2>
          <p>Something in it broke while it was drawn. CamelBot keeps running, and your other screens still work.</p>
          <p className="muted">
            Press Try again. If it comes back, a setting it uses may have a value it cannot read: look through Settings, or run the <a href="#/health">health check</a>.
          </p>
          <code className="failed-why">{error.message}</code>
          <div className="row">
            <button type="button" className="btn primary" onClick={again}>
              Try again
            </button>
            <a className="btn" href={other.href}>
              {other.label}
            </a>
          </div>
        </section>
      </main>
    );
  }
}
