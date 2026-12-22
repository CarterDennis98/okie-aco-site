/**
 * Per-retailer chip styling and the supported-sites list.
 *
 * Colour is deliberately NOT the identity channel. Validated against the dataviz six
 * checks on the chip surface (#2D2D2D, dark mode):
 *
 *   - Target #CC0000 sits ΔE 4.9 from Okie's own brand red #E30613 under normal
 *     vision — below the 15 floor, i.e. genuinely hard to tell apart.
 *   - Costco #E31837 is a third red: ΔE2000 7.3 from #E30613 and 10.6 from Target's
 *     #CC0000, measured on the raw tints. Below floor against both, so red now marks
 *     the brand and two of the retailers we ship to.
 *   - Pokémon Center yellow and Best Buy yellow are ΔE 10.6 apart. Also below floor.
 *   - Walmart and Sam's Club are both corporate blue, and deliberately so.
 *   - Target red (2.34:1) and Walmart blue (2.79:1) don't even clear 3:1 as UI shapes
 *     on a dark surface, so they can't be chip fills or chip text.
 *   - Crunchyroll #FF8D0E is the one tint clear of all the others -- the nearest is
 *     Pokémon Center yellow at ΔE2000 22.1 -- which fixes nothing about the rest.
 *   - Premium Bandai gold #F4C646 is a third yellow: ΔE2000 4.2 from Pokémon Center's
 *     and 8.9 from Best Buy's, below floor against both.
 *   - Topps #D71921 and Mattel #E3000B are two more reds, and the closest pair yet. Mattel
 *     sits ΔE2000 1.0 from the brand's #E30613 -- the same red, to the eye -- and Topps
 *     3.2 from it and 3.9 from Mattel. Neither clears 5.5 against Target or Costco, and
 *     like Target's neither clears 3:1 as a UI shape on the chip (2.66:1, 2.80:1).
 *   - Menards #F58220 is the middle stripe of its logo's own swoosh, and the least bad of
 *     the three: the swoosh's red sits ΔE2000 3.5 from the brand's (a sixth red), its yellow
 *     5.3 from Best Buy's. The orange is 4.3 from Crunchyroll's, below floor against that
 *     one tint, and 23.6 or more from every other.
 *
 * No arrangement of these hues passes. The LOGO and the site NAME carry identity; the
 * tint is decorative reinforcement used at low alpha behind readable text, so it gates
 * nothing.
 */

