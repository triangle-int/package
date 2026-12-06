import { db } from "../db";
import { me } from "./account";
import { toUser } from "./events";

/** Pushes a fresh player snapshot (money, level, inventory, boosters) to their open sockets. */
export const refresh = (userId: string) =>
  me(db, userId)
    .then((data) => data && toUser(userId, "update", data))
    .catch((e) => console.error("[refresh]", e));
