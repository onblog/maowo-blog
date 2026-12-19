/* 猫窝博客 —— 前台交互（无框架，~2KB） */
(function () {
  "use strict";

  // ── 颜色模式（读者行为）──────────────────────────────────────────────
  // 优先级：读者的手动选择（localStorage）> 站点默认（data-color-mode）> 系统偏好。
  // 手动选择后就用它，不再跟站点或系统变化；清掉 localStorage 即回到默认。
  var STORAGE_KEY = "miao:color";

  function applyTheme(value) {
    document.documentElement.dataset.theme = value;
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch (e) {
      /* 隐私模式下写不进去，不影响本次会话 */
    }
  }

  function currentTheme() {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  }

  document.querySelectorAll("[data-theme-toggle]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      applyTheme(currentTheme() === "dark" ? "light" : "dark");
    });
  });

  // ── 站内搜索：顶栏放大镜 → 浮层 ──────────────────────────────────────
  /*
   * 入口本身是 <a href="/search">：脚本可用时拦下点击开浮层，脚本不可用就直接去兜底页。
   * 输入停 220ms 才请求；旧请求用 AbortController 取消、响应按序号丢弃，
   * 避免「先发的慢请求」覆盖「后发的快请求」。
   */
  (function () {
    var trigger = document.querySelector("[data-search-open]");
    var dialog = document.querySelector("[data-search-dialog]");
    if (!trigger || !dialog || typeof dialog.showModal !== "function") return;

    var form = dialog.querySelector("[data-search-form]");
    var input = dialog.querySelector("[data-search-input]");
    var clearBtn = dialog.querySelector("[data-search-clear]");
    var closeBtn = dialog.querySelector("[data-search-close]");
    var statusEl = dialog.querySelector("[data-search-status]");
    var resultsEl = dialog.querySelector("[data-search-results]");
    var bodyEl = dialog.querySelector("[data-search-body]");
    var placeholder = dialog.querySelector("[data-search-placeholder]");
    var placeholderText = dialog.querySelector("[data-search-placeholder-text]");
    var seeAll = dialog.querySelector("[data-search-seeall]");
    if (!form || !input || !resultsEl) return;

    var i18n = {
      count: dialog.getAttribute("data-i18n-count") || "找到 {n} 篇文章",
      empty: dialog.getAttribute("data-i18n-empty") || "没有找到与「{q}」相关的文章",
      loading: dialog.getAttribute("data-i18n-loading") || "搜索中…",
      error: dialog.getAttribute("data-i18n-error") || "搜索失败了，请稍后再试",
      hint: dialog.getAttribute("data-i18n-hint") || "输入关键词",
      all: dialog.getAttribute("data-i18n-all") || "查看全部 {n} 条结果",
      reading: dialog.getAttribute("data-i18n-reading") || "{n} 分钟阅读"
    };

    var timer = null;
    var controller = null;
    var seq = 0;
    var hits = [];
    var renderedQuery = "";

    function fill(template, key, value) {
      return template.replace("{" + key + "}", String(value));
    }

    function setStatus(text) {
      if (statusEl) statusEl.textContent = text || "";
    }

    function setBusy(busy) {
      dialog.classList.toggle("search--busy", !!busy);
      dialog.setAttribute("aria-busy", busy ? "true" : "false");
      resultsEl.setAttribute("aria-busy", busy ? "true" : "false");
    }

    function syncClear() {
      if (clearBtn) clearBtn.hidden = input.value.length === 0;
    }

    // 结果列表还能往下滚时，在底部做一层渐隐；到底后取消，最后一条不会被永久压暗
    function syncScrollHint() {
      if (!bodyEl) return;
      var more =
        bodyEl.scrollHeight > bodyEl.clientHeight + 4 &&
        bodyEl.scrollTop + bodyEl.clientHeight < bodyEl.scrollHeight - 4;
      dialog.classList.toggle("search--more", more);
      dialog.classList.toggle("search--scrolled", bodyEl.scrollTop > 4);
    }

    function reset() {
      hits = [];
      renderedQuery = "";
      resultsEl.innerHTML = "";
      resultsEl.hidden = true;
      if (bodyEl) bodyEl.scrollTop = 0;
      dialog.classList.remove("search--more", "search--scrolled");
      if (seeAll) seeAll.hidden = true;
      if (placeholder) placeholder.hidden = false;
      if (placeholderText) placeholderText.textContent = i18n.hint;
      setStatus("");
      setBusy(false);
    }

    function escapeRegExp(value) {
      return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    /** 关键词高亮：用 DOM 节点拼接，不碰 innerHTML */
    function highlight(text, terms) {
      var frag = document.createDocumentFragment();
      var valid = (terms || []).filter(Boolean);
      if (!valid.length) {
        frag.appendChild(document.createTextNode(String(text)));
        return frag;
      }
      valid.sort(function (a, b) {
        return b.length - a.length;
      });
      var pattern = new RegExp("(" + valid.map(escapeRegExp).join("|") + ")", "gi");
      String(text)
        .split(pattern)
        .forEach(function (part, index) {
          if (!part) return;
          if (index % 2 === 1) {
            var mark = document.createElement("mark");
            mark.className = "search-mark";
            mark.textContent = part;
            frag.appendChild(mark);
          } else {
            frag.appendChild(document.createTextNode(part));
          }
        });
      return frag;
    }

    function render(data) {
      hits = Array.isArray(data.hits) ? data.hits : [];
      renderedQuery = data.query || "";
      resultsEl.innerHTML = "";
      // 新结果从顶部开始看，别保留上一轮滚到的位置
      if (bodyEl) bodyEl.scrollTop = 0;
      setBusy(false);

      if (!hits.length) {
        resultsEl.hidden = true;
        if (placeholder) placeholder.hidden = false;
        if (placeholderText) placeholderText.textContent = fill(i18n.empty, "q", renderedQuery);
        if (seeAll) seeAll.hidden = true;
        setStatus(fill(i18n.count, "n", data.total || 0));
        return;
      }

      if (placeholder) placeholder.hidden = true;
      resultsEl.hidden = false;

      hits.forEach(function (hit) {
        var li = document.createElement("li");
        li.className = "search__item";

        var link = document.createElement("a");
        link.className = "search__hit";
        link.href = "/p/" + encodeURIComponent(hit.slug);
        link.setAttribute("data-search-hit", "");

        var title = document.createElement("span");
        title.className = "search__hit-title";
        title.appendChild(highlight(hit.title, data.terms));
        link.appendChild(title);

        if (hit.snippet) {
          var snippet = document.createElement("span");
          snippet.className = "search__hit-snippet";
          snippet.appendChild(highlight(hit.snippet, data.terms));
          link.appendChild(snippet);
        }

        var meta = document.createElement("span");
        meta.className = "search__hit-meta";
        meta.textContent =
          (hit.date ? hit.date + " · " : "") + fill(i18n.reading, "n", hit.readingMinutes);
        link.appendChild(meta);

        li.appendChild(link);
        resultsEl.appendChild(li);
      });

      if (seeAll) {
        if (data.total > hits.length) {
          seeAll.hidden = false;
          seeAll.href = "/search?q=" + encodeURIComponent(renderedQuery);
          seeAll.textContent = fill(i18n.all, "n", data.total);
        } else {
          seeAll.hidden = true;
        }
      }
      setStatus(fill(i18n.count, "n", data.total));
      window.requestAnimationFrame(syncScrollHint);
    }

    function fail() {
      setBusy(false);
      setStatus(i18n.error);
      resultsEl.innerHTML = "";
      resultsEl.hidden = true;
      hits = [];
      renderedQuery = "";
      dialog.classList.remove("search--more", "search--scrolled");
      if (seeAll) seeAll.hidden = true;
      if (placeholder) placeholder.hidden = false;
      if (placeholderText) placeholderText.textContent = i18n.hint;
    }

    function request(query) {
      var mySeq = ++seq;
      if (controller) controller.abort();
      controller = typeof AbortController === "function" ? new AbortController() : null;
      setBusy(true);
      setStatus(i18n.loading);

      fetch("/api/search?q=" + encodeURIComponent(query), controller ? { signal: controller.signal } : undefined)
        .then(function (res) {
          if (!res.ok) throw new Error("http_" + res.status);
          return res.json();
        })
        .then(function (data) {
          if (mySeq !== seq) return;
          if (!data || data.ok !== true) throw new Error("bad_payload");
          render(data);
        })
        .catch(function (err) {
          if (err && err.name === "AbortError") return;
          if (mySeq !== seq) return;
          fail();
        });
    }

    function schedule(query, immediate) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      // 输入一变就让上一轮请求失效：否则慢的旧结果可能在 220ms 防抖窗口里抢先渲染
      seq += 1;
      if (controller) controller.abort();

      var value = query.trim();
      if (!value) {
        reset();
        return;
      }
      if (immediate) {
        request(value);
        return;
      }
      timer = setTimeout(function () {
        timer = null;
        request(value);
      }, 220);
    }

    function open(event) {
      if (event.button !== undefined && event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();

      if (!dialog.open) {
        dialog.showModal();
        document.body.classList.add("search-open");
        // 从 /search?q= 打开时把当前查询带进浮层，避免用户再打一遍
        if (!input.value && window.location.pathname === "/search") {
          var initial = new URLSearchParams(window.location.search).get("q") || "";
          if (initial) {
            input.value = initial.slice(0, 64);
            syncClear();
            schedule(input.value, true);
          }
        }
      }
      window.requestAnimationFrame(function () {
        input.focus();
        // 预填查询时把光标放到末尾，方便继续改词；全选会在暗色下留一块刺眼的系统高亮
        if (input.value) input.setSelectionRange(input.value.length, input.value.length);
        syncScrollHint();
      });
    }

    trigger.addEventListener("click", open);

    if (bodyEl) bodyEl.addEventListener("scroll", syncScrollHint, { passive: true });
    window.addEventListener("resize", syncScrollHint);

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        dialog.close();
      });
    }

    dialog.addEventListener("click", function (event) {
      // 点遮罩关闭：dialog 自身铺满视口，点击落在面板外时 target 就是 dialog
      if (event.target === dialog) dialog.close();
    });

    dialog.addEventListener("close", function () {
      document.body.classList.remove("search-open");
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (controller) controller.abort();
      setBusy(false);
    });

    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        input.value = "";
        syncClear();
        schedule("", true);
        input.focus();
      });
    }

    input.addEventListener("input", function () {
      syncClear();
      schedule(input.value, false);
    });

    input.addEventListener("keydown", function (event) {
      if (event.key !== "ArrowDown") return;
      var first = resultsEl.querySelector("[data-search-hit]");
      if (first) {
        event.preventDefault();
        first.focus();
      }
    });

    resultsEl.addEventListener("keydown", function (event) {
      var current = event.target && event.target.closest ? event.target.closest("[data-search-hit]") : null;
      if (!current) return;
      var links = Array.prototype.slice.call(resultsEl.querySelectorAll("[data-search-hit]"));
      var index = links.indexOf(current);

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (event.key === "ArrowUp" && index <= 0) {
          input.focus();
          return;
        }
        var next = links[index + (event.key === "ArrowDown" ? 1 : -1)];
        if (next) next.focus();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        dialog.close();
      }
    });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var value = input.value.trim();
      if (!value) {
        input.focus();
        return;
      }
      // 结果已对应当前输入时，Enter 直接打开第一条；否则去兜底页看完整结果
      if (renderedQuery === value && hits.length) {
        var first = resultsEl.querySelector("[data-search-hit]");
        if (first && first.href) {
          window.location.href = first.href;
          return;
        }
      }
      window.location.href = "/search?q=" + encodeURIComponent(value);
    });

    syncClear();
  })();

  // ── 轻量 toast：顶部滑入，3 秒后淡出 ─────────────────────────────────
  function showToast(message) {
    var toast = document.createElement("div");
    toast.className = "toast";
    toast.setAttribute("role", "status");
    toast.textContent = message;
    document.body.appendChild(toast);
    window.requestAnimationFrame(function () {
      toast.classList.add("toast--show");
    });
    window.setTimeout(function () {
      toast.classList.remove("toast--show");
      window.setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 300);
    }, 3000);
  }

  // ── 文章浏览量（UV）────────────────────────────────────────────────────
  /*
   * 每个浏览器对每篇文章：
   *   · 累计阅读（posts.views）只上报一次 → localStorage["miao:views"] = { "/p/...": "<visitorId>" }
   *   · 近 30 天统计（post_view_days）每自然月上报一次 → localStorage["miao:views:month"] = { "/p/...": "YYYY-MM" }
   * 两个标记都按接口成功才落本地：网络失败 / 429 下次访问会重试；存储不可用时不上报，
   * 宁可这篇不计，也不把每次刷新都算成新读者。只有执行了这段脚本的页面才会请求接口。
   */
  (function () {
    var el = document.querySelector("[data-view-count]");
    if (!el) return;

    var slug = el.getAttribute("data-post-slug");
    var path = window.location.pathname;
    var VIEWS_KEY = "miao:views";
    var MONTH_KEY = "miao:views:month";
    var VISITOR_KEY = "miao:visitor";

    function readStore(key) {
      try {
        var raw = localStorage.getItem(key);
        var parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch (e) {
        return null;
      }
    }

    function currentMonth() {
      return new Date().toISOString().slice(0, 7);
    }

    function visitorId() {
      try {
        var existing = localStorage.getItem(VISITOR_KEY);
        if (existing) return existing;
      } catch (e) {
        return null;
      }
      var id =
        window.crypto && window.crypto.randomUUID
          ? window.crypto.randomUUID()
          : "v-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      try {
        localStorage.setItem(VISITOR_KEY, id);
      } catch (e) {
        return null;
      }
      return id;
    }

    function report() {
      var seen = readStore(VIEWS_KEY);
      var seenMonths = readStore(MONTH_KEY);
      if (!seen || !seenMonths) return;

      var month = currentMonth();
      var countTotal = !seen[path];
      var countMonth = seenMonths[path] !== month;
      if (!countTotal && !countMonth) return;

      var visitor = visitorId();
      if (!visitor) return;

      fetch("/api/views", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: slug,
          visitorId: visitor,
          countTotal: countTotal,
          countMonth: countMonth
        })
      })
        .then(function (res) {
          return res.ok ? res.json() : null;
        })
        .then(function (data) {
          if (!data || typeof data.views !== "number") return;
          if (countTotal) {
            seen[path] = visitor;
            try {
              localStorage.setItem(VIEWS_KEY, JSON.stringify(seen));
            } catch (e) {
              /* 写不进去也不影响这次展示 */
            }
          }
          if (countMonth) {
            seenMonths[path] = month;
            try {
              localStorage.setItem(MONTH_KEY, JSON.stringify(seenMonths));
            } catch (e) {
              /* 写不进去也不影响这次展示 */
            }
          }
          var template = el.getAttribute("data-view-template") || "{n}";
          el.textContent = template.replace("{n}", String(data.views));
        })
        .catch(function () {
          /* 下次访问再试 */
        });
    }

    // Chrome 的预渲染不是一次真实阅读：等页面真正被展示再上报
    if (document.prerendering) {
      document.addEventListener("prerenderingchange", report, { once: true });
    } else {
      report();
    }
  })();

  // ── 代码块复制（事件委托：编辑器预览里动态插入的代码块也覆盖）──
  document.addEventListener("click", function (event) {
    var btn = event.target.closest("[data-copy-code]");
    if (!btn) return;
    var block = btn.closest(".code-block");
    var code = block ? block.querySelector("code") : null;
    if (!code) return;
    var text = code.textContent || "";

    function markDone() {
      btn.classList.add("is-copied");
      btn.title = "已复制";
      btn.setAttribute("aria-label", "已复制");
      showToast("复制成功");
      setTimeout(function () {
        btn.classList.remove("is-copied");
        btn.title = "复制代码";
        btn.setAttribute("aria-label", "复制代码");
      }, 1500);
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(markDone, function () {
        window.prompt("复制下面的代码：", text);
      });
    } else {
      window.prompt("复制下面的代码：", text);
    }
  });

  // ── 拉绳小猫：滚过一屏才出现，点击回到顶部 ───────────────────────────
  var catRope = document.querySelector("[data-cat-rope]");
  if (catRope) {
    var catBtn = catRope.querySelector("[data-cat-rope-btn]");
    var SHOW_AT = 400; // 约一屏的四分之一，太早出现会挡视线
    var ticking = false;

    function syncCat() {
      var doc = document.documentElement;
      // 内容不足一屏时没有"回到顶部"的意义，直接不出现
      var scrollable = doc.scrollHeight > window.innerHeight + 200;
      var show = scrollable && window.scrollY > SHOW_AT;
      catRope.classList.toggle("cat-rope--visible", show);
      ticking = false;
    }

    function onScroll() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(syncCat);
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", syncCat);
    syncCat();

    if (catBtn) {
      catBtn.addEventListener("click", function () {
        // 先收起来再滚：视觉上是"猫被拉上去"，滚到底后 syncCat 也不会再显示它
        catRope.classList.remove("cat-rope--visible");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  }

  // ── Mermaid 图表：懒加载 + 源码/预览切换 ─────────────────────────────
  var diagrams = document.querySelectorAll("[data-mermaid]");
  if (diagrams.length) {
    var mermaidPromise = null;
    var lastTheme = document.documentElement.dataset.theme;

    function loadMermaid() {
      if (window.__mermaid) return Promise.resolve(window.__mermaid);
      if (mermaidPromise) return mermaidPromise;
      mermaidPromise = new Promise(function (resolve, reject) {
        var script = document.createElement("script");
        script.src = "/vendor/mermaid.min.js";
        script.async = true;
        script.onload = function () {
          if (window.__mermaid) resolve(window.__mermaid);
          else reject(new Error("mermaid 未挂载"));
        };
        script.onerror = function () {
          reject(new Error("mermaid 加载失败"));
        };
        document.head.appendChild(script);
      });
      return mermaidPromise;
    }

    // 配色全部取自站点 CSS 变量，亮暗主题各有一套
    function themeVariables() {
      var cs = getComputedStyle(document.documentElement);
      var dark = document.documentElement.dataset.theme === "dark";
      var v = function (name) {
        return cs.getPropertyValue(name).trim();
      };
      return {
        darkMode: dark,
        background: v("--surface") || (dark ? "#1e1d22" : "#ffffff"),
        primaryColor: v("--accent-soft"),
        mainBkg: v("--accent-soft"),
        primaryTextColor: v("--ink"),
        primaryBorderColor: v("--accent"),
        nodeBorder: v("--accent"),
        lineColor: v("--ink-soft"),
        secondaryColor: v("--surface-soft"),
        tertiaryColor: v("--canvas"),
        clusterBkg: v("--surface-soft"),
        clusterBorder: v("--hairline-strong"),
        titleColor: v("--ink"),
        edgeLabelBackground: v("--surface"),
        fontFamily: v("--font-sans")
      };
    }

    function iconSvg(kind) {
      if (kind === "code") {
        return '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3 2 8l4 5M10 3l4 5-4 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      }
      return '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M1.6 8S3.9 3.8 8 3.8 14.4 8 14.4 8 12.1 12.2 8 12.2 1.6 8 1.6 8Z" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="8" r="1.7" stroke="currentColor" stroke-width="1.6"/></svg>';
    }

    function renderAll() {
      loadMermaid()
        .then(function (mermaid) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: "base",
            themeVariables: themeVariables(),
            flowchart: { curve: "basis", useMaxWidth: true },
            sequence: { useMaxWidth: true },
            gantt: { useMaxWidth: true }
          });

          diagrams.forEach(function (fig, index) {
            var pre = fig.querySelector("pre.mermaid");
            if (!pre) return;
            var source = fig.getAttribute("data-source");
            if (!source) {
              source = pre.textContent || "";
              fig.setAttribute("data-source", source);
            }
            var id = "miao-mermaid-" + index + "-" + Date.now().toString(36);
            mermaid
              .render(id, source)
              .then(function (result) {
                fig.setAttribute("data-svg", result.svg);
                if (!fig.classList.contains("diagram--source")) pre.innerHTML = result.svg;
                fig.classList.add("diagram--ready");
                fig.classList.remove("diagram--error");
              })
              .catch(function (err) {
                fig.classList.add("diagram--error");
                fig.classList.remove("diagram--ready");
                fig.setAttribute(
                  "data-error",
                  "图表渲染失败：" + String((err && err.message) || err).slice(0, 160)
                );
              });
          });
        })
        .catch(function (err) {
          /*
           * 库没加载到（部署时漏了 public/vendor 产物、或网络失败）。
           * 这里**必须报错**，不能静默把源码当结果：静默降级的样子和"图就是这样"完全一样，
           * 线上少一个 3 MB 静态文件没有任何人会发现。原因写进图卡，由 CSS 的
           * `.diagram--error::after` 显示出来。
           */
          var reason = String((err && err.message) || err).slice(0, 120);
          diagrams.forEach(function (fig) {
            fig.classList.add("diagram--error");
            fig.classList.remove("diagram--ready");
            fig.setAttribute(
              "data-error",
              "图表库加载失败（" + reason + "）：/vendor/mermaid.min.js 没有随本次部署上传"
            );
          });
          // 允许重试：下次切到预览时会重新加载一次
          mermaidPromise = null;
        });
    }

    diagrams.forEach(function (fig) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "diagram__toggle";
      button.title = "查看源码";
      button.setAttribute("aria-label", "切换源码与预览");
      button.setAttribute("aria-pressed", "false");
      button.innerHTML = iconSvg("code");
      fig.appendChild(button);

      button.addEventListener("click", function () {
        var pre = fig.querySelector("pre.mermaid");
        var source = fig.getAttribute("data-source") || "";
        var svg = fig.getAttribute("data-svg") || "";
        var showSource = fig.classList.toggle("diagram--source");
        if (pre) {
          if (showSource) pre.textContent = source;
          else if (svg) pre.innerHTML = svg;
        }
        button.innerHTML = iconSvg(showSource ? "preview" : "code");
        button.title = showSource ? "查看预览" : "查看源码";
        button.setAttribute("aria-pressed", showSource ? "true" : "false");
        // 还没有图（加载失败或仍在渲染）：切回预览时顺手重试一次
        if (!showSource && !svg) renderAll();
      });
    });

    renderAll();

    // 读者切换亮暗后重渲染，图表配色跟着走
    new MutationObserver(function () {
      var theme = document.documentElement.dataset.theme;
      if (theme === lastTheme) return;
      lastTheme = theme;
      renderAll();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  // ── 友链图标：favicon 抓不到就回退成首字母 ──────────────────────────
  (function () {
    function swapToFallback(img) {
      var span = document.createElement("span");
      span.className = img.className + " link-card__avatar--fallback";
      span.textContent = img.getAttribute("data-fallback") || "?";
      if (img.parentNode) img.parentNode.replaceChild(span, img);
    }
    document.querySelectorAll("[data-favicon]").forEach(function (img) {
      // 图片可能在脚本执行前就已经失败了
      if (img.complete && img.naturalWidth === 0) {
        swapToFallback(img);
        return;
      }
      img.addEventListener("error", function () {
        swapToFallback(img);
      });
    });
  })();

  // ── 评论 ─────────────────────────────────────────────────────────────
  var form = document.querySelector("[data-comment-form]");
  var section = document.querySelector("[data-post-slug]");
  var statusEl = document.querySelector("[data-comment-status]");

  function setStatus(text, kind) {
    if (!statusEl) return;
    statusEl.textContent = text || "";
    statusEl.className = "comment-form__status" + (kind ? " comment-form__status--" + kind : "");
  }

  if (form && section) {
    var postSlug = section.getAttribute("data-post-slug");
    var parentInput = form.querySelector('input[name="parentId"]');
    var bodyInput = form.querySelector('textarea[name="body"]');
    var websiteInput = form.querySelector('input[name="website"]');

    // 回复：点「回复」= 填 parentId + 改 placeholder，不弹窗
    document.querySelectorAll("[data-reply-to]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (!parentInput || !bodyInput) return;
        parentInput.value = btn.getAttribute("data-reply-to") || "";
        var name = btn.getAttribute("data-reply-name") || "";
        bodyInput.placeholder = "回复 @" + name + "……";
        bodyInput.focus();
        bodyInput.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var body = (bodyInput && bodyInput.value.trim()) || "";
      if (!body) {
        setStatus("评论不能为空", "error");
        return;
      }

      var submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "提交中……";
      }
      setStatus("");

      fetch("/api/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          postId: null,
          postSlug: postSlug,
          parentId: parentInput ? parentInput.value || null : null,
          body: body,
          website: websiteInput ? websiteInput.value : ""
        })
      })
        .then(function (res) {
          return res.json().then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          });
        })
        .then(function (result) {
          if (result.ok) {
            window.location.reload();
            return;
          }
          var error = result.data && result.data.error;
          var message =
            error === "too_fast"
              ? "发得有点快，歇一会儿再来～"
              : error === "user_daily_limit"
                ? "今天的评论次数用完啦，明天再来吧～"
                : error === "daily_limit"
                  ? "今天的评论已经到上限啦，明天再来吧～"
                  : error === "banned_content"
                    ? form.getAttribute("data-banned-hint") || "评论包含不当内容，请修改后再试"
                    : error === "unauthorized"
                      ? "登录已过期，请重新登录"
                      : "发表失败，请稍后再试";
          setStatus(message, "error");
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "发表评论";
          }
        })
        .catch(function () {
          setStatus("网络异常，请稍后再试", "error");
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "发表评论";
          }
        });
    });
  }

  // ── 退出登录 ──────────────────────────────────────────────────────────
  var logoutBtn = document.querySelector("[data-logout]");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", function () {
      fetch("/api/auth/logout", { method: "POST" }).then(function () {
        window.location.reload();
      });
    });
  }

  // ── 作者身份：隐藏/删除评论（页面上直接操作，省一次进后台）──────────────
  document.querySelectorAll("[data-hide-comment]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var id = btn.getAttribute("data-hide-comment");
      var visible = btn.getAttribute("data-status") === "visible";
      fetch("/api/admin/comments/" + encodeURIComponent(id) + "/status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: visible ? "hidden" : "visible" })
      }).then(function () {
        window.location.reload();
      });
    });
  });

  document.querySelectorAll("[data-delete-comment]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (!window.confirm("确定删除这条评论吗？")) return;
      var id = btn.getAttribute("data-delete-comment");
      fetch("/api/admin/comments/" + encodeURIComponent(id), { method: "DELETE" }).then(function () {
        window.location.reload();
      });
    });
  });
})();