export type SiteStyle = {
  key: string;
  label: string;
  /** Decorative tint, applied at low alpha. Never the sole identity channel. */
  tint: string;
  logo: string;
  /** Intrinsic size, so next/image gets the aspect right. These vary a lot -- Target
   *  is square, Walmart and Sam's Club are 16:9 -- which is why logos sit in a
   *  rounded rectangle with object-contain rather than a circle that would crop them. */
  width: number;
  height: number;
  /**
   * Whether the mark needs a light tile behind it.
   *
   * Measured by compositing each logo over the dark surface (#1F1F1F) and counting
   * pixels below 3:1. Target 0.3%, Walmart 0.0%, Best Buy 1.0% -- all fine bare.
   * Sam's Club is 100%: a monochrome dark mark that disappears entirely, and it hits
   * 0% on white, so it gets a tile.
   *
   * Pokémon Center measures ~38% on dark but ~43% on white -- it is a multi-tone
   * colour mark, and per-pixel 3:1 is a UI-shape rule that doesn't apply to a picture.
   * It reads fine bare, so no tile.
   */
  needsLightBacking?: boolean;
  /**
   * How many of a member's profiles the main bot runs for this retailer.
   *
   * A SOFT cap, not a limit: profiles beyond it still work, they just run on a backup
   * bot instance. Nothing blocks a member from adding more, so this only ever changes
   * what the UI tells them and how an export is split. `undefined` means unlimited.
   *
   * Counted across ACTIVE profiles in name order -- a disabled profile isn't running,
   * so it shouldn't hold a slot on the main bot.
   */
  profileSoftCap?: number;

  /**
   * Whether WE need to read an emailed verification code here.
   *
   * Two different reasons it can be false, and both end in the same place -- no app
   * password is wanted, so nothing should nag a member for one:
   *
   *   - Pokémon Center and Menards check out as guests. There is no login, so no code is
   *     ever sent and an app password would do nothing.
   *   - Crunchyroll, Premium Bandai, Mattel and Costco have a login and a bot, but the bot
   *     never reads a code out of the inbox, so a stored app password would sit there unused.
   *
   * Costco used to be a third: until 2026-11-09 it was signed into BY HAND, so if it asked
   * for a code the operator was at the login and could read it out of the member's inbox
   * with them. Its bot places the whole order now, and is not known to read a code either --
   * the day it does, Costco loses this flag and its members are asked for app passwords.
   *
   * Defaults to true: a new retailer almost certainly mails a code to something automated,
   * and being nagged about a password you don't need is a smaller failure than silently
   * not asking for one you do.
   */
  usesEmailCodes?: boolean;

  /**
   * Whether a login here carries the card's security code.
   *
   * For a LOGIN-ONLY retailer whose checkout prompts for the CVV even when the card on the
   * account is already saved. That was Costco while its orders were placed by hand (until
   * 2026-11-09) -- not every time, which is exactly what made a missing one expensive: it
   * surfaced mid-order, with a queue pass running down. Nothing else about the card is
   * stored for such a retailer, because nothing else has to be; the member's own account
   * supplies the number, the expiry and the address, and this is the one field it cannot
   * fill in for them.
   *
   * No retailer sets it today. Costco takes a full checkout profile now, and a profile's
   * card carries its own security code -- this flag on top of one would be a second CVV for
   * the same member with nothing keeping the two in step, which a test forbids.
   *
   * The code is 3 digits, or 4 on Amex -- and unlike a profile, there is no card number
   * here to detect the brand from, so both lengths are accepted. See `isPlausibleCvv`.
   *
   * Defaults to false. Somewhere between "PCI says don't store this" and "the order fails
   * without it" there is a line, and it is drawn per retailer that genuinely asks rather
   * than collected everywhere by default.
   */
  storesCardCvv?: boolean;

  /**
   * Whether an edit here is live the moment it is saved.
   *
   * Everywhere else a change has to be exported and loaded onto a bot before it takes
   * effect, which is what `VaultChange.appliedAt` records and what the member's "pending
   * confirmation" chip is about. A retailer where nothing loads the credentials -- the
   * operator reads the login at order time -- has no such step, so an edit is in use as
   * soon as it is written and there is nothing for anyone to confirm.
   *
   * That was Costco until 2026-11-09. Its bot loads exported profiles now, so a Costco edit
   * waits to be confirmed like any other, and no retailer sets this today.
   *
   * Changes on such a retailer are stamped applied on arrival -- see recordChange. They
   * still notify, because a new signup is worth knowing about; they just never sit in the
   * operator's queue asking to be actioned.
   *
   * Defaults to false, which is the safe direction: a retailer wrongly marked this way
   * would tell a member their new card was in use while it sat in a queue nobody was
   * looking at any more.
   */
  changesApplyImmediately?: boolean;

  /**
   * Whether a member can add their FIRST profile here on their own.
   *
   * The retailer picker is built from the retailers a member already has profiles on.
   * That alone is circular -- with no Walmart profile there is no Walmart chip, and no
   * chip means no way to create one. So every retailer flagged here is offered whether
   * or not they have anything on it yet.
   *
   * Deliberately NOT every retailer in this table. `supportedSites()` is the public
   * "we check out here" list, which runs ahead of what the bots actually load stored
   * profiles for; offering one of those would invite a member to type card details that
   * nothing reads yet. Turn this on for a retailer when its bot genuinely consumes the
   * vault -- that is the same moment the chip should appear.
   */
  selfServe?: boolean;

  /**
   * Whether checking out here needs a retailer login at all.
   *
   * Pokémon Center checks out as a GUEST, and so does Menards: there is no account, so
   * there is no password to store and asking for one invents a credential that does not
   * exist. The account row still exists for those profiles -- it carries the email and
   * holds the 1:1 link -- it just has a null `passwordEnc`, which the schema documents as
   * "no login" rather than "password unknown".
   *
   * Defaults to true, matching `usesEmailCodes`: a new retailer almost certainly has
   * logins, and being asked for a password you have is a smaller failure than being
   * unable to save a profile because the form demands one you don't.
   */
  usesAccounts?: boolean;

  /**
   * Whether we keep the PASSWORD for a login here, or only the address it is registered to.
   *
   * Mattel is the one where the answer is no: chess's Valor needs the email a member's
   * Mattel account is registered to and nothing more, so asking for the password would be
   * collecting a credential nothing reads. The account row carries the email and the 1:1
   * link exactly as a guest-checkout one does -- `passwordEnc` stays null -- but unlike
   * Pokémon Center there IS an account behind it, and the form says so: it asks for the
   * email on the member's account, not for "a checkout email".
   *
   * Defaults to true. Meaningless where `usesAccounts` is false -- with no login there is no
   * password to keep, and `siteStoresPassword` answers false there on its own.
   */
  storesPassword?: boolean;

  /**
   * A paid membership the retailer gates its limited drops behind, on the accounts that
   * have one.
   *
   * Mattel's Red Line Club: bought by the member from Mattel, never through us, and usually
   * required for the drops worth running. Where this is set the profile form asks whether
   * the account has it, and the profile export splits in two -- with it and without --
   * because the two sets are loaded separately. Stored on the account; see
   * VaultAccount.hasMembership.
   *
   * Unset everywhere else, which asks nothing and splits nothing. Only meaningful where
   * there are profiles to split, which a test pins.
   */
  membership?: { name: string; short: string; hint: string };

  /**
   * Whether we hold a full checkout profile here, or only a login.
   *
   * For a retailer whose bot never checks out with stored details. Costco was the one
   * until 2026-11-09: its bot took spots in the queue without signing in, and once a queue
   * pass landed the order was placed BY HAND from the member's own account, so the card and
   * the address came from what the member had saved at Costco and this site never saw
   * either -- nothing to encrypt, nothing to export as AYCD, and no address for a
   * `vault_profile` row to carry. Its bot places the whole order now, so Costco takes a full
   * profile like Target, and no retailer is login-only today.
   *
   * A login-only retailer stores exactly one row per member per login: a `vault_account`
   * with no `vault_profile` behind it. That shape was already legal -- `VaultProfile` is
   * optional on the account, and 11 accounts in the original import have no profile -- so
   * nothing about the schema had to change to admit one. The same shape on a retailer that
   * DOES take profiles is a login waiting to be finished -- see getMemberLogins.
   *
   * Defaults to true, and every other retailer relies on that: a new site that checks out
   * for us needs the whole profile, and a retailer wrongly treated as login-only would
   * quietly stop collecting the card its bot cannot run without.
   *
   * Implies `usesAccounts`: a site with no profile AND no login would store nothing at
   * all. Pinned by a test rather than expressed in the type, because the two flags are
   * independent facts that happen to constrain each other.
   */
  usesProfiles?: boolean;

  /**
   * Whether a profile here is unusable without a phone number.
   *
   * Walmart's checkout will not complete without one. `phone` is nullable and the AYCD
   * export writes a missing one as `""`, so a Walmart profile saved without it exports
   * cleanly, loads into the bot, and then fails every order -- silently, and only during
   * a drop. Required at the form and in the save action, not just hinted at.
   *
   * Defaults to false: everywhere else a phone is useful and not load-bearing, and
   * blocking a save over a field the retailer doesn't need would be inventing a rule.
   */
  requiresPhone?: boolean;

  /**
   * Whether the bot that loads this retailer's AYCD file makes up a phone number itself
   * when it is handed "0".
   *
   * That is a VALOR convention -- see BOT_SENTINEL_PHONE -- and Valor runs Pokémon Center,
   * Best Buy and Mattel. Every other bot takes "0" at face value, as a phone number that
   * isn't one, so on their retailers the export writes a generated number wherever a
   * profile has none. Target, Crunchyroll, Premium Bandai and Topps are the ones this is
   * for: all four leave the phone optional, and none of their bots is known to read a "0".
   *
   * Defaults to false, the direction that works on any bot. A generated number imports and
   * checks out on Valor too -- it is used rather than replaced -- while a "0" handed to
   * anything else is an order that fails mid-drop with nobody watching.
   */
  botGeneratesPhone?: boolean;

  /**
   * Whether a member can upload VALOR'S OWN profile export here, as well as AYCD's.
   *
   * Pokémon Center is where members run their own Valor, so that is where their profiles
   * already live in Valor's format; asking them to convert a file to AYCD first would be the
   * reason they retype it instead. See valor-import.ts for what is read from one.
   *
   * Not every retailer Valor runs. Best Buy and Mattel are Valor too (see botGeneratesPhone),
   * but nobody has asked to import there and no member's file from them has been checked --
   * turning this on is the one edit that opens it up. Refused at the upload for a crafted
   * POST as well as left out of the form's copy.
   *
   * Defaults to false. Only meaningful where there are profiles to import, which a test pins.
   */
  importsValor?: boolean;

  /**
   * The HIDDEN profile group this retailer's profiles are filed under, where its bot is Hidden
   * AIO -- and with it a second format on the operator's profile export: Hidden's own CSV,
   * beside AYCD's file. See hidden.ts, and profile-format.ts for the picker.
   *
   * Hidden files every profile under a group it identifies by an id it made up, so this is a
   * fact about the operator's Hidden install rather than about the retailer. It was read off a
   * file that install exported; if the retailer moves to another Hidden, the id moves with it.
   *
   * Only where there are profiles, and only where the export shows ONE profile link to put the
   * format picker beside: no profileSoftCap and no membership, each of which splits the file
   * into a pair of links. A test pins both, so a retailer that needs either has the picker
   * wired into its pair first.
   *
   * Unset: AYCD's file only.
   */
  hiddenGroup?: { name: string; id: string };

  /**
   * Whether this retailer's bot is MAKEBOT, which loads files of its own rather than AYCD's: a
   * profile CSV, and each mailbox as one line. Offered first on the exports, since it's what
   * gets loaded, with AYCD's file still beside it. See makebot.ts and profile-format.ts.
   *
   * Only where the export shows ONE profile link to put the format picker beside, for the
   * reason hiddenGroup gives. A test pins it.
   *
   * Unset: AYCD's file only.
   */
  makebot?: boolean;

  /**
   * How many of a member's profiles may share ONE LOGIN here: the same email, and the same
   * address, on a card each.
   *
   * One everywhere but Topps, and the one is held by the database too (the partial unique on
   * VaultProfile.accountId), so raising it on another retailer takes a migration with it. Topps
   * cancels hard down to its limits per account, so its runner wants one account per address
   * with up to five cards on it (CrispHeinz, 2026-12-15). Before this, members got there with
   * five spellings of one Gmail address, which Topps's accounts didn't match.
   *
   * Read by the profile form, the save and import actions, and the export, whose accounts file
   * lists a shared login once.
   */
  profilesPerAccount?: number;

  /**
   * How this retailer's runner wants members to set their accounts up, shown above their profiles
   * here from before they have any. For what the page can't enforce or work out for itself: a rule
   * the bot needs is a field of its own.
   */
  accountAdvice?: string;

  /**
   * Whether a member can add RAFFLE-ONLY logins here: an email and a password, entered in this
   * retailer's raffles and nothing else -- no address, no card, never run for a product.
   *
   * Target, since Shikari learned to enter a drawing with an account alone (2026-12-20). Its
   * members still enter their full profiles as before; a raffle-only login is one more entry
   * beside them that didn't cost a card and an address to set up. Stored as a login with no
   * profile (VaultAccount.raffleOnly), offered on the raffle sign-up next to the profiles, and
   * entered by the Shikari export with an account-only Draw task.
   *
   * Only on a retailer with raffles, profiles and passwords: a raffle is entered by signing in,
   * and on a login-only retailer every login is already "only" a login. A test pins it.
   *
   * Unset: no raffle-only logins.
   */
  raffleOnlyLogins?: boolean;

  /**
   * Which of this retailer's CANCELLATIONS flag a profile, by the policy it gave -- set where
   * only some should. Lowercase.
   *
   * A failed checkout flags the profile it ran on (lib/vault/failure-flags.ts), and on most
   * retailers every one should. Target is the exception: it cancels orders after checkout under
   * a policy, and only some of those say anything about the profile. "Item Demand" and
   * "Reseller" are Target judging the account or the address; "Quantity Limit" only means the
   * member has checked out as many as Target allows them, which is nothing wrong with the
   * profile (the operator, 2026-11-13). So Target lists the two that flag, and the rest of its
   * cancellations -- Quantity Limit, Other, one with no reason, any policy it adds later --
   * don't.
   *
   * Only cancellations are filtered: a failure that isn't one -- a declined card, a checkout
   * error -- flags here like anywhere. Every failure is still stored either way; this decides
   * only what counts toward a flag, when flags are counted, so changing it needs no data fix.
   * The policy is read the same however a vendor words the rest -- see cancellationReason.
   *
   * Unset: every failure flags.
   */
  flaggedCancellations?: readonly string[];
};

