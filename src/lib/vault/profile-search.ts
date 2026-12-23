/**
 * Searching the admin's profiles. Pure, and shared by the list of members, which the server
 * narrows, and one member's own rows, narrowed in the browser: the two have to agree on what
 * matches.
 */

/** What a search looks at. A login has no name or address, so it leaves those out. */
export type SearchableProfile = {
  name: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  shipCity?: string | null;
  shipState?: string | null;
  phone?: string | null;
};

/**
 * The words typed, lowercased. Ten at most: a whole address pasted in shouldn't become forty
 * things that all have to match.
 */
export function searchTerms(typed: string | undefined): string[] {
  return (typed ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);
}

/**
 * EVERY word has to match something: "shocker gmail" is the profile called shocker whose account
 * is on Gmail, not every Gmail account there is.
 */
export function matchesSearch(profile: SearchableProfile, terms: string[]): boolean {
  if (terms.length === 0) return true;
  const haystack = [
    profile.name,
    profile.email,
    // Side by side, so "jane doe" matches across the two.
    `${profile.firstName ?? ""} ${profile.lastName ?? ""}`,
    profile.shipCity ?? "",
    profile.shipState ?? "",
    profile.phone ?? "",
    // Stored numbers are punctuated in different ways: "4055551234" has to reach
    // "(405) 555-1234".
    (profile.phone ?? "").replace(/\D/g, ""),
  ]
    .join(" ")
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}
