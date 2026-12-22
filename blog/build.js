#!/usr/bin/env node
// Builds the blog from blog/posts/*.md into plain HTML.
//   node blog/build.js
// Writes blog/index.html, one blog/<post>.html per post, and the
// "AI news & tip of the day" block on the front page (between the
// ned:latest markers in index.html), plus sitemap.xml at the site root.
// No dependencies, no network.
// Fails loudly on a bad post so nothing half-built gets committed.
//
// Optional image fields: image (a path under /images/blog/), image_alt,
// and for photos that aren't ours, image_credit and image_credit_link.

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const BLOG = path.join(ROOT, "blog");
const POSTS = path.join(BLOG, "posts");
const HOME = path.join(ROOT, "index.html");
const SITE = "https://webbpageventura.co.uk";
// The @id of the business described on the home page (ProfessionalService).
const ORG_ID = SITE + "/#organization";
// Main pages listed in sitemap.xml (blog posts are added automatically).
// Add new top-level pages here. Leave out noindex pages.
const SITEMAP_PAGES = ["/", "/services", "/how-it-works", "/experience", "/neuro-spicy-cookbook/", "/ginganinja/"];
const TYPES = ["AI news", "AI tip"];
const REQUIRED = ["title", "date", "summary", "source", "source_name", "type"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

function fail(msg) {
  console.error("Blog build failed: " + msg);
  process.exit(1);
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Width and height of a JPEG, PNG or WebP file, read from its header so
// social sites can lay out the preview before downloading the picture.
// Returns null if the format isn't recognised (the tags are then left out).
function imageSize(file) {
  const b = fs.readFileSync(file);
  if (b.length > 24 && b.toString("ascii", 1, 4) === "PNG") {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const kind = b.toString("ascii", 12, 16);
    if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const n = b.readUInt32LE(21);
      return { width: (n & 0x3fff) + 1, height: ((n >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

function ukDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function parseFrontMatter(file, text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) fail(`${file}: missing front matter between --- lines`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const kv = line.match(/^([a-z_]+):\s*(.*)$/);
    if (!kv) fail(`${file}: can't read front matter line "${line}"`);
    meta[kv[1]] = kv[2].trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
  return { meta, body: m[2] };
}

// Inline Markdown: links, bold, italic. Text is escaped first.
function inline(s) {
  return esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, t, u) => `<a href="${u}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

// Block Markdown: ## and ### headings, - and 1. lists, paragraphs.
function markdown(md) {
  const out = [];
  for (const block of md.trim().split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).map((l) => l.trim());
    const h = lines[0].match(/^(#{2,3})\s+(.*)$/);
    if (h && lines.length === 1) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (lines.every((l) => /^[-*]\s+/.test(l))) {
      out.push("<ul>" + lines.map((l) => `<li>${inline(l.replace(/^[-*]\s+/, ""))}</li>`).join("") + "</ul>");
    } else if (lines.every((l) => /^\d+\.\s+/.test(l))) {
      out.push("<ol>" + lines.map((l) => `<li>${inline(l.replace(/^\d+\.\s+/, ""))}</li>`).join("") + "</ol>");
    } else {
      out.push(`<p>${inline(lines.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}

function loadPosts() {
  const files = fs.readdirSync(POSTS).filter((f) => f.endsWith(".md")).sort();
  const posts = files.map((file) => {
    const slug = file.replace(/\.md$/, "");
    if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      fail(`${file}: name must look like YYYY-MM-DD-some-slug.md`);
    }
    const { meta, body } = parseFrontMatter(file, fs.readFileSync(path.join(POSTS, file), "utf8"));
    for (const k of REQUIRED) if (!meta[k]) fail(`${file}: front matter is missing "${k}"`);
    if (!TYPES.includes(meta.type)) fail(`${file}: type must be one of ${TYPES.join(" / ")}`);
    if (meta.date !== slug.slice(0, 10)) fail(`${file}: date ${meta.date} doesn't match the file name`);
    if (!/^https?:\/\//.test(meta.source)) fail(`${file}: source must be a full link`);
    if (!/What this means for your business/.test(body)) fail(`${file}: needs a "What this means for your business" section`);
    if (meta.image) {
      if (!/^\/images\/blog\/[\w.-]+\.(jpe?g|png|webp)$/.test(meta.image)) fail(`${file}: image must be a file in /images/blog/`);
      if (!fs.existsSync(path.join(ROOT, meta.image))) fail(`${file}: image ${meta.image} doesn't exist`);
      if (!meta.image_alt) fail(`${file}: image needs image_alt (a short description for screen readers)`);
      if (meta.image_credit_link && !meta.image_credit) fail(`${file}: image_credit_link needs image_credit too`);
    }
    const imageDims = meta.image ? imageSize(path.join(ROOT, meta.image)) : null;
    return { ...meta, slug, url: `/blog/${slug}`, html: markdown(body), imageDims };
  });
  // Newest first; same-day posts by file name, last one first.
  return posts.reverse();
}

// The <title> shown in search results. Google cuts titles off at roughly
// 60 to 65 characters, so the " | Webb Page Ventura" suffix is only added
// when it still fits; on long post headlines it would just push the words
// that matter out of view. og:site_name already carries the business name.
function titleTag(title) {
  const full = `${title} | Webb Page Ventura`;
  return full.length <= 65 ? full : title;
}

function page({ title, description, canonical, current, main, image, imageDims, imageAlt, ogType = "website", extraHead = "" }) {
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-93R8LZEV92"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());

  gtag('config', 'G-93R8LZEV92');
</script>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="Webb Page Ventura">
<meta property="og:locale" content="en_GB">
${image ? `<meta property="og:image" content="${SITE}${image}">${imageDims ? `
<meta property="og:image:width" content="${imageDims.width}">
<meta property="og:image:height" content="${imageDims.height}">` : ""}${imageAlt ? `
<meta property="og:image:alt" content="${esc(imageAlt)}">` : ""}` : `<meta property="og:image" content="${SITE}/images/brand/share.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The Webb Page Ventura logo, two green leaves and a gold dot, beside the words Webb Page Ventura">`}
<meta name="twitter:card" content="summary_large_image">
<meta property="og:url" content="${SITE}${canonical}">
<link rel="canonical" href="${SITE}${canonical}">
<link rel="icon" href="/images/brand/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/images/brand/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<style>html{scroll-behavior:smooth}body{margin:0}img{max-width:100%}@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}</style>
<title>${esc(titleTag(title))}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Instrument+Sans:wght@400;500;600&family=DM+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="/styles.css">
${extraHead}
</head>
<body>
<header class="site">
  <div class="wrap site-row">
    <a class="wordmark" href="/"><img class="logo-mark" src="/images/brand/logo-mark.png" width="169" height="172" alt=""><span class="wordmark-text">Webb Page <span>Ventura</span></span></a>
    <nav class="site-nav" aria-label="Main">
      <a href="/services">Services</a>
      <a href="/how-it-works">How it works</a>
      <a href="/experience">Experience</a>
      <a href="/blog/"${current ? ' aria-current="page"' : ""}>Blog</a>
      <a href="/#about">About us</a>
      <a href="/#contact">Contact</a>
    </nav>
  </div>
</header>

<main class="wrap">
${main}
</main>

<footer class="site">
  <div class="wrap site-row">
    <span>© 2026 Webb Page Ventura</span>
    <span>AI setup, social media and customer service training for small businesses</span>
  </div>
</footer>
</body>
</html>
`;
}

function meta(p) {
  return `<p class="eyebrow post-meta"><span class="tag">${esc(p.type)}</span> <time datetime="${p.date}">${ukDate(p.date)}</time></p>`;
}

function figure(p, cls, eager) {
  if (!p.image) return "";
  const credit = p.image_credit
    ? `\n        <figcaption>Image: ${p.image_credit_link ? `<a href="${esc(p.image_credit_link)}">${esc(p.image_credit)}</a>` : esc(p.image_credit)}</figcaption>`
    : "";
  return `<figure class="${cls}">
        <img src="${p.image}" alt="${esc(p.image_alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'}>${credit}
      </figure>`;
}

// Article metadata for a post page: published date for social previews and
// schema.org BlogPosting for search engines. Only facts from the post's own
// front matter, plus the business name and logo already used site-wide.
function postHead(p) {
  const ld = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: p.title,
    description: p.summary,
    datePublished: p.date,
    // Google's Article guidelines recommend dateModified. Posts aren't
    // rewritten after they go out, so it is the publish date.
    dateModified: p.date,
    url: SITE + p.url,
    mainEntityOfPage: SITE + p.url,
    image: SITE + (p.image || "/images/brand/share.png"),
    isBasedOn: p.source,
    inLanguage: "en-GB",
    // Same @id as the business on the home page, so Google links each post
    // to the one Webb Page Ventura rather than a separate organisation.
    author: { "@type": "Organization", "@id": ORG_ID, name: "Webb Page Ventura", url: SITE + "/" },
    publisher: {
      "@type": "Organization",
      "@id": ORG_ID,
      name: "Webb Page Ventura",
      url: SITE + "/",
      logo: { "@type": "ImageObject", url: SITE + "/images/brand/logo-mark.png" },
    },
  };
  // Home > Blog > this post, so search results can show where the page sits.
  const crumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE + "/" },
      { "@type": "ListItem", position: 2, name: "Blog", item: SITE + "/blog/" },
      { "@type": "ListItem", position: 3, name: p.title, item: SITE + p.url },
    ],
  };
  // Stop "</script>" in a title or summary from closing the tag early.
  const toJson = (o) => JSON.stringify(o, null, 2).replace(/</g, "\\u003c");
  return `<meta property="article:published_time" content="${p.date}">
<script type="application/ld+json">
${toJson(ld)}
</script>
<script type="application/ld+json">
${toJson(crumbs)}
</script>`;
}

// Google shows roughly 155 to 160 characters of a meta description and cuts
// the rest off mid-sentence. When a summary runs longer, the meta and
// og:description keep only its opening whole sentences that fit in 160
// characters: Ned's own words, nothing added, no "…". If the first sentence
// alone is too long (or what fits is under 70 characters), the full summary
// stays. The lede, blog list and structured data always keep the full summary.
const META_DESCRIPTION_MAX = 160;
function metaDescription(summary) {
  if (summary.length <= META_DESCRIPTION_MAX) return summary;
  const sentences = summary.split(/(?<=[.!?])\s+(?=[A-Z0-9"“‘'])/);
  let out = "";
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > META_DESCRIPTION_MAX) break;
    out = next;
  }
  return out.length >= 70 ? out : summary;
}

// Search-result descriptions that differ from a post's summary, keyed by the
// post's file name. Used for the meta and og:description only; the post's
// Markdown, lede and structured data keep Ned's summary. Add one only when
// the SEO plan asks for it, using facts already in the post.
const SEO_DESCRIPTIONS = {
  "2026-10-25-ai-assistants-you-can-text":
    "AI assistants you can text by SMS, WhatsApp or iMessage can now book, schedule and send emails for you. Several are still in beta, so check privacy first.",
};

// "Read next" links from an older post to a newer one, keyed by the older
// post's file name. Rendered after the post body by this template, so Ned's
// Markdown stays untouched. The link text is always the target post's own
// title, read from its front matter; the build stops if the target is missing.
// Add one only when the SEO plan asks for it.
const READ_NEXT = {
  "2026-10-25-ai-assistants-you-can-text": {
    lead: "Prefer a phone line?",
    slug: "2026-11-13-ai-receptionist-small-business-uk",
  },
  "2026-10-29-christmas-auto-reply-and-opening-hours": {
    lead: "Planning your December posts too?",
    slug: "2026-11-11-christmas-social-media-posts-plan-with-ai",
  },
  "2026-11-17-ai-phishing-emails-small-business-uk": {
    lead: "Scammers can fake a voice on the phone too: agree a code word with your staff.",
    slug: "2026-12-07-ai-voice-cloning-scam-calls-code-word",
  },
};

function readNext(p) {
  const next = READ_NEXT[p.slug];
  if (!next) return "";
  const target = posts.find((q) => q.slug === next.slug);
  if (!target) fail(`READ_NEXT: ${p.slug} points to ${next.slug}, which isn't a post`);
  return `
    <p class="read-next">${esc(next.lead)} Read <a class="text-link" href="${target.url}">${esc(target.title)}</a>.</p>`;
}

function postPage(p) {
  return page({
    title: p.title,
    description: SEO_DESCRIPTIONS[p.slug] || metaDescription(p.summary),
    canonical: p.url,
    current: true,
    image: p.image,
    imageDims: p.imageDims,
    imageAlt: p.image_alt,
    ogType: "article",
    extraHead: postHead(p),
    main: `
  <article class="post">
    <header class="page-head stack">
      ${meta(p)}
      <h1>${esc(p.title)}</h1>
      <p class="lede">${esc(p.summary)}</p>
    </header>
    ${figure(p, "post-image", true)}
    <div class="prose">
${p.html}
    </div>${readNext(p)}
    <p class="source-credit">Source: <a href="${esc(p.source)}">${esc(p.source_name)}</a>. This is our own summary; read the original for the full story.</p>
    <p>Want a hand with AI in your own business? <a class="text-link" href="/services">See our services</a> or <a class="text-link" href="/#contact">book a free chat</a>.</p>
    <p><a class="text-link" href="/blog/">All posts</a></p>
  </article>
`,
  });
}

// Blog list thumbnails. The list shows each picture about 200px wide on
// desktop, so a 400px copy in /images/blog/thumbs/ (same file name) is plenty
// at double pixel density, about a tenth of the full picture's weight. On
// phones the list goes single-column and the picture runs the full width, so
// srcset lets the browser pick the full picture there. A post with no thumb
// yet simply uses its full picture, as before.
function thumbImg(p) {
  const thumb = `/images/blog/thumbs/${path.basename(p.image)}`;
  const thumbFile = path.join(ROOT, thumb);
  if (!fs.existsSync(thumbFile) || !p.imageDims) return `<img src="${p.image}" alt="" loading="lazy">`;
  const t = imageSize(thumbFile);
  // No width/height attributes: styles.css already reserves a 4:3 box.
  return `<img src="${thumb}" srcset="${thumb} ${t.width}w, ${p.image} ${p.imageDims.width}w" sizes="(max-width: 560px) 100vw, 200px" alt="" loading="lazy">`;
}

function indexPage(posts) {
  const items = posts.map((p) => `      <li${p.image ? ' class="has-image"' : ""}>
        ${p.image ? `<a class="post-thumb" href="${p.url}" tabindex="-1" aria-hidden="true">${thumbImg(p)}</a>` : ""}
        <div class="post-text">
        ${meta(p)}
        <h2><a href="${p.url}">${esc(p.title)}</a></h2>
        <p>${esc(p.summary)}</p>
        </div>
      </li>`).join("\n");
  const title = "AI News and Tips for Small Businesses";
  const description = "One useful bit of AI news or a practical AI tip each day, written in plain English for UK small businesses.";
  // Tells search engines this page is a blog and which posts belong to it,
  // using only what is already on the page (headlines, links and dates).
  const blogLd = {
    "@context": "https://schema.org",
    "@type": "Blog",
    name: title,
    description,
    url: SITE + "/blog/",
    inLanguage: "en-GB",
    publisher: { "@type": "Organization", "@id": ORG_ID, name: "Webb Page Ventura", url: SITE + "/" },
    blogPost: posts.map((p) => ({
      "@type": "BlogPosting",
      headline: p.title,
      url: SITE + p.url,
      datePublished: p.date,
    })),
  };
  return page({
    title,
    description,
    canonical: "/blog/",
    current: true,
    // Home > Blog, matching the breadcrumbs on the posts and main pages.
    extraHead: `<script type="application/ld+json">
${JSON.stringify({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: SITE + "/" },
    { "@type": "ListItem", position: 2, name: "Blog", item: SITE + "/blog/" },
  ],
}, null, 2)}
</script>
<script type="application/ld+json">
${JSON.stringify(blogLd, null, 2).replace(/</g, "\\u003c")}
</script>`,
    main: `
  <section class="page-head stack">
    <p class="eyebrow">Blog</p>
    <h1>AI news and tips, in plain English.</h1>
    <p class="lede">One useful bit of AI news or a practical tip each day, and what it means for a small business.</p>
  </section>

  <section aria-label="All posts">
    <ul class="post-list">
${items}
    </ul>
  </section>
`,
  });
}

function homeBlock(posts) {
  const [latest, ...rest] = posts;
  const earlier = rest.slice(0, 3).map((p) => `          <li><a href="${p.url}">${esc(p.title)}</a> <time datetime="${p.date}">${ukDate(p.date)}</time></li>`).join("\n");
  return `<!-- ned:latest:start (generated by blog/build.js, don't edit by hand) -->
  <section id="ai-today" aria-labelledby="ai-today-h">
    <div class="section-head">
      <p class="eyebrow">AI news &amp; tip of the day</p>
      <h2 id="ai-today-h">One useful AI thing a day.</h2>
    </div>
    <div class="today">
      <article class="today-latest">
        ${latest.image ? `<a class="today-image" href="${latest.url}" tabindex="-1" aria-hidden="true"><img src="${latest.image}" alt="" loading="lazy"></a>` : ""}
        ${meta(latest)}
        <h3><a href="${latest.url}">${esc(latest.title)}</a></h3>
        <p class="today-summary">${esc(latest.summary)}</p>
        <a class="text-link" href="${latest.url}">Read more</a>
      </article>
      <div class="today-earlier">
        <p class="eyebrow">Earlier</p>
${earlier ? `        <ul>\n${earlier}\n        </ul>` : `        <p>More posts coming soon.</p>`}
        <a class="text-link" href="/blog/">See all posts</a>
      </div>
    </div>
  </section>
  <!-- ned:latest:end -->`;
}

const posts = loadPosts();
if (!posts.length) fail("no posts in blog/posts");

// Remove pages for posts that no longer exist, then write the rest.
const keep = new Set(posts.map((p) => p.slug + ".html").concat("index.html"));
for (const f of fs.readdirSync(BLOG)) {
  if (f.endsWith(".html") && !keep.has(f)) fs.unlinkSync(path.join(BLOG, f));
}
for (const p of posts) fs.writeFileSync(path.join(BLOG, p.slug + ".html"), postPage(p));
fs.writeFileSync(path.join(BLOG, "index.html"), indexPage(posts));

const home = fs.readFileSync(HOME, "utf8");
const marker = /<!-- ned:latest:start[\s\S]*?<!-- ned:latest:end -->/;
if (!marker.test(home)) fail("index.html is missing the ned:latest markers");
fs.writeFileSync(HOME, home.replace(marker, homeBlock(posts)));

// The home page carries the latest post (the ned:latest block), so it changes
// whenever a post is added: give it the newest post's date. The other main
// pages have no reliable date, so they get no lastmod rather than a wrong one.
const sitemapUrls = SITEMAP_PAGES.map((u) => (u === "/" ? { loc: SITE + u, lastmod: posts[0].date } : { loc: SITE + u }))
  .concat({ loc: `${SITE}/blog/`, lastmod: posts[0].date })
  .concat(posts.map((p) => ({ loc: SITE + p.url, lastmod: p.date })));
fs.writeFileSync(path.join(ROOT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`);

console.log(`Built ${posts.length} post(s). Latest: ${posts[0].date} ${posts[0].title}`);
