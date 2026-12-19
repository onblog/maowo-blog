import { Hono } from "hono";
import type { Context } from "hono";
import { renderPostBody } from "../lib/post-render";
import type { AppEnv } from "../types";
import { getSite, parseLinks } from "../services/site";
import {
  archiveGroups,
  getNeighbours,
  getPublishedBySlug,
  listPublished,
  siteStats,
} from "../services/posts";
import { listTags, getTagBySlug } from "../services/tags";
import { getSeriesBySlug, listSeries, listSeriesPosts } from "../services/series";
import { buildTree, listVisible } from "../services/comments";
import { searchPublished } from "../services/search";
import { HomePage } from "../views/home";
import { AboutPage, ArchivePage, LinksPage, NotFoundPage, SeriesListPage, SeriesPage, TagPage, TagsPage } from "../views/pages";
import { SearchPage } from "../views/search";
import { PostPage } from "../views/post";

/** 前台页面路由。`/:slug` 必须是最后一个注册的（兜底文章地址）。 */
export const pages = new Hono<AppEnv>();

function baseProps(c: Context<AppEnv>) {
  return {
    site: c.get("site"),
    locale: c.get("locale"),
    colorMode: c.get("colorMode"),
    reader: c.get("reader"),
    admin: c.get("admin"),
  };
}

pages.get("/", async (c) => {
  const page = Number(c.req.query("page") ?? 1);
  const [list, stats] = await Promise.all([listPublished(c.env, { page }), siteStats(c.env)]);
  return c.html(
    <HomePage {...baseProps(c)} list={list} stats={stats} />,
  );
});

pages.get("/series", async (c) => {
  const series = await listSeries(c.env);
  return c.html(<SeriesListPage {...baseProps(c)} series={series} />);
});

pages.get("/series/:slug", async (c) => {
  const slug = decodeURIComponent(c.req.param("slug"));
  const series = await getSeriesBySlug(c.env, slug);
  if (!series) return c.html(<NotFoundPage {...baseProps(c)} />, 404);
  const posts = await listSeriesPosts(c.env, series.id);
  return c.html(<SeriesPage {...baseProps(c)} series={series} posts={posts} />);
});

pages.get("/archive", async (c) => {
  const groups = await archiveGroups(c.env);
  const total = groups.reduce((sum, group) => sum + group.posts.length, 0);
  return c.html(<ArchivePage {...baseProps(c)} groups={groups} total={total} />);
});

pages.get("/tags", async (c) => {
  const tags = await listTags(c.env);
  return c.html(<TagsPage {...baseProps(c)} tags={tags} />);
});

pages.get("/tags/:slug", async (c) => {
  const slug = decodeURIComponent(c.req.param("slug"));
  const tag = await getTagBySlug(c.env, slug);
  if (!tag) return c.html(<NotFoundPage {...baseProps(c)} />, 404);
  const list = await listPublished(c.env, { tagSlug: slug, perPage: 100 });
  return c.html(<TagPage {...baseProps(c)} tagName={tag.name} tagSlug={tag.slug} posts={list.items} />);
});

pages.get("/about", async (c) => {
  return c.html(<AboutPage {...baseProps(c)} />);
});

// 友情链接：独立页，每条 = 站点名 + 一句话简介 + 头像
pages.get("/links", async (c) => {
  const site = await getSite(c.env);
  return c.html(<LinksPage {...baseProps(c)} links={parseLinks(site.owner_links)} />);
});

// 站内搜索：浮层的兜底页，也能直接分享结果链接。
// 搜索结果页没有检索价值，noindex 同时写在 meta 与响应头里。
pages.get("/search", async (c) => {
  const result = await searchPublished(c.env, c.req.query("q") ?? "", 30);
  c.header("cache-control", "no-store");
  c.header("x-robots-tag", "noindex");
  return c.html(<SearchPage {...baseProps(c)} result={result} />);
});

// 文章详情：固定在 /p/{数字} 下 —— 与 /archive、/about、/series 这些静态页彻底分开
pages.get("/p/:slug", async (c) => {
  const slug = decodeURIComponent(c.req.param("slug"));
  const post = await getPublishedBySlug(c.env, slug);
  if (!post) return c.html(<NotFoundPage {...baseProps(c)} />, 404);

  const [rendered, neighbours, commentRows] = await Promise.all([
    renderPostBody(post),
    getNeighbours(c.env, post),
    listVisible(c.env, post.id),
  ]);
  const { html, toc } = rendered;

  // 浏览量不再在这里自增：页面每次 SSR 都 +1 会把同一个人刷新十次算成十个读者。
  // 现在由前台脚本带 localStorage 去重后调 `POST /api/views` 递增（见 public/app.js）；
  // 同一请求也按自然月写入 post_view_days，供后台概览的「最近 30 天浏览数」汇总。
  return c.html(
    <PostPage
      {...baseProps(c)}
      post={post}
      html={html}
      toc={toc}
      prev={neighbours.prev}
      next={neighbours.next}
      comments={buildTree(commentRows)}
      commentCount={commentRows.length}
    />,
  );
});

// 兼容旧地址：/{数字} 301 到 /p/{数字}，已分享过的链接不会断
pages.get("/:slug", (c) => {
  const slug = decodeURIComponent(c.req.param("slug"));
  if (/^\d+$/.test(slug)) return c.redirect(`/p/${slug}`, 301);
  return c.html(<NotFoundPage {...baseProps(c)} />, 404);
});
