import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Okie ACO stores, how it is protected, and what it never collects.",
};

/**
 * DRAFT — describes what the system actually does, not a template. Every claim is
 * checkable against the code:
 *
 *   "no email"            src/lib/auth/index.ts requests `identify guilds.members.read`
 *   "no OAuth tokens"     src/lib/auth/adapter.ts linkAccount, covered by adapter.test.ts
 *   "secrets encrypted"   src/lib/vault/crypto.ts, AES-256-GCM per field
 *   "cards never shown"   card_number_enc / card_cvv_enc are decrypted only by the exports, and
 *                         by moveCard (src/lib/vault/card-secrets.ts), which re-encrypts a card
 *                         between a profile and the address book and returns nothing
 *   "address book"        saved_addresses / saved_cards: read only by the owner's own pages
 *                         (db/queries/address-book.ts), in no export, never sent to a bot
 *   "failed checkouts"    checkout_failures, posted by the bot (api/bot/failures)
 *   "your own export"     src/app/api/vault/export/route.ts, the signed-in member's rows only
 *   "reveals are logged"  vault_reveals table, written before the decrypt
 *   "exports are logged"  vault_exports table
 *   "totals are delayed"  PUBLIC_DELAY_MS in src/db/queries/public.ts
 *   "totals are anonymous" getRecentDrops selects no member-identifying column, and
 *                         getCheckoutTotals counts members inside the database
 *   "Services can open"   getGenRequestFor (db/queries/services.ts): any request of the kinds the
 *                         viewer works (genKindsOf, lib/auth/staff.ts) -- Services the Services
 *                         role's, Premium Bandai peacemaker's alone (BANDAI_GEN_ID)
 *   "sellers"             staffFlagsFor (lib/auth/staff.ts): the Team or Marketplace Seller role
 *   "Target logins"       gen_requests.target_accounts_enc, decrypted only by revealGenResults
 *                         (lib/services/actions.ts), which logs to vault_reveals first
 *   "Bandai logins"       gen_requests.bandai_logins_enc / bandai_emails_enc, the same way
 *   "no inbox for Bandai" revealGenMailboxPassword (lib/services/staff-actions.ts) and the request
 *                         page's IMAP settings: Services requests only
 *   "a copy for the claim" market_claims, filled by claimListings / changeClaimCheckout
 *                         (lib/marketplace/actions.ts) and re-encrypted for that table
 *   "follows what it came from" carryEditsToClaims (lib/marketplace/claim-refresh.ts), called by
 *                         the vault, address book and import saves; CLAIMED claims only
 *   "the seller alone"    revealClaimCard (lib/marketplace/seller-actions.ts) and
 *                         api/marketplace/export: both `where` the seller's own id, admins included
 *   "erased"              progress.ts (ordered), cancelClaim (cancelled), api/bot/tick (14 days
 *                         from market_claims.checkout_chosen_at)
 *   "read-only, unread"   lib/marketplace/imap-read.ts: EXAMINE and BODY.PEEK, retailer senders
 *                         only, since the oldest open claim and 45 days at most (tracking.ts), or
 *                         the last WIN_LOOKBACK_DAYS for Fetch orders (win-finder.ts)
 *   "the spam folder"     imap-read.ts again: one LIST of the folder names, none kept, to find the
 *                         folder marked \Junk or named Spam/Junk/Bulk (spamFolderOf); its name is
 *                         kept only as the key of its read mark (seller_mailboxes.read_through)
 *   "up to ten"           MAX_SELLER_MAILBOXES (lib/marketplace/tracking.ts)
 *   "what it keeps"       market_claims order fields + market_claim_events; never the email
 *   "only then"           fetchSellerWins (lib/marketplace/win-actions.ts) is the only caller of
 *                         findSellerWins, and returns what it found without writing it anywhere
 *   "a fingerprint"       market_listings.win_email_key: winEmailKey (win-finder.ts), a hash of
 *                         the email's Message-ID, written only by listFoundWins
 *   "DMs kept"            discord_dms, written by sendRecordedDm (lib/discord/dm.ts)
 *   "your ACO orders"     lib/orders/tracking.ts: the mailboxes of the member's Target and Pokémon
 *                         Center logins (trackedMailboxes), read by imap-read.ts as above; a Target
 *                         email is downloaded only when its subject names one of the member's open
 *                         orders (chooseOrderEmails); kept in checkout_orders + checkout_order_emails
 *   "switch it off"       setOrderTracking (lib/orders/actions.ts): deletes checkout_orders and the
 *                         read marks (email_credentials.orders_read_through)
 *   "isn't tried again"   email_credentials.orders_refused_at / orders_wait_until, and
 *                         seller_mailboxes.refused_at / wait_until (readSellerInbox)
 *
 * The vault section below replaced a flat "we never store card numbers", which stopped
 * being true the moment profile storage shipped. If what is stored changes again, this
 * page changes with it -- a privacy policy that lags the schema is worse than none.
 */
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy" lastUpdated="23 December 2026">
      <p>
        Okie ACO is a small, Oklahoma-run Discord community. This page describes exactly what the
        website and the Discord bot store about you, how it is protected, and what they deliberately
        do not collect.
      </p>

      <h2>What we collect when you sign in</h2>
      <p>
        Signing in uses Discord&rsquo;s OAuth with two permissions and no others:{" "}
        <strong>identify</strong>, and <strong>guilds.members.read</strong> scoped to the Okie ACO
        server alone. From those we store your Discord user ID, username, display name, avatar, your
        roles in this server, and when you joined it.
      </p>
      <p>
        <strong>We do not request or store your email address for sign-in.</strong> We also do not
        request the list of other servers you are in — the permission we use returns your membership
        in this one server only. Discord issues an access token during sign-in; we discard it rather
        than saving it, because nothing here ever acts on Discord as you.
      </p>

      <h2>Your checkout profiles and accounts</h2>
      <p>
        If you use the profile manager, we store what a checkout needs: your retailer account email
        and password, your name and phone number, your shipping and billing addresses, and your card
        number, expiry date, and security code. You choose to put this here so that drops can run
        without you sending details over again each time.
      </p>
      <p>
        <strong>
          Card numbers, security codes, and account passwords are encrypted before they reach the
          database
        </strong>
        , each with its own AES-256-GCM envelope. The key is held separately from the data and is
        never stored alongside it, so a copy of the database on its own is unreadable.
      </p>
      <p>
        <strong>Card numbers and security codes are never shown on screen.</strong> Once saved, they
        can be replaced but not displayed again — not on your own page, and not on the staff page
        either. What anyone sees is the card brand, the last four digits, and the expiry. They are
        decrypted only for an export: when staff load them into the checkout bots, or when you
        download your own profiles as an AYCD file to use elsewhere. Every export is logged with who
        ran it, when, and how many records it covered. A file you download holds your full card
        details in plain text, so keep it somewhere safe. The one exception is a card you hand to a
        Marketplace seller by claiming a win — see the Marketplace, below.
      </p>
      <p>
        <strong>Your address book</strong> — addresses and cards you save to fill new profiles from
        — is stored the same way: card numbers and security codes encrypted, and never shown again.
        Only you can see it. The address book itself is in no export and never goes to a checkout
        bot; a card in it is copied, on our server, only when you choose it — into a profile, or
        into a Marketplace claim.
      </p>
      <p>
        <strong>App passwords are the one exception.</strong> You can reveal your own, and
        staff can reveal yours, because an app password is issued by your email provider for a
        single application and you can revoke it at any time from your provider&rsquo;s account
        settings — which is not true of a card number. Nothing is decrypted until someone clicks to
        reveal it, and each reveal is recorded with who did it, whose password it was, and when.
      </p>
      <p>
        Being straight about the limit: this data has to be decryptable, because the bots need it to
        check out for you. Encryption protects you against a stolen copy of the database. It does
        not protect against someone who compromises the running service itself. If you would rather
        not have card details stored, you can use the profile manager for everything else and give
        Okie staff the card another way.
      </p>
      <p>
        Your card details are never sold, shared, or sent anywhere except the retailer&rsquo;s own
        checkout. We are not a payment processor and we never charge your card — the retailer does,
        and our fee is billed separately.
      </p>

      <h2>App passwords</h2>
      <p>
        If you add an app password for your email, it is encrypted the same way and used for two
        things: reading the verification codes retailers send during a checkout, so nobody has to
        chase you for a code mid-drop; and following your ACO orders, below. An app password is
        separate from your real password and you can revoke it at any time from your email
        provider, without changing anything else about your account.
      </p>

      <h2>Following your ACO orders</h2>
      <p>
        Your dashboard shows where your Target and Pokémon Center orders are — ordered, shipped,
        delivered — from the retailers&rsquo; own emails. It reads the mailboxes your Target and
        Pokémon Center logins&rsquo; emails arrive in (the ones with an app password here, or that
        they forward into) every three hours while one of those orders is on its way, and whenever
        you press Check for updates. Each read is read-only: it asks your mail server only for mail
        from Target and Pokémon Center since your oldest open order (45 days back at most), in your
        inbox and spam folder, opens only the order emails — from Target, only the ones about orders
        our bots placed for you — and leaves them all unread. To find the spam folder it asks for
        your mailbox&rsquo;s list of folder names, and keeps none of them.
      </p>
      <p>
        From each email it keeps how far the order has got, the carrier, tracking number and link,
        when it&rsquo;s due (&ldquo;Arrives Thu, Nov 12&rdquo;), whether Target called it a preorder,
        and the email&rsquo;s date and ID so it is never used twice — never the email itself. To pick
        up where it left off, it also keeps how far into each mailbox&rsquo;s inbox and spam folder
        it has read. It is shown to you, on your dashboard. When an order ships, is delivered, or runs late, the Okie bot DMs
        you.
      </p>
      <p>
        It is on for every member with an app password, and you can switch it off on your
        dashboard: nothing more is read for it, no more DMs are sent, and what it found is deleted.
        If your mail server refuses the app password, it isn&rsquo;t tried again until you save a
        new one; if the server asks us to slow down, it&rsquo;s left alone for a few hours.
      </p>

      <h2>What we collect when you check out</h2>
      <p>
        When a bot checks out on your behalf we record the product, quantity, retailer, time, and
        the checkout profile the order was placed under. Those records are linked to your Discord
        account so your dashboard can show them.
      </p>
      <p>
        When a checkout fails or an order is cancelled, we record the retailer, the time, the
        profile, the product, and the reason the bot gave — and nothing about the card or account it
        used. It is how a profile gets flagged on your profiles page, so you know to check its
        details.
      </p>

      <h2>Billing records</h2>
      <p>
        For each billing run we keep the itemized fees, the total, any discount applied, and the
        exact text of the message sent to you. That message text is kept specifically so the website
        and your DMs can never disagree about what you were asked to pay.
      </p>

      <h2>Account requests</h2>
      <p>
        If you ask the team to make accounts for you, we store your request: the services you picked,
        how many, the price you were quoted, any note you leave, and — if you bring your own email
        addresses — that list. A post in Okie&rsquo;s #aco-notifications channel names you, what you
        asked for, and the total, and everyone on the team with the Services role can open the
        request so that one of them can claim it.
      </p>
      <p>
        The team member who claims it enters what they make there. Hide My Email addresses are
        stored as they are, like the email on any retailer login.{" "}
        <strong>The Target logins include passwords, so they are encrypted</strong> the same way as
        yours, and decrypted only when someone opens them: you, once the request is complete; the
        team member who made them; or an Okie admin. Each opening is recorded with who did it and
        when.
      </p>
      <p>
        The site never asks for your Apple ID or iCloud password — anything to do with your iCloud is
        arranged directly with the team member on Discord. Nothing made for you becomes a checkout
        profile unless you add it yourself.
      </p>
      <p>
        Premium Bandai accounts are made by one team member, on email accounts they provide. A
        request for them stores only how many you asked for, the price, and any note; that
        person is sent a DM naming you, how many, and the total, and nobody else on the team works
        them. They enter
        each account&rsquo;s Premium Bandai login and the login for its email account.{" "}
        <strong>Both include passwords, so both are encrypted</strong> like the Target logins, and
        opened the same way: by you once the request is complete, by them, or by an Okie admin, with
        each opening recorded. They never see the inboxes or app passwords you&rsquo;ve saved here.
      </p>

      <h2>The Marketplace</h2>
      <p>
        Sellers — the Okie team, and members we&rsquo;ve given the Marketplace Seller role — list
        raffle wins, Pokémon Center invitations and Premium Bandai lottery wins from their own
        accounts for members to claim.
        Every member can see a listing, its seller, and how that seller takes payment, and
        #marketplace announces each new listing and each claim — a claim by the buyer&rsquo;s name,
        the product, and the seller.
      </p>
      <p>
        <strong>Claiming a win hands your checkout details to one person: the seller.</strong> You
        pick a profile, or an address and card from your address book, and a copy of its name, phone
        number, addresses, and card — plus the profile&rsquo;s account email, for reference — is made
        for that claim on our server. The copy&rsquo;s card number and security code are encrypted like
        the originals, and the seller is the only person who can open them: to reveal the card and
        type it into the retailer&rsquo;s checkout, or to download the claim as a profile file for
        their bot. Each reveal and each download is logged with who did it, when, and whose card it was.
        An Okie admin can read a claim to help sort out a problem, but cannot see its card.
      </p>
      <p>
        Until the order is placed, the copy follows what it came from: when you save a change to
        that profile, or to that address or card, the change is copied onto the claim too, and the
        seller is told. You can also switch the claim to another profile, or another address and
        card, which replaces the copy. A claim never changes the profile or address book entry it
        came from.
      </p>
      <p>
        The copy&rsquo;s card number and security code are erased as soon as the order is placed or
        the claim is cancelled, or 14 days after you last chose it if it is never ordered. The brand
        and last four digits stay, so both of you can still tell which card it was.
      </p>
      <p>
        <strong>Following your order.</strong> A seller can connect the mailboxes their winning
        accounts&rsquo; emails arrive in — up to ten — each with an app password (or, for a mailbox
        on the seller&rsquo;s own mail server, that mailbox&rsquo;s password) that is encrypted like
        yours and never shown again. About once an hour, when the seller presses Update tracking, or
        when you press Check for updates on your claim, the site reads each mailbox&rsquo;s inbox
        and spam folder (retailer mail often lands in spam) read-only: it asks each mail server only
        for mail from Target and Pokémon Center since the seller&rsquo;s oldest open claim (45 days
        back at most), opens only the ones that look like order emails, and leaves them all unread.
        To find the spam folder it asks for the mailbox&rsquo;s list of folder names, and keeps none
        of them.
        To tell which claim an email is
        about, it compares it with the claim&rsquo;s order and tracking numbers, the winning account,
        and the ship-to last name, house number, and ZIP code. From each email it keeps the order
        number, what the order came to, carrier, tracking number and link, the subject line, the
        date, how far the order has got, when it&rsquo;s due (&ldquo;Arrives Thu, Nov 12&rdquo;), and whether Target called it a
        preorder — never the email itself. To pick up where it left off, it also keeps how far into
        each mailbox&rsquo;s inbox and spam folder it has read. That history is visible to you, the
        seller, and Okie admins.
        Premium Bandai&rsquo;s order emails aren&rsquo;t read: its seller updates those claims by hand.
        A mailbox whose password is refused isn&rsquo;t tried again until the seller saves a new one.
      </p>
      <p>
        <strong>Finding wins to list.</strong> When a seller presses Fetch orders — and only then —
        the site reads the same mailboxes, inbox and spam folder, the same read-only way, for mail
        from Target, Pokémon Center and Premium Bandai from the last 10 days, opens only the emails
        whose subject looks like a win, and leaves them all unread. What it finds — the retailer,
        the winning account, the product, how many, when it has to be bought by, and the subject
        line — is shown to that seller alone, and isn&rsquo;t kept. Only a win the seller then
        lists is: as its listing, with the winning account just as if they&rsquo;d typed it in,
        and a fingerprint of the email so the same win can&rsquo;t be listed twice.
      </p>

      <h2>Messages from the Okie bot</h2>
      <p>
        For account requests and Marketplace claims, the Okie bot sends you DMs: when someone
        claims your request and how to pay them, when it is done, when your order is placed, and —
        if the seller&rsquo;s order emails are connected — when it ships and arrives. While order
        tracking is on, it also DMs you when one of your ACO orders ships, is delivered, or runs
        late. We keep the exact text of each, who it went to, and whether Discord delivered it, for
        the same reason we keep billing messages.
      </p>
      <p>
        If you are on the team or sell on the Marketplace, the payment handles you save are shown to
        members: on your Marketplace listings and claims, and to anyone whose account request you
        claim.
      </p>

      <h2>The home page</h2>
      <p>
        The home page shows two things to anyone, including people who are not members: how many
        checkouts, items and members we have had in total, and recent drops, with the retailer, the
        date, and how many of each product we checked out. Those totals are{" "}
        <strong>anonymous</strong> — they are only ever counts, with no name, no profile, and no
        Discord ID, so there is nothing there to attribute to you. They are also delayed by 30
        minutes, and never show fees or dollar amounts.
      </p>
      <p>
        If you would rather your checkouts were left out of those totals, message Okie staff on
        Discord and we&rsquo;ll switch it off for your account.
      </p>

      <h2>Cookies</h2>
      <p>
        One cookie, holding your session. It exists so you stay signed in and is deleted when you
        sign out. No analytics, no advertising, no third-party trackers.
      </p>

      <h2>Who else sees this</h2>
      <p>
        Nobody outside Okie ACO. Your data is not sold, rented, or shared with third parties. It
        lives in a private database we run on Google Cloud. Okie staff can see your profile details
        in order to run drops and fix problems, and can export them into the checkout bots — but not
        the card numbers, security codes, or passwords, which stay unreadable in the interface and
        are logged whenever they are exported. The Services team sees the account requests you
        make, the team member who makes Premium Bandai accounts sees your requests for those, and the
        seller of a Marketplace win you claim sees the checkout details you chose for it, as
        described above.
      </p>

      <h2>Changing and deleting</h2>
      <p>
        You can edit or delete any profile or account from the profile manager at any time, and
        deleting one removes its stored secrets with it. To have your whole account and its data
        deleted, message Okie staff on Discord. Checkout and billing records are kept as long as
        Okie ACO runs, because they are the record of what you were charged, and records for fees
        already paid may be retained as proof of the transaction. The same goes for account
        requests and Marketplace claims; you can cancel an account request yourself until someone
        claims it.
      </p>

      <h2>Changes</h2>
      <p>
        If this page changes in a way that affects what is collected or how it is protected, it will
        be announced in the Discord server rather than quietly edited.
      </p>
    </LegalPage>
  );
}
