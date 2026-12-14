import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { config } from "@package/game";
import { makeUser } from "./db";
import { db } from "../src/db";
import { player, starPurchase } from "../src/db/schema";
import { createAccount } from "../src/game/account";
import { inTx } from "../src/game/tx";
import { verifyInitData } from "../src/telegram/initdata";
import { checkPreCheckout, completePayment, GEM_PACKS } from "../src/telegram/stars";
import { telegramIdFromEmail, telegramEmail } from "../src/telegram/auth";

const TOKEN = "123456:TEST-token";

// Builds initData the way Telegram signs it.
function signInitData(fields: Record<string, string>, token = TOKEN) {
  const check = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

describe("telegram initData", () => {
  const now = 1_800_000_000;
  const fields = {
    auth_date: String(now - 60),
    query_id: "AAH",
    user: JSON.stringify({ id: 42, first_name: "Timur", username: "t" }),
  };

  test("accepts data signed with the bot token", () => {
    expect(verifyInitData(signInitData(fields), TOKEN, 86400, now)?.id).toBe(42);
  });
  test("rejects another bot's signature", () => {
    expect(verifyInitData(signInitData(fields, "999:other"), TOKEN, 86400, now)).toBeNull();
  });
  test("rejects edited data", () => {
    const forged = signInitData(fields).replace("%22id%22%3A42", "%22id%22%3A43");
    expect(verifyInitData(forged, TOKEN, 86400, now)).toBeNull();
  });
  test("rejects stale data", () => {
    expect(verifyInitData(signInitData(fields), TOKEN, 30, now)).toBeNull();
  });
  test("maps Telegram ids to auth emails and back", () => {
    expect(telegramIdFromEmail(telegramEmail(7_000_000_001))).toBe(7_000_000_001);
    expect(telegramIdFromEmail("someone@example.com")).toBeNull();
  });
});

describe("telegram stars", () => {
  async function setup() {
    const id = await makeUser();
    await inTx((tx) => createAccount(tx, id, `stars${Math.floor(Math.random() * 1e6)}`, config.avatars[0], { lat: 42.87, lng: 74.57 }));
    const pack = GEM_PACKS[1];
    const [row] = await db
      .insert(starPurchase)
      .values({ playerId: id, pack: pack.id, stars: pack.stars, gems: pack.gems })
      .returning();
    return { id, pack, purchase: row! };
  }
  const gems = async (id: string) => (await db.select().from(player).where(eq(player.id, id)))[0]!.gems;

  test("pre-checkout accepts a pending purchase at its price only", async () => {
    const { pack, purchase } = await setup();
    expect(await checkPreCheckout(purchase.id, "XTR", pack.stars)).toBeNull();
    expect(await checkPreCheckout(purchase.id, "XTR", pack.stars - 1)).not.toBeNull();
    expect(await checkPreCheckout(purchase.id, "USD", pack.stars)).not.toBeNull();
    expect(await checkPreCheckout("not-a-uuid", "XTR", pack.stars)).not.toBeNull();
  });

  test("a payment credits gems exactly once", async () => {
    const { id, pack, purchase } = await setup();
    const before = await gems(id);
    const pay = { currency: "XTR", total_amount: pack.stars, invoice_payload: purchase.id, telegram_payment_charge_id: "charge-1" };
    expect(await db.transaction((tx) => completePayment(tx, pay, 42))).toBe(id);
    expect(await db.transaction((tx) => completePayment(tx, pay, 42))).toBeNull();
    expect(await gems(id)).toBe(before + BigInt(pack.gems));
    expect(await checkPreCheckout(purchase.id, "XTR", pack.stars)).not.toBeNull();
    const [row] = await db.select().from(starPurchase).where(eq(starPurchase.id, purchase.id));
    expect(row!.status).toBe("paid");
    expect(row!.telegramUserId).toBe(42);
  });
});

describe("idea posts in the team chat", () => {
  test("a long idea is clipped to fit Telegram, escaping included", async () => {
    const { ideaBodyForTelegram } = await import("../src/telegram/support");
    expect(ideaBodyForTelegram("short <b>")).toBe("short &lt;b&gt;");
    const long = "a&<".repeat(2000);
    const out = ideaBodyForTelegram(long);
    expect(out.length).toBeLessThan(3500);
    expect(out).toContain("6000 characters in total");
    expect(out).not.toMatch(/&(?!amp;|lt;|gt;)/);
  });
});
