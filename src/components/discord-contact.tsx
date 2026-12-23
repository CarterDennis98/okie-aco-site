"use client";

import { useState } from "react";
import { DiscordMark } from "@/components/discord-mark";
import { BUTTON_OUTLINE_SM, BUTTON_QUIET } from "@/components/ui/styles";
import { discordProfileUrl } from "@/lib/discord/profile";

/**
 * How to reach someone: "Message chess on Discord", which opens their profile in Discord, one
 * press from a DM (discord/profile.ts says why it can't open the DM itself), and their username
 * to copy, for finding them by hand when the link opens somewhere they aren't signed in.
 */
export function DiscordContact({
  discordUserId,
  name,
  username,
}: {
  discordUserId: string;
  /** What the page calls them: their display name. */
  name: string;
  /** Their Discord username, when known. */
  username: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const href = discordProfileUrl(discordUserId);

  function copy() {
    if (!username) return;
    navigator.clipboard.writeText(username).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      // Refused (no clipboard access): the username is on the page beside their name.
      () => {},
    );
  }

  if (!href && !username) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={`${BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center gap-2 sm:min-h-0`}
        >
          <DiscordMark className="size-4 shrink-0" />
          Message {name} on Discord
        </a>
      )}
      {username && (
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : `Copy ${name}'s Discord username, ${username}`}
          className={`${BUTTON_QUIET} -mx-1 min-h-11 px-1 sm:min-h-0`}
        >
          {copied ? "Copied" : "Copy username"}
        </button>
      )}
    </div>
  );
}
