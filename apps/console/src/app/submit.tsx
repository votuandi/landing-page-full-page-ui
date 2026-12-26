"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

/** Ignores a second click while the first is still saving. */
export function Submit({ className = "", quiet, children }: { className?: string; quiet?: boolean; children: ReactNode }) {
  const { pending } = useFormStatus();
  return <button className={(quiet ? "quiet" : "action") + " disabled:cursor-wait disabled:opacity-60 " + className} disabled={pending}>{children}</button>;
}