const SITES: Record<string, Omit<SiteStyle, "key">> = {
  target: {
    label: "Target",
    tint: "#CC0000",
    logo: "/target-logo.png",
    width: 5400,
    height: 5400,
    profileSoftCap: 5,
    selfServe: true,
    // Only these of its after-checkout cancels flag a profile; a Quantity Limit one just means
    // the member hit their own checkout limit. See flaggedCancellations.
    flaggedCancellations: ["item demand", "reseller"],
    // Its raffles take a login alone too: an email and a password, entered and never run for a
    // product. See raffleOnlyLogins.
    raffleOnlyLogins: true,
  },
  walmart: {
    label: "Walmart",
    tint: "#0071CE",
    logo: "/walmart-logo.png",
    width: 3840,
    height: 2160,
    selfServe: true,
    // Checkout does not complete without one. See requiresPhone.
    requiresPhone: true,
  },
  "pokemon-center": {
    label: "Pokémon Center",
    tint: "#FFCB05",
    logo: "/pokemon-center-logo.png",
    width: 897,
    height: 900,
    // Five on the main bot, as on Target. Was ten until 2026-10.
    profileSoftCap: 5,
    // Guest checkout: no account, so no password and no verification code to read.
    usesAccounts: false,
    usesEmailCodes: false,
    // Runs on Valor, so a profile with no phone keeps exporting as "0" for Valor to fill
    // in at checkout. See botGeneratesPhone.
    botGeneratesPhone: true,
    // Members who run their own Valor here can upload its profile file as it is. See
    // importsValor.
    importsValor: true,
    selfServe: true,
  },
  "best-buy": {
    label: "Best Buy",
    tint: "#FFE000",
    logo: "/best-buy-logo.png",
    width: 1573,
    height: 1008,
    // Valor as well. See botGeneratesPhone.
    botGeneratesPhone: true,
  },
  "sams-club": {
    label: "Sam's Club",
    tint: "#0067A0",
    logo: "/sams-club-logo.png",
    width: 3840,
    height: 2160,
    needsLightBacking: true,
  },
  costco: {
    label: "Costco",
    tint: "#E31837",
    logo: "/costco-logo.png",
    width: 1571,
    height: 1519,
    // No tile: the mark measures 0.2% of pixels below 3:1 on the dark surface and 31.9%
    // on white -- the counter of the C is opaque white, so a white plate is the one
    // backing that would eat half of it.
    //
    // Profiled like Target since 2026-11-09, when Costco's bot started placing the whole
    // order itself: a login plus a full checkout profile, phone optional, no profileSoftCap.
    // Until then it was login-only -- the bot took queue spots signed out and the order was
    // placed by hand from the member's own account -- so it held an email, a password and
    // the card's security code on the account row, and nothing else. A login saved then has
    // no profile behind it, and the member is asked to finish it with an address and a card
    // (see getMemberLogins); it is in no export until they do.
    //
    // chess runs it: he holds the Costco runner role, and a new member's Costco profile goes
    // to him (DEFAULT_RUNNERS, lib/auth/admin-scope.ts). Its fees are his too since 2026-11-20
    // (lib/billing/payees.ts); until then they were the operator's.
    //
    // Still no app password: nothing is known to read a Costco code out of a member's inbox
    // yet. If the bot starts signing in somewhere Costco emails one, delete this line and
    // members are asked for one, as on Target. See usesEmailCodes.
    usesEmailCodes: false,
    selfServe: true,
    // Hidden AIO runs Costco and loads its own CSV, so the export offers that beside AYCD's
    // file. Hidden's "Costco" profile group, off the test profile it exported on 2026-11-19.
    hiddenGroup: { name: "Costco", id: "53815241-3f20-4e10-b987-33c26c671f80" },
  },
  crunchyroll: {
    label: "Crunchyroll",
    // Sampled from the logo itself, so the chip's tint and the mark sitting on it agree.
    tint: "#FF8D0E",
    logo: "/crunchyroll-logo.png",
    width: 3840,
    height: 2160,
    // No tile. 12.6% of the mark is below 3:1 on the dark surface, and all of it is the
    // grey wordmark, which is too small to read at chip size on any backing; the orange
    // symbol that carries the identity clears it. On white it flips to 87.4% -- the
    // orange washes out -- so a plate would sink the part that matters to lift the part
    // that doesn't.
    //
    // Profiled like Target -- a login plus a full checkout profile, phone optional -- but
    // with no profileSoftCap: the main bot runs every one.
    //
    // Its bot never reads a code out of the inbox, so an app password would do nothing.
    // See usesEmailCodes.
    usesEmailCodes: false,
    selfServe: true,
  },
  "premium-bandai": {
    label: "Premium Bandai",
    // The median of the logo's own gold, so the chip and the mark on it agree.
    tint: "#F4C646",
    logo: "/bandai-logo.png",
    width: 394,
    height: 381,
    // No tile. 52.4% of the mark is below 3:1 on the dark surface and 37.6% on white, but
    // the dark part is the badge's own black plate inside its gold frame -- a picture with a
    // backing of its own, like Pokémon Center's, where per-pixel 3:1 is the wrong rule.
    // A light tile would only wash out the gold that outlines it.
    //
    // Profiled like Crunchyroll, which is what the old signup form collected: a P-Bandai
    // login, a full checkout profile, phone optional, no app password asked for.
    //
    // No webhook from this bot reaches us, so /pas run never sees a checkout here -- its fees
    // are issued by hand from the charges page. See PasRun.adHoc.
    usesEmailCodes: false,
    selfServe: true,
  },
  topps: {
    label: "Topps",
    // Sampled from the logo itself, like Crunchyroll's.
    tint: "#D71921",
    logo: "/topps-logo.png",
    width: 1280,
    height: 613,
    // No tile. 0.3% of the mark is below 3:1 on the dark surface and 40.0% on white: the
    // letters sit on an opaque white plate of their own, like Costco's counter, so a light
    // tile is the one backing that would erase it.
    //
    // Profiled like Target: a login plus a full checkout profile, phone optional, and an
    // app password -- Alpine reads the code Topps emails at login, so usesEmailCodes stays
    // unset. No profileSoftCap, as on Crunchyroll.
    //
    // CrispHeinz's Makebot names the store by its domain -- "shop.topps.com" for the US
    // store, "shop-uk.topps.com" for the UK one -- and siteKey folds both into this key. It
    // loads its own profile CSV and mailbox lines: see makebot.
    //
    // One account per address, with up to five cards on it. See profilesPerAccount. The rest of
    // the advice is CrispHeinz's as well: a dotted Gmail address is not the account's email, so
    // he was correcting them by hand, and a jigged address has to age before it checks out.
    makebot: true,
    profilesPerAccount: 5,
    accountAdvice:
      "Topps cancels orders past its limits, so use one account per address. Up to 5 profiles can share an account: the same email and address, with a different card on each. Use the account’s exact email every time, not a version with dots added. Real addresses run first. Jigged ones need time to age, and may sit out some drops.",
    selfServe: true,
  },
  mattel: {
    label: "Mattel",
    tint: "#E3000B",
    logo: "/mattel-logo.png",
    width: 1280,
    height: 1284,
    // No tile. 0.7% of the mark is below 3:1 on the dark surface and 12.5% on white -- all
    // of it the white wordmark, which reads against the red burst around it either way.
    //
    // Valor calls the store "Mattel Creations", which siteKey folds into this key. A full
    // checkout profile, phone optional, no app password -- and of the login, only its email:
    // chess's Valor needs the address a member's account is registered to, never the
    // password. See storesPassword. It runs on Valor, so a missing phone exports as "0".
    //
    // What does matter per account is Red Line Club, Mattel's paid membership: members
    // with it and without it are exported, and loaded, as separate sets. See membership.
    usesEmailCodes: false,
    storesPassword: false,
    membership: {
      name: "Red Line Club",
      short: "RLC",
      hint: "Bought separately from Mattel, and usually needed for the limited drops.",
    },
    botGeneratesPhone: true,
    selfServe: true,
  },
  menards: {
    label: "Menards",
    // The middle stripe of the logo's own swoosh. See the header for why not its red or
    // its yellow.
    tint: "#F58220",
    logo: "/menards-logo.png",
    width: 4700,
    height: 2000,
    // No tile. 47.7% of the mark is below 3:1 on the dark surface and 49.3% on white: the
    // white letters sit inside a thick black outline of their own, so either backing sinks
    // half of it. Bare, the outline merges into the surface and the letters, which carry
    // the name, stand out.
    //
    // Guest checkout, like Pokémon Center: no account, so no password and no code to read,
    // only the email the order goes to. chess runs every Menards profile -- he is its payee,
    // so a new member's profile goes to him (see pickDefaultAssignee).
    usesAccounts: false,
    usesEmailCodes: false,
    selfServe: true,
  },
};

