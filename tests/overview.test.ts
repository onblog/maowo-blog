import { describe, expect, it } from "vitest";

import { last30DaysStart, utcDayStart, UTC_DAY_MS } from "../src/lib/metrics";
import { getOverview } from "../src/services/overview";
import { incrementPublishedViews } from "../src/services/posts";

describe("overview time window", () => {
  it("starts at UTC midnight 29 days before today", () => {
    const now = Date.UTC(2026, 11, 19, 16, 30);
    expect(utcDayStart(now)).toBe(Date.UTC(2026, 11, 19));
    expect(last30DaysStart(now)).toBe(Date.UTC(2026, 10, 20));
    expect(utcDayStart(now) - last30DaysStart(now)).toBe(29 * UTC_DAY_MS);
  });
});

describe("admin overview queries", () => {
  it("sums posts, comments and daily views over the window and limits Top 10", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const env = {
      DB: {
        prepare(sql: string) {
          const record = { sql, params: [] as unknown[] };
          queries.push(record);
          if (sql.includes("post_view_days")) {
            return {
              bind(...params: unknown[]) {
                record.params = params;
                return {
                  first: async () => ({
                    posts_last_30_days: 4,
                    comments_last_30_days: 3,
                    views_last_30_days: 91,
                  }),
                };
              },
            };
          }
          return {
            all: async () => ({
              results: [{ id: "p1", slug: "1700000000000", title: "Hello", views: 12 }],
            }),
          };
        },
      },
    } as unknown as Env;

    const now = Date.UTC(2026, 11, 19, 16);
    const stats = await getOverview(env, now);

    expect(stats).toEqual({
      postsLast30Days: 4,
      commentsLast30Days: 3,
      viewsLast30Days: 91,
      topPosts: [{ id: "p1", slug: "1700000000000", title: "Hello", views: 12 }],
    });
    expect(queries[0]?.sql).toContain("post_view_days");
    expect(queries[0]?.params).toEqual([
      Date.UTC(2026, 10, 20),
      Date.UTC(2026, 10, 20),
      Date.UTC(2026, 10, 20),
    ]);
    expect(queries[1]?.sql).toContain("ORDER BY views DESC");
    expect(queries[1]?.sql).toContain("LIMIT 10");
  });
});

describe("view reporting", () => {
  function stubViewDb() {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const env = {
      DB: {
        prepare(sql: string) {
          const record = { sql, params: [] as unknown[] };
          queries.push(record);
          return {
            bind(...params: unknown[]) {
              record.params = params;
              return {
                first: async () => ({ id: "post-1", views: 12 }),
                run: async () => ({ success: true }),
              };
            },
          };
        },
      },
    } as unknown as Env;
    return { env, queries };
  }

  it("monthly-only reports leave the lifetime counter alone but write a day bucket", async () => {
    const { env, queries } = stubViewDb();
    const now = Date.UTC(2026, 11, 19, 16, 1);

    const views = await incrementPublishedViews(env, "1700000000000", {
      countTotal: false,
      countMonth: true,
      now,
    });

    expect(views).toBe(12);
    expect(queries[0]?.sql).toContain("views = views + ?");
    expect(queries[0]?.params).toEqual([0, "1700000000000"]);
    expect(queries[1]?.sql).toContain("INSERT INTO post_view_days");
    expect(queries[1]?.params).toEqual(["post-1", Date.UTC(2026, 11, 19)]);
  });

  it("lifetime-only reports do not write a day bucket", async () => {
    const { env, queries } = stubViewDb();

    await incrementPublishedViews(env, "1700000000000", {
      countTotal: true,
      countMonth: false,
    });

    expect(queries).toHaveLength(1);
    expect(queries[0]?.params).toEqual([1, "1700000000000"]);
  });
});
