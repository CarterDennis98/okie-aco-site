/**
 * Who a checkout's fee is owed to, as a charge's breakdown reads it.
 *
 * By retailer, as the bot bills -- except on Pokémon Center, where chess and CrispHeinz run
 * drops on their own Valors and what their bots check out is theirs. The bot reads that off a
 * post's Runner field; the site off the channel the checkout came in on, which is where the
 * bot got the Runner from. The two must agree, or a charge lists orders it didn't bill.
 */
import { describe, expect, it } from "vitest";
import { billCoversCheckout, payeeForCheckout } from "@/lib/billing/payees";

const OPERATOR = "235941044460584960";
const CHESS = "397045810996576266";
const CRISP = "1099014657127223417";

// Source channels, from SOURCE_CHANNELS_BOT_CHECKOUTS in the bot's config.js.
const OPERATOR_VALOR = "1420180854617018399";
const CHESS_VALOR = "1554271999847698482";
const CRISP_VALOR = "1557772671293591583";
const CHESS_STELLAR = "1552094259942002728";

const pkc = (discordChannelId: string) => ({ site: "Pokemon Center US", discordChannelId });

describe("payeeForCheckout", () => {
  it("owes a Pokémon Center checkout to whoever's Valor placed it", () => {
    expect(payeeForCheckout(pkc(CHESS_VALOR))?.id).toBe(CHESS);
    expect(payeeForCheckout(pkc(CRISP_VALOR))?.id).toBe(CRISP);
    // Any of a runner's channels: chess on Stellar is still chess.
    expect(payeeForCheckout(pkc(CHESS_STELLAR))?.id).toBe(CHESS);
  });

  it("leaves the operator's own bots' Pokémon Center checkouts with the operator", () => {
    expect(payeeForCheckout(pkc(OPERATOR_VALOR))).toBeNull();
    expect(payeeForCheckout(pkc("999900000000000080"))).toBeNull();
    // An inherited key is no channel.
    expect(payeeForCheckout(pkc("constructor"))).toBeNull();
  });

  it("goes by the retailer everywhere else, whoever's bot it was", () => {
    expect(payeeForCheckout({ site: "Target", discordChannelId: CHESS_VALOR })).toBeNull();
    expect(payeeForCheckout({ site: "crunchyroll", discordChannelId: OPERATOR_VALOR })?.id).toBe(
      CHESS,
    );
    expect(payeeForCheckout({ site: "Topps US", discordChannelId: CHESS_VALOR })?.id).toBe(CRISP);
  });
});

describe("billCoversCheckout", () => {
  it("puts each Pokémon Center order on the bill of the person whose bot placed it", () => {
    expect(billCoversCheckout(CHESS, pkc(CHESS_VALOR))).toBe(true);
    expect(billCoversCheckout(CRISP, pkc(CHESS_VALOR))).toBe(false);
    expect(billCoversCheckout(OPERATOR, pkc(CHESS_VALOR))).toBe(false);

    expect(billCoversCheckout(OPERATOR, pkc(OPERATOR_VALOR))).toBe(true);
    expect(billCoversCheckout(CHESS, pkc(OPERATOR_VALOR))).toBe(false);
  });

  it("splits every other retailer exactly as before", () => {
    const target = { site: "Target", discordChannelId: OPERATOR_VALOR };
    const crunchyroll = { site: "crunchyroll", discordChannelId: CHESS_STELLAR };
    expect(billCoversCheckout(OPERATOR, target)).toBe(true);
    expect(billCoversCheckout(CHESS, target)).toBe(false);
    expect(billCoversCheckout(CHESS, crunchyroll)).toBe(true);
    expect(billCoversCheckout(OPERATOR, crunchyroll)).toBe(false);
  });
});