/**
 * Keys a vendor's spelling normalizes to that are not the retailer's own, and the key they
 * mean.
 *
 * Valor reports Mattel as "Mattel Creations", the store's full name, which normalizes to
 * "mattel-creations". Every lookup here keys it "mattel" -- and so does the bot's payee
 * table, so without this a Mattel checkout would chip as an unknown retailer and, worse,
 * bill as the operator's rather than chess's.
 *
 * A store on a SUBDOMAIN needs no entry here: siteKey drops the subdomain itself, so
 * Makebot's "shop.topps.com" and "shop-uk.topps.com" both reach "topps". An entry per
 * storefront is how the UK store was aliased and the US one, which Makebot reported for the
 * first time on 2026-11-04, was not.
 *
 * A Map rather than an object literal, so a key like "toString" can never resolve to
 * something inherited. Kept in step with the bot's port (okie-aco-mirror/src/pas/sites.js).
 */
const KEY_ALIASES: ReadonlyMap<string, string> = new Map([["mattel-creations", "mattel"]]);

/** Every retailer we can check out on, for the supported-sites section. */
export function supportedSites(): SiteStyle[] {
  return Object.entries(SITES).map(([key, value]) => ({ key, ...value }));
}

/**
 * Whether this is a retailer we know about at all.
 *
 * THE ONE ALLOWLIST every write path checks. `saveProfile` and the AYCD import each kept
 * their own hardcoded `Set` of five keys, which is the shape of duplication this file
 * exists to avoid: adding Costco to the table would have left both of them rejecting it,
 * and the failure is a member being told "Unknown retailer" about a chip the same code
 * had just rendered for them.
 *
 * Deliberately NOT `siteStyle(site).logo !== ""` or any other property probe --
 * `siteStyle` answers for every string on purpose, so a probe would accept anything.
 */
