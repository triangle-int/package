import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { config } from "@package/game";
import { makeUser } from "./db";
import { db } from "../src/db";
import { idea, player, supportMessage } from "../src/db/schema";
import { GameError } from "../src/http";
import { createAccount } from "../src/game/account";
import {
  commentIdea,
  createIdea,
  getIdea,
  listIdeas,
  publicIdeas,
  sendSupport,
  setIdeaStatus,
  supportThread,
  supportUnread,
  voteIdea,
} from "../src/game/feedback";
import { inTx } from "../src/game/tx";
import { handleStaffUpdate } from "../src/telegram/support";

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof GameError ? e.code : String(e);
  }
};

async function newPlayer(level = 3) {
  const id = await makeUser();
  await inTx((tx) => createAccount(tx, id, `fb${Math.floor(Math.random() * 1e7)}`, config.avatars[0], { lat: 55.75, lng: 37.61 }));
  await db.update(player).set({ level }).where(eq(player.id, id));
  return id;
}
const post = (userId: string, title: string, body = "") => inTx((tx, fx) => createIdea(tx, fx, userId, title, body));
const vote = (userId: string, id: number, on: boolean) => inTx((tx) => voteIdea(tx, userId, id, on));

describe("ideas board", () => {
  test("posting an idea votes for it, and votes count once per player", async () => {
    const a = await newPlayer();
    const b = await newPlayer(0);
    const i = await post(a, "  Let   trucks carry   two goods at once ", "Like a mixed load.");
    expect(i.title).toBe("Let trucks carry two goods at once");
    expect(i.votes).toBe(1);
    expect(i.voted).toBe(true);
    expect(i.mine).toBe(true);

    // Voting is open from level 1; twice is still one vote.
    expect((await vote(b, i.id, true)).votes).toBe(2);
    expect((await vote(b, i.id, true)).votes).toBe(2);
    const seen = (await listIdeas(db, b, "top")).find((x) => x.id === i.id)!;
    expect(seen.voted).toBe(true);
    expect(seen.mine).toBe(false);
    expect((await vote(b, i.id, false)).votes).toBe(1);
    expect((await vote(b, i.id, false)).votes).toBe(1);
  });

  test("rules: length, level and a daily limit", async () => {
    const a = await newPlayer();
    expect(await code(post(a, "hey"))).toBe("ideaTooShort");
    expect(await code(post(await newPlayer(0), "A perfectly fine idea"))).toBe("ideaLevel");
    await post(a, "First idea of the day");
    await post(a, "Second idea of the day");
    await post(a, "Third idea of the day");
    expect(await code(post(a, "Fourth idea of the day"))).toBe("tooManyIdeas");
  });

  test("tabs, search and comments", async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const top = await post(a, "Zeppelins between cities");
    await vote(b, top.id, true);
    const low = await post(b, "Night mode for zeppelins");
    const board = await listIdeas(db, a, "top");
    expect(board.findIndex((x) => x.id === top.id)).toBeLessThan(board.findIndex((x) => x.id === low.id));
    expect((await listIdeas(db, a, "new"))[0]!.id).toBe(low.id);
    expect((await listIdeas(db, a, "mine")).map((x) => x.id)).toContain(top.id);
    expect((await listIdeas(db, a, "top", "zeppelin")).map((x) => x.id).sort()).toEqual([top.id, low.id].sort());
    expect(await listIdeas(db, a, "top", "%_")).toEqual([]);

    const c = await inTx((tx) => commentIdea(tx, b, top.id, "Yes please"));
    expect(c.mine).toBe(true);
    const full = await getIdea(db, a, top.id);
    expect(full.idea.comments).toBe(1);
    expect(full.comments.map((x) => [x.text, x.team, x.mine])).toEqual([["Yes please", false, false]]);
  });

  test("the team moves ideas between tabs, hides them, and answers in Telegram", async () => {
    const a = await newPlayer();
    const i = await post(a, "Weather that slows trucks");
    await setIdeaStatus(i.id, "planned");
    expect((await listIdeas(db, a, "top")).some((x) => x.id === i.id)).toBe(false);
    expect((await listIdeas(db, a, "planned")).find((x) => x.id === i.id)?.status).toBe("planned");
    expect((await publicIdeas(db)).ideas.find((x) => x.id === i.id)?.status).toBe("planned");
    // Same status again: nothing changes, nobody is notified twice.
    expect(await setIdeaStatus(i.id, "planned")).toBeNull();
    await setIdeaStatus(i.id, "done");
    expect((await listIdeas(db, a, "done")).some((x) => x.id === i.id)).toBe(true);

    // A reply to the bot's idea post in the team chat becomes the team's answer.
    process.env.TELEGRAM_SUPPORT_CHAT_ID = "-1001";
    await db.update(idea).set({ tgMessageId: 900 }).where(eq(idea.id, i.id));
    const handled = await handleStaffUpdate({
      message: { message_id: 901, chat: { id: -1001 }, text: "Shipped in 1.2!", reply_to_message: { message_id: 900 } },
    });
    expect(handled).toBe(true);
    const full = await getIdea(db, a, i.id);
    expect(full.idea.reply).toBe("Shipped in 1.2!");
    expect(full.comments.at(-1)).toMatchObject({ text: "Shipped in 1.2!", team: true, author: null });

    // Messages from other chats are not the team's.
    expect(await handleStaffUpdate({ message: { message_id: 902, chat: { id: 5 }, text: "hi", reply_to_message: { message_id: 900 } } })).toBe(false);

    await setIdeaStatus(i.id, "hidden");
    expect((await listIdeas(db, a, "done")).some((x) => x.id === i.id)).toBe(false);
    const other = await newPlayer();
    expect(await code(getIdea(db, other, i.id))).toBe("ideaNotFound");
    expect(await code(vote(other, i.id, true))).toBe("ideaNotFound");
  });

  test("status buttons in the team chat", async () => {
    process.env.TELEGRAM_SUPPORT_CHAT_ID = "-1001";
    const a = await newPlayer();
    const i = await post(a, "Buttons set the status");
    const handled = await handleStaffUpdate({
      callback_query: { id: "q1", data: `idea:${i.id}:started`, message: { message_id: 1, chat: { id: -1001 }, text: "New idea" } },
    });
    expect(handled).toBe(true);
    expect((await getIdea(db, a, i.id)).idea.status).toBe("started");
    // From another chat: ignored.
    await handleStaffUpdate({ callback_query: { id: "q2", data: `idea:${i.id}:declined`, message: { message_id: 1, chat: { id: 7 } } } });
    expect((await getIdea(db, a, i.id)).idea.status).toBe("started");
  });
});

