import { afterEach, describe, expect, test } from "bun:test";
import { capture, flush, pendingEvents } from "../src/analytics";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.POSTHOG_KEY;
  pendingEvents().length = 0;
});

describe("analytics", () => {
  test("sends nothing without POSTHOG_KEY", () => {
    delete process.env.POSTHOG_KEY;
    capture("u1", "building_built", { kind: "business" });
    expect(pendingEvents()).toHaveLength(0);
  });

  test("batches events to PostHog", async () => {
    process.env.POSTHOG_KEY = "phc_test";
    const sent: any[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return new Response("{}");
    }) as any;
    capture("u1", "building_built", { kind: "business" });
    capture("u1", "truck_sent", { count: 3 });
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toEndWith("/batch/");
    expect(sent[0].body.api_key).toBe("phc_test");
    expect(sent[0].body.batch.map((e: any) => e.event)).toEqual(["building_built", "truck_sent"]);
    expect(sent[0].body.batch[0]).toMatchObject({ distinct_id: "u1", properties: { kind: "business", $lib: "package-server" } });
    expect(pendingEvents()).toHaveLength(0);
  });

  test("a failed send is dropped, not thrown", async () => {
    process.env.POSTHOG_KEY = "phc_test";
    globalThis.fetch = (async () => new Response("no", { status: 500 })) as any;
    capture("u1", "x");
    await flush();
    expect(pendingEvents()).toHaveLength(0);
  });
});