export function isKnownSite(site: string | null | undefined): boolean {
  return Object.hasOwn(SITES, siteKey(site));
}

/**
 * Whether this retailer has logins, and therefore passwords.
 *
 * Read by BOTH the profile form and the save action. The action is the one that
 * matters -- the form only decides what to render, and a crafted POST doesn't care.
 */
export function siteUsesAccounts(site: string | null | undefined): boolean {
  return siteStyle(site).usesAccounts !== false;
}

/**
 * Whether a login here keeps its password.
 *
 * Read by the profile form, the save action, the AYCD import and the accounts export --
 * the form decides what to render, and the rest are what a crafted POST or a hand-typed
 * URL has to get past. False on a guest-checkout retailer, which has no login at all, and
 * on one where only the account's address is needed. See `storesPassword`.
 */
export function siteStoresPassword(site: string | null | undefined): boolean {
  return siteUsesAccounts(site) && siteStyle(site).storesPassword !== false;
}

/**
 * The membership this retailer gates its drops behind, or null when it has none.
 *
 * Read by the profile form and the save action, which ask for it, and by the admin page and
 * the export, which split on it. See `membership`.
 */
export function siteMembership(
  site: string | null | undefined,
): { name: string; short: string; hint: string } | null {
  return siteStyle(site).membership ?? null;
}