describe("support chat", () => {
  test("a player writes, the team replies to the forwarded message, the player reads it", async () => {
    process.env.TELEGRAM_SUPPORT_CHAT_ID = "-1001";
    const a = await newPlayer(0);
    const m = await sendSupport(a, "  My truck vanished\n\n\n\nhelp ", { version: "1.0", platform: "iPhone", junk: "x" });
    expect(m.text).toBe("My truck vanished\n\nhelp");
    expect(m.team).toBe(false);
    const [row] = await db.select().from(supportMessage).where(eq(supportMessage.id, m.id));
    expect(row!.context).toEqual({ version: "1.0", platform: "iPhone" });
    expect(await code(sendSupport(a, "again right away"))).toBe("chatTooFast");

    // The bot would have stored its copy's id; stand in for it.
    await db.update(supportMessage).set({ tgMessageId: 500 }).where(eq(supportMessage.id, m.id));
    await handleStaffUpdate({ message: { message_id: 501, chat: { id: -1001 }, text: "Found it, it's back.", reply_to_message: { message_id: 500 } } });
    expect(await supportUnread(db, a)).toBe(1);
    const t = await supportThread(a);
    expect(t.messages.map((x) => [x.text, x.team])).toEqual([
      ["My truck vanished\n\nhelp", false],
      ["Found it, it's back.", true],
    ]);
    expect(await supportUnread(db, a)).toBe(0);
  });

  test("empty messages are refused", async () => {
    const a = await newPlayer();
    expect(await code(sendSupport(a, "   "))).toBe("invalid_text");
    expect(await code(sendSupport(a, 5))).toBe("invalid_text");
  });
});
