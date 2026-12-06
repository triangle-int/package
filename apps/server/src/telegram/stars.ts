// Gem packs paid with Telegram Stars (currency XTR).
// Flow: client asks for an invoice -> we store a pending purchase and return an
// invoice link -> Telegram.WebApp.openInvoice -> Telegram sends pre_checkout_query
// (we confirm the purchase is still pending) -> successful_payment (we credit gems
// once, keyed by Telegram's charge id).
import { and, eq, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { player, starPurchase } from "../db/schema";
import { fail } from "../http";
import { getPlayer } from "../game/player";
import { callBot } from "./bot";

/** Gem packs. Same gem amounts as the old store; Star prices are a first guess, tune freely. */
export const GEM_PACKS = [
  { id: "gems_20", gems: 20, stars: 50 },
  { id: "gems_60", gems: 60, stars: 135 },
  { id: "gems_150", gems: 150, stars: 300 },
  { id: "gems_300", gems: 300, stars: 550 },
  { id: "gems_600", gems: 600, stars: 1000 },
] as const;
export type GemPack = (typeof GEM_PACKS)[number];
export const packById = (id: string) => GEM_PACKS.find((p) => p.id === id);

/** Creates a pending purchase and its invoice link. */
export async function createInvoice(playerId: string, packId: string) {
  const pack = packById(packId) ?? fail("invalid_pack", 400);
  if (!(await getPlayer(db, playerId))) fail("noAccount");
  const [row] = await db
    .insert(starPurchase)
    .values({ playerId, pack: pack.id, stars: pack.stars, gems: pack.gems })
    .returning({ id: starPurchase.id });
  const link = await callBot<string>("createInvoiceLink", {
    title: `${pack.gems} gems`,
    description: `${pack.gems} 💎 for Package`,
    payload: row!.id,
    currency: "XTR",
    prices: [{ label: `${pack.gems} gems`, amount: pack.stars }],
  });
  return { purchaseId: row!.id, link };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** pre_checkout_query: the last chance to refuse. Returns an error message, or null to accept. */
export async function checkPreCheckout(payload: string, currency: string, amount: number): Promise<string | null> {
  if (!UUID_RE.test(payload)) return "Unknown purchase.";
  const [row] = await db.select().from(starPurchase).where(eq(starPurchase.id, payload));
  if (!row || row.status !== "pending") return "This purchase has expired. Please try again from the game.";
  if (currency !== "XTR" || amount !== row.stars) return "The price changed. Please try again from the game.";
  return null;
}

export type SuccessfulPayment = {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  telegram_payment_charge_id: string;
};

/**
 * successful_payment: credits the gems. Idempotent: a repeated update finds the
 * purchase already paid and changes nothing. Returns the player to refresh, if any.
 */
export async function completePayment(tx: Tx, pay: SuccessfulPayment, telegramUserId: number): Promise<string | null> {
  if (pay.currency !== "XTR" || !UUID_RE.test(pay.invoice_payload)) {
    console.error("[stars] unexpected payment", pay);
    return null;
  }
  const [row] = await tx
    .update(starPurchase)
    .set({ status: "paid", chargeId: pay.telegram_payment_charge_id, telegramUserId, paidAt: new Date() })
    .where(and(eq(starPurchase.id, pay.invoice_payload), eq(starPurchase.status, "pending")))
    .returning();
  if (!row) {
    const [seen] = await tx.select().from(starPurchase).where(eq(starPurchase.id, pay.invoice_payload));
    if (seen?.chargeId !== pay.telegram_payment_charge_id)
      console.error("[stars] payment for a purchase that isn't pending; needs a manual look", pay, seen);
    return null;
  }
  if (pay.total_amount !== row.stars) console.error("[stars] paid amount differs from the pack", pay, row);
  await tx.update(player).set({ gems: sql`${player.gems} + ${row.gems}` }).where(eq(player.id, row.playerId));
  return row.playerId;
}
