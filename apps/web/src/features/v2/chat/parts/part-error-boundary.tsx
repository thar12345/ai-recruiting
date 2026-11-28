"use client";

import { Component, type ReactNode } from "react";

type Props = Readonly<{ children: ReactNode; fallback: ReactNode }>;
type State = Readonly<{ failed: boolean }>;

/**
 * Contains a throwing renderer to its own slot. It records nothing about the
 * error or the payload.
 */
export class V2ChatPartErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