/**
 * Whether this retailer stores a full checkout profile, or only a login.
 *
 * Read by every surface that assumes a card and an address exist: the member's profile
 * form and save action, the AYCD export and import, and the admin table. See
 * `usesProfiles` for what a login-only retailer stores instead.
 */
export function siteUsesProfiles(site: string | null | undefined): boolean {
  return siteStyle(site).usesProfiles !== false;
}

/**
 * Whether a login on this retailer carries the card's security code.
 *
 * Read by BOTH the login form and the save action, for the reason every other flag here
 * says twice: the form decides what to render, and the action is the one a crafted POST
 * has to get past. See `storesCardCvv`.
 */
export function siteStoresCardCvv(site: string | null | undefined): boolean {
  return siteStyle(site).storesCardCvv === true;
}

/**
 * Whether a change on this retailer is in use the moment it is saved.
 *
 * Read by `recordChange`, which stamps such a change applied on arrival rather than
 * leaving it in the operator's queue. Declared on the retailer rather than passed in by
 * each caller so a new write path cannot forget it -- see `changesApplyImmediately`.
 *
 * A null site (an app password, a forwarding rule) is NOT immediate: those do reach the
 * bot, and they are the changes members most need to see confirmed.
 */
export function siteChangesApplyImmediately(site: string | null | undefined): boolean {
  if (!site) return false;
  return siteStyle(site).changesApplyImmediately === true;
}

