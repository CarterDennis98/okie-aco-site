import { startTransition, type FormEvent } from "react";

/**
 * Submits a form to its action without React emptying it afterwards.
 *
 *   <form action={formAction} onSubmit={keepFields(formAction)}>
 *
 * React resets a form once the function in its `action` finishes, and a refused save finishes just
 * like one that went through. So one bad field cleared every other, and the fields React controls
 * fared worse: the browser put them back to where they started while the page went on as if it
 * hadn't, and the next press sent what the browser had. Found 2026-12-15, after it could drop a
 * billing address, send an import to another retailer, and record a part payment as the whole
 * balance.
 *
 * Nothing is cleared after a save either. A form that stays open then has to clear what it needs
 * to: see ImportProfiles and ConfirmPayment.
 *
 * `action` stays on the form for a press that lands before the page has finished loading. Without
 * it, the browser would send the form itself, with every field in the address bar.
 */
export function keepFields(action: (form: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => action(form));
  };
}
