"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

/**
 * Whether the request's page has accounts typed in that aren't saved. Marking it done closes the
 * boxes they're in, so the button (request-actions.tsx) asks the form (work-form.tsx) first.
 */
const UnsavedWorkContext = createContext<[boolean, (unsaved: boolean) => void]>([false, () => {}]);

export function UnsavedWork({ children }: { children: ReactNode }) {
  return <UnsavedWorkContext value={useState(false)}>{children}</UnsavedWorkContext>;
}

export const useUnsavedWork = () => useContext(UnsavedWorkContext);
