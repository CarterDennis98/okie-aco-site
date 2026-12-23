"use client";

import { useState } from "react";
import { SiteLogo } from "@/components/site-logo";
import { Field } from "@/components/ui/field";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import { BUTTON_QUIET } from "@/components/ui/styles";
import { plural } from "@/lib/format";
import { saveProfileErrors } from "@/lib/vault/profile-error-actions";
import { NOTE_MAX } from "@/lib/vault/profile-errors";

/**
 * Telling a member what's wrong with their profiles: one Discord message for however many are
 * ticked, with one note for all of them or one each. The rules are in lib/vault/profile-errors.ts.
 */

export type ErrorProfile = {
  id: string;
  name: string;
  /** Its open error, when it has one already. */
  error: { note: string | null } | null;
};

export function ReportError({
  siteKey,
  logo,
  memberId,
  memberName,
  profiles,
  onDone,
  onClose,
}: {
  siteKey: string;
  logo: string | null;
  memberId: string;
  memberName: string;
  profiles: ErrorProfile[];
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const notes = new Set(profiles.map((profile) => profile.error?.note ?? ""));
  // Notes already there that differ would be lost under one.
  const [each, setEach] = useState(notes.size > 1);
  const [only] = profiles;
  const one = profiles.length === 1;
  const editing = one && only.error !== null;

  return (
    <SidePanel
      title={one ? only.name : `${profiles.length} profiles`}
      lead={<SiteLogo site={siteKey} logo={logo} height={24} />}
      onClose={onClose}
    >
      <PanelForm
        action={(form) =>
          saveProfileErrors({
            siteKey,
            memberId,
            edits: profiles.map(({ id }) => ({
              profileId: id,
              flagged: true,
              note: String(form.get(each ? `note ${id}` : "note") ?? ""),
            })),
          })
        }
        onDone={({ flagged, renoted, told }) => {
          const n = flagged + renoted;
          onDone(
            n === 0
              ? "Nothing changed."
              : [`Reported ${n} ${plural(n, "error")}.`, told].filter(Boolean).join(" "),
          );
        }}
        submit={editing ? "Save error" : `Report ${plural(profiles.length, "error")}`}
        onCancel={onClose}
        remove={
          editing
            ? {
                label: "Clear error",
                pending: "Clearing…",
                question: `Clear the error? ${only.name} goes back in downloads.`,
                action: () => clearErrors(siteKey, memberId, profiles),
                onDone: () => onDone("Cleared 1 error."),
              }
            : undefined
        }
      >
        {each ? (
          <div className="flex flex-col gap-3">
            {profiles.map((profile) => (
              <Field
                key={profile.id}
                label={`What’s wrong with ${profile.name}`}
                name={`note ${profile.id}`}
                maxLength={NOTE_MAX}
                defaultValue={profile.error?.note ?? ""}
              />
            ))}
          </div>
        ) : (
          <>
            <Field
              label="What’s wrong"
              name="note"
              maxLength={NOTE_MAX}
              defaultValue={[...notes][0]}
            />
            {!one && (
              <button
                type="button"
                onClick={() => setEach(true)}
                className={`${BUTTON_QUIET} mt-1 inline-flex min-h-11 items-center sm:min-h-9`}
              >
                Write one for each
              </button>
            )}
          </>
        )}
        <p className="mt-4 text-sm">
          {memberName} gets one Discord message.{" "}
          {one ? "This profile stays" : "These profiles stay"} out of downloads until they change{" "}
          {one ? "it" : "them"}.
        </p>
      </PanelForm>
    </SidePanel>
  );
}

/** Nobody is messaged: the profiles just go back in the downloads. */
export function clearErrors(siteKey: string, memberId: string, profiles: ErrorProfile[]) {
  return saveProfileErrors({
    siteKey,
    memberId,
    edits: profiles.map(({ id }) => ({ profileId: id, flagged: false, note: "" })),
  });
}
