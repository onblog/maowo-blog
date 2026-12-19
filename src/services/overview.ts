import { last30DaysStart } from "../lib/metrics";

export interface OverviewTopPost {
  id: string;
  slug: string;
  title: string;
  views: number;
}

export interface OverviewStats {
  postsLast30Days: number;
  commentsLast30Days: number;
  viewsLast30Days: number;
  topPosts: OverviewTopPost[];
}

/**
 * Data for the admin overview page.
 *
 * - Creation count: every post created in the last 30 UTC days (drafts included).
 * - Comment count: comments created in the window, excluding soft-deleted rows.
 * - View count: daily front-end view buckets summed over the window.
 * - Top 10: published posts ordered by their lifetime view counter.
 */
export async function getOverview(env: Env, now: number = Date.now()): Promise<OverviewStats> {
  const start = last30DaysStart(now);
  const summary = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE created_at >= ?) AS posts_last_30_days,
       (SELECT COUNT(*) FROM comments WHERE created_at >= ? AND status != 'deleted') AS comments_last_30_days,
       (SELECT COALESCE(SUM(views), 0) FROM post_view_days WHERE day >= ?) AS views_last_30_days`,
  )
    .bind(start, start, start)
    .first<{
      posts_last_30_days: number;
      comments_last_30_days: number;
      views_last_30_days: number;
    }>();

  const { results } = await env.DB.prepare(
    `SELECT id, slug, title, views
       FROM posts
      WHERE status = 'published'
      ORDER BY views DESC, published_at DESC
      LIMIT 10`,
  ).all<OverviewTopPost>();

  return {
    postsLast30Days: summary?.posts_last_30_days ?? 0,
    commentsLast30Days: summary?.comments_last_30_days ?? 0,
    viewsLast30Days: summary?.views_last_30_days ?? 0,
    topPosts: results,
  };
}
