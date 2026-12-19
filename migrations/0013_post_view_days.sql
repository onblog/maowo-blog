-- Daily view buckets used by the admin overview's "last 30 days" counter.
--
-- The reader still reports only from the browser (so crawlers and prefetches
-- do not count). `public/app.js` reports once per browser per post for the
-- lifetime counter and once per browser per post per month for this table.
-- Each row is a UTC calendar day; the overview sums the last 30 buckets.
CREATE TABLE IF NOT EXISTS post_view_days (
  post_id TEXT    NOT NULL,
  -- UTC midnight in Unix milliseconds
  day     INTEGER NOT NULL,
  views   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, day)
);

CREATE INDEX IF NOT EXISTS idx_post_view_days_day ON post_view_days(day);