/**
 * Whether a profile on this retailer must carry a phone number.
 *
 * Read by BOTH the profile form and the save action, for the same reason as
 * `siteUsesAccounts`: the form decides what to render, the action is what actually holds.
 */
export function siteRequiresPhone(site: string | null | undefined): boolean {
  return siteStyle(site).requiresPhone === true;
}

/**
 * Whether a profile here with no phone exports as Valor's "0" rather than a generated
 * number. Read by the AYCD export -- see `botGeneratesPhone`.
 */
export function siteBotGeneratesPhone(site: string | null | undefined): boolean {
  return siteStyle(site).botGeneratesPhone === true;
}

/**
 * Whether a member's upload here may be a Valor profile export rather than AYCD's.
 *
 * Read by BOTH the import form, which says so, and the import action, which is what a
 * crafted POST has to get past. See `importsValor`.
 */
export function siteImportsValor(site: string | null | undefined): boolean {
  return siteStyle(site).importsValor === true;
}

/**
 * Hidden's profile group for this retailer, or null where its export is AYCD's file only.
 *
 * Read by the export route, which files every row of a Hidden CSV under it, and -- through
 * siteProfileFormats -- by the profiles page, which offers the Hidden format only where there
 * is one. See `hiddenGroup`.
 */
export function siteHiddenGroup(
  site: string | null | undefined,
): { name: string; id: string } | null {
  return siteStyle(site).hiddenGroup ?? null;
}

/**
 * Whether this retailer's bot loads Makebot's own files. Read by the export route, which
 * refuses them anywhere else, and by the profiles page, which offers them. See `makebot`.
 */
export function siteUsesMakebot(site: string | null | undefined): boolean {
  return siteStyle(site).makebot === true;
}

/**
 * Whether members can add raffle-only logins here. Read by the profiles page, which offers them,
 * by the login actions, which a crafted POST has to get past, and by the raffle sign-up. See
 * `raffleOnlyLogins`.
 */
export function siteTakesRaffleLogins(site: string | null | undefined): boolean {
  return siteStyle(site).raffleOnlyLogins === true;
}

/** How many profiles may share one login here: one, unless the retailer says more. See `profilesPerAccount`. */
export function siteProfilesPerAccount(site: string | null | undefined): number {
  return siteStyle(site).profilesPerAccount ?? 1;
}

/**
 * The cancellation policies that flag a profile on this retailer, or null where every failure
 * does. Read when flags are counted, and by the failure ingest's report -- see
 * `flaggedCancellations`.
 */
