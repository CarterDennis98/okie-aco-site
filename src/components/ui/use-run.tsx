"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

/** A button's save: what it said, and the page read again after it. */

export type RunResult = { ok: true; message?: string } | { ok: false; error: string };
export type Message = { ok: boolean; text: string } | null;

export const OFFLINE = {
  ok: false as const,
  error: "That didn't go through. Check your connection.",
};

export function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<Message>(null);
  const run = (action: () => Promise<RunResult>, done?: () => void) => {
    setMessage(null);
    start(async () => {
      const result = await action().catch(() => OFFLINE);
      if (!result.ok) {
        setMessage({ ok: false, text: result.error });
        return;
      }
      if (result.message) setMessage({ ok: true, text: result.message });
      done?.();
      router.refresh();
    });
  };
  return { pending, message, setMessage, run };
}

export function MessageLine({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <p
      role={message.ok ? "status" : "alert"}
      className={`text-sm ${message.ok ? "" : "text-[var(--color-warn)]"}`}
    >
      {message.text}
    </p>
  );
}