export function siteFlaggedCancellations(
  site: string | null | undefined,
): readonly string[] | null {
  return siteStyle(site).flaggedCancellations ?? null;
}

/**
 * Retailers to offer a member who has no profile there yet.
 *
 * Read by the profiles page so the retailer picker is never limited to what a member
 * already owns. Declared on the retailer itself rather than listed in the page, so
 * bringing one online is a single edit next to its label instead of a second list
 * somewhere else that quietly falls out of step.
 */
export function selfServeSiteKeys(): string[] {
  return Object.entries(SITES)
    .filter(([, value]) => value.selfServe)
    .map(([key]) => key);
}

/**
 * Retailers where we hold a login and nothing else.
 *
 * The complement of "has profiles", derived from the same flag rather than listed
 * separately, so a retailer cannot end up in one list and not the other. Read by the
 * queries that go looking for accounts with no profile behind them.
 */
export function loginOnlySiteKeys(): string[] {
  return Object.entries(SITES)
    .filter(([, value]) => value.usesProfiles === false)
    .map(([key]) => key);
}

/**
 * Vendor bots spell the same retailer differently ("Pokemon Center US" vs
 * "Pokemon Center", "https://www.target.com" from Hidden's Site field, "shop.topps.com"
 * from Makebot's), so match on a normalized key rather than the raw string. A spelling
 * that normalizes to some other key entirely ("Mattel Creations") is mapped back onto the
 * retailer's -- see KEY_ALIASES.
 */
export function siteKey(site: string | null | undefined): string {
  if (!site) return "unknown";
  const key = String(site)
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    // A domain loses its subdomains: "shop.topps.com" and "shop-uk.topps.com" are both
    // Topps. Only a domain at the very start counts, so a store name with a space in it
    // never matches, and nothing in a path after the domain does either.
    .replace(/^(?:[a-z0-9-]+\.)+(?=[a-z0-9-]+\.(?:com|net|org)\b)/, "")
    .replace(/\.(com|net|org)\b.*$/, "")
    // Apostrophes are dropped, not treated as separators: "Sam's Club" has to reach
    // "sams-club", and turning the apostrophe into a space yields "sam-s-club", which
    // matches no entry and silently falls through to the unknown-retailer chip.
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+(us|usa)$/, "")
    .trim()
    .replace(/\s+/g, "-");
  return KEY_ALIASES.get(key) ?? key;
}

export function siteStyle(site: string | null | undefined): SiteStyle {
  const key = siteKey(site);
  const known = SITES[key];
  if (known) return { key, ...known };

  // Unknown retailer: neutral chip, still labelled. New sites appear without warning
  // when a vendor bot adds one, and that must never render as a broken image.
  return { key, label: site ?? "Unknown", tint: "#A6A6A6", logo: "", width: 1, height: 1 };
}

/**
 * Rows split by retailer, in the order each retailer first appears.
 *
 * Grouped by siteKey, never by the raw string: one Topps drop reaches us as "Topps US" from
 * Alpine and as "shop.topps.com" from Makebot, and grouping on the string showed it as two
 * drops. Each group keeps the spelling its first row used, which is enough for a chip --
 * siteStyle reads any of them the same. Rows with no site at all form one group, with a null
 * `site` and an empty `key`.
 */
export function groupBySite<T extends { site: string | null }>(
  rows: readonly T[],
): { key: string; site: string | null; rows: T[] }[] {
  const groups = new Map<string, { key: string; site: string | null; rows: T[] }>();
  for (const row of rows) {
    const key = row.site ? siteKey(row.site) : "";
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { key, site: row.site || null, rows: [row] });
  }
  return [...groups.values()];
}

/** First letter of each word, max 2 — the fallback when no logo file exists. */
/**
 * The retailer most of these were bought from, for the one logo a drop's row has room for.
 * Null when none of them says.
 */
export function mainSite(
  rows: readonly { site: string | null; quantity: number }[],
): string | null {
  const units = new Map<string, number>();
  for (const { site, quantity } of rows) {
    if (site) units.set(siteKey(site), (units.get(siteKey(site)) ?? 0) + quantity);
  }
  return [...units].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export function siteMonogram(label: string): string {
  return label
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Ink or white for a label sitting INSIDE a coloured fill, chosen by the fill's
 * luminance. Measured on the actual tints: hardcoding ink would fail on Target
 * (3.18:1) and Walmart (3.79:1), while white fails on both yellows (1.5:1, 1.3:1).
 * Picking per-fill clears 4.5:1 on all of them.
 */
export function onTint(hex: string): "#121212" | "#FFFFFF" {
  const rgb = hex.replace("#", "");
  const channel = (i: number) => {
    const v = parseInt(rgb.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  // Cross-over is where contrast against black and white are equal.
  return luminance > 0.179 ? "#121212" : "#FFFFFF";
}
