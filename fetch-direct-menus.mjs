#!/usr/bin/env node
/**
* fetch-direct-menus.mjs
*
* 全15チェーンの期間限定メニューを menus.json に生成するスタンドアロンスクリプト。
*  - 直接取得6チェーン（directOfficialOnly）: 各公式サイトから直接取得
*  - タベカル系9チェーン: タベカルAPIで商品を取得し、公式画像を付与
*
* 取得ロジックは pugyon/Menus の scripts/sync-tabecal.js から移植したもの。
* 外部依存なし（Node 20 組み込み fetch のみ）。永続キャッシュは持たず、
* 画像解決のキャッシュとして前回生成された menus.json を読み、同一商品の
* image を引き継いでから不足分だけを新規に解決する。
* 取得失敗で0件になったチェーンは既存 menus.json の前回データを維持する。
*
* 出力:./menus.json
* { "generated_at": ISO文字列,
* "chains": { "<slug>": { "name": 表示名, "items": [...]}}}
*/
import { writeFile, readFile} from 'node:fs/promises';
import { dirname, join} from 'node:path';
import { fileURLToPath} from 'node:url';

const OUTPUT_PATH = join(dirname(fileURLToPath(import.meta.url)), 'menus.json');
const GEMINI_PRICES_PATH = join(dirname(fileURLToPath(import.meta.url)), 'gemini-prices.json');
const PRICE_PLACEHOLDER = '店舗公表値';
const TABECAL_API_BASE = 'https://tabecal.com/api/v1';

/* 対象チェーン（pugyon/Menus の chains.json の15件と同内容。
   directOfficialOnly: true の6件は公式サイト直接取得、それ以外はタベカルAPI経由） */
const CHAINS = [
{
id: 'bikkuri-donkey', name: 'びっくりドンキー', slug: 'bikkuri-donkey', domain: 'bikkuri-donkey.com',
menuPage: 'https://www.bikkuri-donkey.com/menu/',
logo: 'https://www.bikkuri-donkey.com/control-panel/wp-content/themes/donkey2022/images/logo.svg',
emoji: '🌕', bg: '#fff3cd', defaultCategory: '期間限定', enabled: true
},
{
id: 'mcdonalds', name: 'マクドナルド', slug: 'mcdonalds', domain: 'mcdonalds.co.jp',
menuPage: 'https://www.mcdonalds.co.jp/menu/',
logo: 'https://www.mcdonalds.co.jp/assets/images/mcd-logo.svg',
emoji: '🍔', bg: '#fbe3c7', defaultCategory: '月見フェア', enabled: true
},
{
id: 'gusto', name: 'ガスト', slug: 'gusto', domain: 'skylark.co.jp',
menuPage: 'https://www.skylark.co.jp/gusto/menu/',
logo: 'https://www.skylark.co.jp/site_resource/gusto/images/logo.svg',
emoji: '🍳', bg: '#fce7df', defaultCategory: '新メニュー', enabled: true
},
{
id: 'bamiyan', name: 'バーミヤン', slug: 'bamiyan', domain: 'skylark.co.jp',
menuPage: 'https://www.skylark.co.jp/bamiyan/menu/',
logo: 'https://takeout.skylark.co.jp/image/brand/bm.webp?t=1784170065024',
emoji: '🥟', bg: '#faecd5', defaultCategory: '期間限定', enabled: true
},
{
id: 'joyfull', name: 'ジョイフル', slug: 'joyfull', domain: 'joyfull.co.jp',
menuPage: 'https://www.joyfull.co.jp/menu/',
logo: 'https://files.joyfull.co.jp/assets/front/img/joyfull-logo-cut.png',
emoji: '🍖', bg: '#ffecd9', defaultCategory: 'コラボ限定', enabled: true,
// 「世界の山ちゃん」コラボは2026年の販売終了を公式特集ページで確認（2026-12-01）。
// 公式商品ページも削除済みだがタベカル側に残っているため、名称で除外する。
excludeNameIncludes: ['世界の山ちゃん幻のコショウ'],
// 公式の商品詳細ページが 404 の商品は販売終了として落とす（特集ページで終了確認済みの残存対策）
dropWhenSourcePage404: true
},
{
id: 'nakau', name: 'なか卯', slug: 'nakau', domain: 'nakau.co.jp',
menuPage: 'https://www.nakau.co.jp/jp/menu/',
logo: 'https://www.nakau.co.jp/jp/sp/assets/img/common/header_logo.png',
emoji: '🍚', bg: '#fff2d9', enabled: true
},
{
id: 'sushiro', name: 'スシロー', slug: 'sushiro', domain: 'akindo-sushiro.co.jp',
menuPage: 'https://www.akindo-sushiro.co.jp/menu/',
logo: 'https://www.akindo-sushiro.co.jp/assets/images/pages/common/office_logo.svg',
emoji: '🍣', bg: '#fce8d5', defaultCategory: 'フェア限定', enabled: true
},
{
id: 'yumean', name: '夢庵', slug: 'yumean', domain: 'skylark.co.jp',
menuPage: 'https://www.skylark.co.jp/yumean/menu/',
logo: 'https://www.skylark.co.jp/site_resource/yumean/images/logo.svg',
emoji: '🍱', bg: '#e9f2dc', defaultCategory: '季節のおすすめ', enabled: true
},
{
id: 'olive-no-oka', name: 'オリーブの丘', slug: 'olive-no-oka', domain: 'olivenooka.jp',
menuPage: 'https://www.olivenooka.jp/menu/index.html',
logo: 'https://www.olivenooka.jp/images/common/logo.png',
emoji: '🫒', bg: '#eef2dc', defaultCategory: '期間限定', enabled: true
},
{
id: 'katsuya', name: 'かつや', slug: 'katsuya', domain: 'arclandservice.co.jp',
menuPage: 'https://www.arclandservice.co.jp/katsuya/menu/',
logo: 'https://www.arclandservice.co.jp/katsuya/wp-content/themes/arclandservice-group/assets/img/katsuya/common/logo.svg',
emoji: '🍛', bg: '#f9e0c7', defaultCategory: '期間限定', directOfficialOnly: true, enabled: true
},
{
id: 'karayama', name: 'からやま', slug: 'karayama', domain: 'arclandservice.co.jp',
menuPage: 'https://www.arclandservice.co.jp/karayama/menu/',
logo: 'https://www.arclandservice.co.jp/karayama/wp-content/themes/arclandservice-group/assets/img/karayama/common/logo.svg',
emoji: '🍗', bg: '#fef08a', defaultCategory: '期間限定', directOfficialOnly: true, enabled: true
},
{
id: 'cocos', name: 'ココス', slug: 'cocos-jpn', domain: 'cocos-jpn.co.jp',
menuPage: 'https://www.cocos-jpn.co.jp/menu/',
logo: 'https://www.cocos-jpn.co.jp/files/common/logo.png',
emoji: '🍽️', bg: '#fef3c7', defaultCategory: '期間限定', directOfficialOnly: true, enabled: true
},
{
id: 'sutadonya', name: '伝説のすた丼屋', slug: 'sutadonya', domain: 'sutadonya.com',
menuPage: 'https://sutadonya.com/menu/',
logo: 'https://sutadonya.com/wp/wp-content/themes/sutadon/shared/img/shared/logo.png',
emoji: '🥩', bg: '#fee2e2', defaultCategory: '期間限定', directOfficialOnly: true, enabled: true
},
{
id: 'marugen', name: '丸源ラーメン', slug: 'marugen', domain: 'syodai-marugen.jp',
menuPage: 'https://www.syodai-marugen.jp/menu/season',
logo: 'https://www.syodai-marugen.jp/wp-content/themes/official2026/assets/images/common/logo.svg',
emoji: '🍜', bg: '#fde8e8', defaultCategory: '期間限定', directOfficialOnly: true, enabled: true
},
{
id: 'kagetsu', name: 'らあめん花月嵐', slug: 'kagetsu', domain: 'kagetsu.co.jp',
menuPage: 'https://www.kagetsu.co.jp/menu/limited/',
logo: 'https://www.kagetsu.co.jp/wp-content/themes/main-theme/images/common/logo-main.png',
emoji: '🌙', bg: '#fff0e0', defaultCategory: '期間限定', directOfficialOnly: true, enabled: true
}
];

const BROWSER_HEADERS = {
'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

async function fetchWithRetry(url, timeoutMs = 6000, maxRetries = 1) {
for (let attempt = 1; attempt <= maxRetries; attempt++) {
try {
const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs)});
if (res.ok) return res;
console.warn(`[Fetch Notice] ${url} returned ${res.status}`);
if (res.status === 404) return null;
} catch (err) {
console.warn(`[Fetch Notice] ${url} error (${err.message})`);
if (attempt === maxRetries) return null;
await new Promise(r => setTimeout(r, 400));
}
}
return null;
}

async function fetchText(url, timeoutMs = 8000) {
try {
const res = await fetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow'});
if (!res.ok) return null;
return await res.text();
} catch {
return null;
}
}

/* =====================================================================
* HTML からの画像候補抽出（og:image / twitter:image / JSON-LD）
* ===================================================================== */
function resolveUrlMaybeRelative(u, base) {
if (!u) return '';
try { return new URL(u, base).href;} catch { return u;}
}

function extractJsonLdImage(html) {
const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
const imageOf = (node) => {
if (!node || typeof node!== 'object') return '';
if (typeof node.image === 'string') return node.image;
if (Array.isArray(node.image)) {
for (const im of node.image) {
if (typeof im === 'string') return im;
if (im && typeof im.url === 'string') return im.url;
}
}
if (node.image && typeof node.image.url === 'string') return node.image.url;
return '';
};
const flatten = (data, acc = []) => {
if (Array.isArray(data)) { data.forEach(d => flatten(d, acc)); return acc;}
if (data && typeof data === 'object') {
acc.push(data);
if (Array.isArray(data['@graph'])) data['@graph'].forEach(d => flatten(d, acc));
}
return acc;
};
const PRODUCT_TYPES = ['Product', 'Recipe', 'MenuItem', 'Article', 'NewsArticle', 'BlogPosting', 'WebPage'];
const typeOf = (node) => {
const t = node['@type'];
return Array.isArray(t)? t.join(' '): (t || '');
};
for (const b of blocks) {
try {
const nodes = flatten(JSON.parse(b[1].trim()));
for (const node of nodes) {
if (PRODUCT_TYPES.some(t => typeOf(node).includes(t))) {
const v = imageOf(node);
if (v) return v;
}
}
for (const node of nodes) {
if (/Person|Organization/i.test(typeOf(node))) continue;
const v = imageOf(node);
if (v) return v;
}
} catch { /* JSON-LDが壊れているページは無視 */}
}
return '';
}

function extractMetaImages(html, baseUrl) {
const get = (re) => { const m = html.match(re); return m? resolveUrlMaybeRelative(m[1], baseUrl): '';};
const og = get(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["']/i)
|| get(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
const twitter = get(/<meta[^>]+name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i)
|| get(/<meta[^>]+content=["']([^"']+)["'][^>]*name=["']twitter:image["']/i);
const jsonLd = resolveUrlMaybeRelative(extractJsonLdImage(html), baseUrl);
return { jsonLd, og, twitter};
}

function isGenericImageUrl(u) {
if (!u) return true;
let host = '';
let path = u;
try { const parsed = new URL(u); host = parsed.hostname; path = parsed.pathname;} catch { /* 相対URLなどはパス扱い */}
if (/(^|\.)gravatar\.com$/i.test(host)) return true;
return /(ogp|og_img|og-image|ogimage|logo|default|noimage|no_image|placeholder|avatar)/i.test(path);
}

function extractPageImageNearName(html, name, baseUrl) {
if (!name) return '';
const nameIdx = html.indexOf(name);
if (nameIdx < 0) return '';
const candidates = [];
const re = /(?:https?:)?\/\/[^\s"'<>]+?\.(?:png|jpe?g|webp)/gi;
let m;
while ((m = re.exec(html))!== null) {
const u = resolveUrlMaybeRelative(m[0].startsWith('//')? 'https:' + m[0]: m[0], baseUrl);
if (isGenericImageUrl(u)) continue;
if (!/(menu|cmsimage|uploads|product)/i.test(u)) continue;
candidates.push({ url: u, dist: Math.abs(m.index - nameIdx)});
}
candidates.sort((a, b) => a.dist - b.dist);
return candidates.length && candidates[0].dist < 6000? candidates[0].url: '';
}

function normalizeName(s) {
return (s || '')
.replace(/[\s　]/g, '')
.replace(/[〜～]/g, '〜')
.replace(/[（]/g, '(')
.replace(/[）]/g, ')')
.replace(/[®™]/g, '')
.replace(/坦/g, '担')
.toLowerCase();
}

/* =====================================================================
* 商品リンク（sourceUrl）の品質検証（sync-tabecal.js の classifyItemLink 移植）
* ===================================================================== */
function isDomainRootUrl(u) {
if (!u) return false;
try {
const p = new URL(u).pathname;
return p === '' || p === '/' || /\/index\.(html?|php|shtml)$/i.test(p);
} catch { return false;}
}

function nameMatchKeys(name) {
const n = normalizeName(name);
const keys = new Set();
if (n) keys.add(n);
const stripTail = (s) => s.replace(/\([^()]*\)$/, '');
const stripHead = (s) => s.replace(/^]*】/, '');
for (const v of [stripTail(n), stripHead(n), stripHead(stripTail(n))]) if (v) keys.add(v);
for (let cut = 2; cut <= 8; cut++) {
if (n.length - cut >= 6) keys.add(n.slice(cut));
}
return [...keys].filter(k => k.length >= 3);
}

function nameTokensMatch(name, normalizedHaystack) {
const toks = (name || '').split(/[\s　]+/).map(normalizeName).filter(t => t.length >= 2);
if (toks.length < 2) return false;
return toks.every(t => normalizedHaystack.includes(t));
}

function extractPageTitle(html) {
const m = (html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
return m? m[1].replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').trim(): '';
}

function htmlToPlainText(html) {
return (html || '')
.replace(/<script[\s\S]*?<\/script>/gi, ' ')
.replace(/<style[\s\S]*?<\/style>/gi, ' ')
.replace(/<[^>]+>/g, ' ')
.replace(/&[a-z#0-9]+;/gi, ' ');
}

const linkPageCache = new Map();
async function fetchTextCached(url) {
if (!linkPageCache.has(url)) linkPageCache.set(url, await fetchText(url, 9000));
return linkPageCache.get(url);
}

async function classifyItemLink({ name, chain, url}) {
const menuPage = chain?.menuPage || '';
if (!url) return { url: menuPage, quality: 'fallback', reason: 'empty'};
if (menuPage && url === menuPage) return { url, quality: 'fallback', reason: 'menu_page'};
if (isDomainRootUrl(url)) return { url: menuPage || url, quality: 'fallback', reason: 'domain_root'};
const html = await fetchTextCached(url);
if (!html) return { url, quality: 'unverified', reason: 'fetch_failed'};
const title = extractPageTitle(html);
if (title.includes('店のメニュー')) return { url: menuPage || url, quality: 'fallback', reason: 'store_page'};
const keys = nameMatchKeys(name);
const nTitle = normalizeName(title);
if (keys.some(k => nTitle.includes(k)) || nameTokensMatch(name, nTitle)) {
return { url, quality: 'exact', reason: null};
}
const nText = normalizeName(htmlToPlainText(html));
if (keys.some(k => nText.includes(k)) || nameTokensMatch(name, nText)) {
return { url, quality: 'contains', reason: null};
}
return { url, quality: 'unverified', reason: 'name_not_found'};
}

/* =====================================================================
 * 画像リゾルバ（sync-tabecal.js の resolveOfficialImage 移植）
 * 永続キャッシュの代わりに実行内メモリキャッシュのみ使う。
 * 優先順位: メモリキャッシュ → 商品ページ og/JSON-LD → 公式索引ページ
 *           → WordPress REST → Yahoo!画像検索
 * ===================================================================== */
const imageMemCache = new Map(); // `${brand}|${name}` -> result

/* =====================================================================
 * 公式JSONインデックス（スカイラーク: ガスト / バーミヤン / 夢庵）
 * https://www.skylark.co.jp/{brand}/menu/json/menu_detail.json を
 * 1回だけ取得し、商品名 → { image, sourceUrl, price } の対応表を作る。
 * （sync-tabecal.js の loadSkylarkIndex 移植。画像・価格の両方に使う）
 * ===================================================================== */
const skylarkIndexCache = new Map(); // slug -> Map(normalizedName -> entry)
const skylarkUidIndexCache = new Map(); // slug -> Map(menu_uid -> entry)

function skylarkTaxIncludedPrice(v) {
  const money = String(v?.money ?? '');
  const taxInM = money.match(/税込\s*[¥￥]\s*([0-9,]+)/);
  if (taxInM) return parseInt(taxInM[1].replace(/,/g, ''), 10);
  const num = parseInt(money.replace(/[^0-9]/g, ''), 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  switch (String(v?.tax ?? '')) {
    case '0': return num;
    case '2': return Math.round(num * 1.1);
    case '3': return Math.round(num * 1.08);
    default: return null;
  }
}

function skylarkEntryPrice(it) {
  const vals = Array.isArray(it.valiation) ? it.valiation : [];
  const prices = [];
  for (const v of vals) {
    const p = skylarkTaxIncludedPrice(v);
    if (p != null) prices.push(p);
  }
  if (prices.length === 0) return '';
  const uniq = [...new Set(prices)];
  if (uniq.length === 1) return `¥${uniq[0].toLocaleString('ja-JP')}`;
  return `¥${Math.min(...uniq).toLocaleString('ja-JP')}〜`;
}

async function loadSkylarkIndex(chain) {
  const slug = chain.slug || chain.id;
  if (skylarkIndexCache.has(slug)) return skylarkIndexCache.get(slug);
  let index = null;
  if ((chain.domain || '').includes('skylark.co.jp') && (slug === 'gusto' || slug === 'bamiyan' || slug === 'yumean')) {
    try {
      const res = await fetchWithRetry(`https://www.skylark.co.jp/${slug}/menu/json/menu_detail.json`, 10000, 1);
      if (res) {
        const json = await res.json();
        const list = Array.isArray(json?.list) ? json.list : [];
        index = new Map();
        const uidIndex = new Map();
        for (const it of list) {
          if (!it.menu_name || !it.menu_uid) continue;
          const imgPath = it.menu_image || it.meta?.image || '';
          const entry = {
            image: imgPath ? `https://www.skylark.co.jp${imgPath.startsWith('/') ? '' : '/'}${imgPath}` : '',
            sourceUrl: `https://www.skylark.co.jp/${slug}/menu/menu_detail.html?mid=${it.menu_uid}`,
            rawName: it.menu_name,
            price: skylarkEntryPrice(it)
          };
          index.set(normalizeName(it.menu_name), entry);
          uidIndex.set(String(it.menu_uid), entry);
        }
        skylarkUidIndexCache.set(slug, uidIndex);
        console.log(`[Official JSON] ${chain.name}: menu_detail.json から ${index.size} 件のインデックスを構築`);
      }
    } catch (err) {
      console.warn(`[Official JSON] ${chain.name}: 取得失敗`, err.message);
    }
  }
  skylarkIndexCache.set(slug, index);
  return index;
}

async function loadSkylarkUidIndex(chain) {
  const slug = chain.slug || chain.id;
  if (!skylarkUidIndexCache.has(slug)) await loadSkylarkIndex(chain);
  return skylarkUidIndexCache.get(slug) || null;
}

function lookupSkylarkIndex(index, name) {
  if (!index) return null;
  const key = normalizeName(name);
  if (index.has(key)) return index.get(key);
  if (key.length >= 5) {
    for (const [k, v] of index.entries()) {
      if (k.includes(key) || key.includes(k)) return v;
    }
  }
  return null;
}

const menuIndexHtmlCache = new Map();

async function findProductPageOnIndex(chain, name) {
  const menuPage = chain.menuPage;
  if (!menuPage) return '';
  if (!menuIndexHtmlCache.has(menuPage)) {
    menuIndexHtmlCache.set(menuPage, await fetchText(menuPage, 9000));
  }
  const html = menuIndexHtmlCache.get(menuPage);
  if (!html) return '';
  const target = normalizeName(name);
  if (!target) return '';
  const anchorRe = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRe.exec(html)) !== null) {
    const text = normalizeName(m[2].replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' '));
    if (text.length >= 4 && (text.includes(target) || (target.length >= 5 && target.includes(text)))) {
      const url = resolveUrlMaybeRelative(m[1], menuPage);
      if (url && chain.domain && url.includes(chain.domain)) return url;
    }
  }
  return '';
}

async function resolveViaOgPipeline(pageUrl, chain, name) {
  if (!pageUrl) return null;
  const html = await fetchTextCached(pageUrl);
  if (!html) return null;
  if (extractPageTitle(html).includes('店のメニュー')) return null;
  const { jsonLd, og, twitter } = extractMetaImages(html, pageUrl);
  const onDomain = chain?.domain ? pageUrl.includes(chain.domain) : false;
  for (const [img, method] of [[jsonLd, 'json_ld'], [og, 'og_image'], [twitter, 'og_image']]) {
    if (img && !isGenericImageUrl(img)) {
      return { image: img, sourceUrl: pageUrl, isOfficial: onDomain, method };
    }
  }
  const near = extractPageImageNearName(html, name, pageUrl);
  if (near) {
    return { image: near, sourceUrl: pageUrl, isOfficial: onDomain, method: 'page_img' };
  }
  return null;
}

function wpBaseFromChain(chain) {
  const logo = chain?.logo || '';
  const i = logo.indexOf('/wp-content/');
  return i > 0 ? logo.slice(0, i) : null;
}

async function resolveViaWpRest(chain, name) {
  const base = wpBaseFromChain(chain);
  if (!base) return null;
  try {
    const res = await fetchWithRetry(`${base}/wp-json/wp/v2/search?search=${encodeURIComponent(name)}&per_page=5`, 6000, 1);
    if (!res) return null;
    const arr = await res.json().catch(() => null);
    if (!Array.isArray(arr)) return null;
    for (const hit of arr) {
      if (hit?.url && chain.domain && hit.url.includes(chain.domain)) {
        const og = await resolveViaOgPipeline(hit.url, chain, name);
        if (og) return og;
      }
    }
  } catch { /* WP RESTが無効なサイトでは静かにフォールスルー */ }
  return null;
}

async function searchYahooImages(query, timeoutMs = 4500) {
  const url = `https://search.yahoo.co.jp/image/search?p=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return [];
    const html = await res.text();
    const scriptMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (!scriptMatch) return [];
    const data = JSON.parse(scriptMatch[1]);
    return data.props?.initialProps?.pageProps?.algos || [];
  } catch {
    return [];
  }
}

async function resolveViaYahoo(brand, name, chain) {
  const domain = chain?.domain || '';
  const fallbackUrl = chain?.menuPage || (domain ? `https://${domain}/` : 'https://google.com/');
  if (!domain) return null;

  const pickFromAlgos = (algos) => {
    const match = algos.find(r => (r.refererUrl || '').includes(domain) || (r.original?.url || '').includes(domain));
    return match || null;
  };

  const siteAlgos = await searchYahooImages(`${brand} ${name} site:${domain}`);
  const siteMatch = pickFromAlgos(siteAlgos);
  if (siteMatch) {
    const referer = siteMatch.refererUrl || siteMatch.shareUrl || '';
    if (referer && referer.includes(domain)) {
      const og = await resolveViaOgPipeline(referer, chain, name);
      if (og) return og;
    }
    const imgUrl = siteMatch.original?.url || siteMatch.main?.url || siteMatch.imageSrc || '';
    if (imgUrl) {
      return {
        image: imgUrl,
        sourceUrl: referer && referer.includes(domain) ? referer : fallbackUrl,
        isOfficial: true,
        method: 'official_site_search'
      };
    }
  }

  const generalAlgos = await searchYahooImages(`${brand} ${name}`, 4000);
  const generalMatch = pickFromAlgos(generalAlgos);
  if (generalMatch) {
    const referer = generalMatch.refererUrl || generalMatch.shareUrl || '';
    if (referer && referer.includes(domain)) {
      const og = await resolveViaOgPipeline(referer, chain, name);
      if (og) return og;
    }
    const imgUrl = generalMatch.original?.url || generalMatch.main?.url || generalMatch.imageSrc || '';
    if (imgUrl) {
      return {
        image: imgUrl,
        sourceUrl: referer && referer.includes(domain) ? referer : fallbackUrl,
        isOfficial: true,
        method: 'general_official_match'
      };
    }
  }
  if (generalAlgos.length > 0) {
    const top = generalAlgos[0];
    const imgUrl = top.original?.url || top.main?.url || top.imageSrc || '';
    if (imgUrl) {
      return { image: imgUrl, sourceUrl: fallbackUrl, isOfficial: false, method: 'general_top' };
    }
  }
  return null;
}

async function resolveOfficialImage({ brand, name, chain, sourceUrlHint = '' }) {
  const key = `${brand}|${name}`;
  const cached = imageMemCache.get(key);
  if (cached && cached.image) {
    return {
      image: cached.image,
      sourceUrl: cached.sourceUrl || sourceUrlHint || chain?.menuPage || '',
      isOfficial: cached.isOfficial !== false,
      method: cached.method || 'cached'
    };
  }

  const fallbackUrl = chain?.menuPage || sourceUrlHint || '';
  let result = null;

  // 公式JSON（スカイラーク）を最優先で参照する（sync-tabecal.js と同じ順序）
  if (!result && chain) {
    const index = await loadSkylarkIndex(chain);
    const hit = lookupSkylarkIndex(index, name);
    if (hit && hit.image) {
      result = { image: hit.image, sourceUrl: hit.sourceUrl, isOfficial: true, method: 'official_json' };
    } else if (hit && hit.sourceUrl && !sourceUrlHint) {
      sourceUrlHint = hit.sourceUrl;
    }
  }

  const isSpecificPage = (u) => u && chain?.menuPage && u !== chain.menuPage && !u.endsWith('/index.html');
  if (!result && isSpecificPage(sourceUrlHint)) {
    result = await resolveViaOgPipeline(sourceUrlHint, chain, name);
    if (result && !result.isOfficial && chain?.domain && !sourceUrlHint.includes(chain.domain)) result = null;
  }

  if (!result && chain) {
    const pageUrl = await findProductPageOnIndex(chain, name);
    if (pageUrl) {
      result = await resolveViaOgPipeline(pageUrl, chain, name);
    }
  }

  if (!result && chain) {
    result = await resolveViaWpRest(chain, name);
  }

  if (!result) {
    result = await resolveViaYahoo(brand, name, chain || {});
    if (result) await new Promise(r => setTimeout(r, 300));
  }

  if (!result) {
    result = { image: '', sourceUrl: sourceUrlHint || fallbackUrl, isOfficial: false, method: 'fallback_menu_page' };
  }
  if (!result.sourceUrl) result.sourceUrl = sourceUrlHint || fallbackUrl;
  if (isDomainRootUrl(result.sourceUrl)) {
    result.sourceUrl = chain?.menuPage || '';
  }

  // 解決した画像 URL 自体がリンク切れなら採用しない（2026-12-01）
  if (result.image && !result.image.startsWith('data:')) {
    try {
      const res = await fetch(result.image, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(8000) });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.status === 404 || res.status === 410 || (res.ok && ct.includes('text/html'))) {
        console.warn(`[Image] リンク切れ画像を不採用にしました: ${brand} / ${name} -> ${result.image}`);
        result = { image: '', sourceUrl: result.sourceUrl || sourceUrlHint || fallbackUrl, isOfficial: false, method: 'dead_image_dropped' };
      }
    } catch { /* 判定不能なものはそのまま採用する */ }
  }

  if (result.image) imageMemCache.set(key, result);
  return result;
}

/* =====================================================================
* 丸源ラーメン（syodai-marugen.jp / WordPress）の期間限定メニュー取得
* 優先順位: (1) WP REST API JSON → (2) RSS → (3) HTML構造パース
* （2026-11-04 時点では REST はサイト側で無効化、RSS はニュース専用のため
* 実効経路は HTML パース）
* ===================================================================== */
const MARUGEN_BASE = 'https://www.syodai-marugen.jp';

function findImgTagByClass(html, classToken) {
const re = /<img[^>]*>/g;
let m;
while ((m = re.exec(html))!== null) {
if (m[0].includes(classToken)) return m[0];
}
return '';
}

function imgAttr(tag, attr) {
if (!tag) return '';
const m = tag.match(new RegExp(`${attr}="([^"]*)"`));
return m? m[1]: '';
}

async function tryMarugenWpRest(chain) {
try {
const res = await fetchWithRetry(`${MARUGEN_BASE}/wp-json/wp/v2/types`, 6000, 1);
if (!res) return null;
const types = await res.json().catch(() => null);
if (!types || typeof types!== 'object' || types.code) return null;
const typeKey = Object.keys(types).find(k => /menu|season/.test(k)
|| /menu|season/.test(types[k]?.rest_base || ''));
if (!typeKey) return null;
const restBase = types[typeKey].rest_base || typeKey;
const listRes = await fetchWithRetry(`${MARUGEN_BASE}/wp-json/wp/v2/${restBase}?per_page=50`, 8000, 1);
if (!listRes) return null;
const posts = await listRes.json().catch(() => null);
if (!Array.isArray(posts)) return null;
const items = [];
for (const p of posts) {
const name = htmlToPlainText(p.title?.rendered || '').replace(/\s+/g, ' ').trim();
if (!name) continue;
const body = htmlToPlainText(p.content?.rendered || '');
const taxM = body.match(/税込\s*([0-9,]+)\s*円/);
items.push({
name,
price: taxM? `¥${taxM[1]}`: '',
detail: '',
image: p._embedded?.['wp:featuredmedia']?.[0]?.source_url || '',
sourceUrl: p.link || chain.menuPage,
periodText: ''
});
}
return items.length > 0? items: null;
} catch {
return null;
}
}

async function tryMarugenRss(chain) {
try {
const xml = await fetchText(`${MARUGEN_BASE}/feed`, 8000);
if (!xml) return null;
const items = [];
for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
const b = m[1];
const link = (b.match(/<link>([^<]+)<\/link>/) || [])[1] || '';
if (!/\/menu\/season/.test(link)) continue;
const rawContent = (b.match(/<content:encoded>([\s\S]*?)<\/content:encoded>/) || [])[1] || '';
const imgM = rawContent.match(/<img[^>]+src="([^"]+)"/);
const body = htmlToPlainText(rawContent);
const taxM = body.match(/税込\s*([0-9,]+)\s*円/);
const title = htmlToPlainText((b.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').replace(/\s+/g, ' ').trim();
if (!title ||!taxM ||!imgM) continue;
items.push({
name: title,
price: `¥${taxM[1]}`,
detail: '',
image: imgM[1],
sourceUrl: link,
periodText: ''
});
}
return items.length > 0? items: null;
} catch {
return null;
}
}

function extractMarugenPeriod(html) {
const text = htmlToPlainText(html).replace(/\s+/g, ' ');
const cleaned = text.replace(/下記店舗では販売期間が異なります[\s\S]{0,320}/g, '');
const m = cleaned.match(/(20\d\d年\d+月\d+日)\s*[〜～~]\s*(20\d\d年\d+月\d+日)/);
return m? `${m[1]}〜${m[2]}`: '';
}

function parseMarugenSeasonSections(html, pageUrl) {
const out = [];
const secRe = /<section id="menu-\d+"[^>]*>([\s\S]*?)<\/section>/g;
let m;
while ((m = secRe.exec(html))!== null) {
const b = m[1];
const imgTag = findImgTagByClass(b, 'season__menu--img');
const name = imgAttr(imgTag, 'alt').trim();
const src = imgAttr(imgTag, 'src');
if (!name) continue;
const taxM = b.match(/--text--price-tax">（税込([0-9,]+)円）/);
const baseM = b.match(/--text--price">([0-9,]+)/);
const detailM = b.match(/--text--detail">([\s\S]*?)<\/p>/);
out.push({
name,
price: taxM? `¥${taxM[1]}`: (baseM? `¥${baseM[1]}`: ''),
detail: detailM? htmlToPlainText(detailM[1]).replace(/\s+/g, ' ').trim(): '',
image: src? resolveUrlMaybeRelative(src, pageUrl): '',
sourceUrl: pageUrl
});
}
return out;
}

function parseMarugenDessertSection(html, pageUrl) {
const secM = html.match(/<section class="seasonDessert"[^>]*>([\s\S]*?)<\/section>/);
if (!secM) return [];
const b = secM[1];
let name = imgAttr(findImgTagByClass(b, 'season__container--title'), 'alt').trim();
if (!name) name = extractPageTitle(html).replace(/\s*[|｜].*$/, '').trim();
if (!name) return [];
const src = imgAttr(findImgTagByClass(b, 'seasonDessert--img'), 'src');
const taxM = b.match(/seasonDessert--text--price-tax">（税込([0-9,]+)円）/);
const baseM = b.match(/seasonDessert--text--price">([0-9,]+)/);
const descM = b.match(/seasonDessert--text--description[^>]*>([\s\S]*?)<\/div>/);
return [{
name,
price: taxM? `¥${taxM[1]}`: (baseM? `¥${baseM[1]}`: ''),
detail: descM? htmlToPlainText(descM[1]).replace(/\s+/g, ' ').trim(): '',
image: src? resolveUrlMaybeRelative(src, pageUrl): '',
sourceUrl: pageUrl
}];
}

function marugenToItem(chain, r, idx) {
return {
id: `marugen_lim_${idx + 1}`,
brand: chain.name,
brandSlug: chain.slug || chain.id,
category: '期間限定',
name: r.name,
description: r.detail
? `${r.detail}`
: '',
price: r.price || '店舗公表値',
sourceUrl: r.sourceUrl || chain.menuPage,
emoji: chain.emoji || '🍜',
bg: chain.bg || '#fde8e8',
isLimited: true,
isNew: true,
isOfficial: true,
sourceDate: r.periodText? `販売期間: ${r.periodText}`: '期間限定メニュー',
image: r.image || ''
};
}

async function fetchMarugenLimitedMenus(chain) {
const restItems = await tryMarugenWpRest(chain);
if (restItems && restItems.length > 0) {
console.log(`[Marugen] WP REST API から ${restItems.length} 件取得`);
return restItems.map((it, i) => marugenToItem(chain, it, i));
}
const rssItems = await tryMarugenRss(chain);
if (rssItems && rssItems.length > 0) {
console.log(`[Marugen] RSS から ${rssItems.length} 件取得`);
return rssItems.map((it, i) => marugenToItem(chain, it, i));
}
const listUrls = [...new Set([chain.menuPage, `${MARUGEN_BASE}/menu/season_dessert`])];
const productUrls = [];
for (const lu of listUrls) {
const html = await fetchText(lu, 9000);
if (!html) continue;
for (const m of html.matchAll(/href="(https:\/\/www\.syodai-marugen\.jp\/menu\/season(?:_dessert)?\/[a-zA-Z0-9_\-]+)"/g)) {
if (!productUrls.includes(m[1])) productUrls.push(m[1]);
}
}
const items = [];
for (const url of productUrls.slice(0, 8)) {
const html = await fetchText(url, 9000);
if (!html) continue;
const periodText = extractMarugenPeriod(html);
const raw = [...parseMarugenSeasonSections(html, url),...parseMarugenDessertSection(html, url)];
for (const r of raw) {
if (!r.name || items.some(i => i.name === r.name)) continue;
items.push(marugenToItem(chain, {...r, periodText}, items.length));
}
}
console.log(`[Marugen] HTMLパースで ${items.length} 件取得（商品ページ ${productUrls.length} 件を巡回）`);
return items;
}

/* =====================================================================
* 公式サイト直接パース（sync-tabecal.js の fetchOfficialLimitedMenus 移植）
* ===================================================================== */
async function fetchOfficialLimitedMenus(chain) {
const items = [];
const domain = chain.domain || '';

try {
if (chain.slug === 'marugen' || chain.name === '丸源ラーメン' || domain.includes('syodai-marugen')) {
return await fetchMarugenLimitedMenus(chain);
}

// らあめん花月嵐公式の期間限定メニュー直接パース
// 一覧（/menu/limited/）から詳細ページへのリンクと商品名を取り、
// 詳細ページに「販売終了」の表示があるものを除外する。
// 価格は公式ページ・告知画像のいずれにも載らないため店舗公表値とする。
if (chain.slug === 'kagetsu' || chain.name === 'らあめん花月嵐' || domain.includes('kagetsu')) {
const listRes = await fetch('https://www.kagetsu.co.jp/menu/limited/', {
headers: { 'User-Agent': 'Mozilla/5.0' },
signal: AbortSignal.timeout(8000)
});
if (listRes.ok) {
const listHtml = await listRes.text();
const candMap = new Map();
const linkRe = /<a[^>]*href="(https:\/\/www\.kagetsu\.co\.jp\/menu\/newitem-(\d+)\/)"[^>]*>([\s\S]*?)<\/a>/gi;
let lm;
while ((lm = linkRe.exec(listHtml)) !== null) {
const num = parseInt(lm[2], 10);
if (candMap.has(num)) continue;
const imgM = lm[3].match(/<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/i);
const name = imgM ? imgM[2].trim() : '';
if (!name) continue;
candMap.set(num, { num: num, url: lm[1], name: name, thumb: imgM ? imgM[1] : '' });
}
const cands = [...candMap.values()].sort((a, b) => b.num - a.num).slice(0, 6);
for (const cand of cands) {
if (items.length >= 10) break;
let detailHtml = '';
try {
const dRes = await fetch(cand.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
if (dRes.ok) detailHtml = await dRes.text();
} catch (e) {}
if (!detailHtml) continue;
if (detailHtml.includes('販売終了')) continue;
let image = cand.thumb;
const upImgs = [...detailHtml.matchAll(/<img[^>]+src="([^"]*wp-content\/uploads[^"]+)"/gi)].map(x => x[1]);
const prodImg = upImgs.find(u => u.includes('商品画像') || u.includes('商品_画像')) ||
upImgs.find(u => /\.png($|\?)/i.test(u) && !/logo/i.test(u) && !u.includes('ロゴ') && !u.includes('ヘッダー'));
if (prodImg) image = prodImg;
items.push({
id: `kagetsu_lim_${items.length + 1}`,
brand: chain.name,
brandSlug: chain.slug || chain.id,
category: '期間限定',
name: cand.name,
description: 'らあめん花月嵐 公式発表の期間限定メニュー',
price: '店舗公表値',
sourceUrl: cand.url,
emoji: chain.emoji || '🌙',
bg: chain.bg || '#fff0e0',
isLimited: true,
isNew: true,
isOfficial: true,
sourceDate: '期間限定メニュー',
image: image
});
}
}
return items;
}

// かつや公式の期間限定メニュー直接パース
if (chain.slug === 'katsuya' || chain.name === 'かつや') {
const res = await fetch('https://www.arclandservice.co.jp/katsuya/menu/', {
headers: { 'User-Agent': 'Mozilla/5.0'},
signal: AbortSignal.timeout(6000)
});
if (res.ok) {
const html = await res.text();
const regex = /<a[^>]*href="([^"]+)"[^>]*class="[^"]*menu-list__link[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
let m;
while ((m = regex.exec(html))!== null) {
const url = m[1];
const block = m[2];
if (block.includes('期間限定')) {
const nameM = block.match(/class="menu-list__name">([^<]+)</);
const taxPriceM = block.match(/class="menu-price__tax">([^<]+)</);
const numPriceM = block.match(/class="menu-price__number--katsuya">([^<]+)</);
const bgM = block.match(/url\(([^)]+)\)/i);
const name = nameM? nameM[1].trim(): '';
if (!name) continue;
if (name.endsWith('弁当') || url.includes('TO-') || (bgM && bgM[1].includes('TO-'))) continue;
const price = taxPriceM? taxPriceM[1].trim(): (numPriceM? `¥${numPriceM[1].trim()}`: '店舗公表値');
const img = bgM? bgM[1].replace(/['"]/g, '').trim(): '';
if (!items.some(it => it.name === name)) {
items.push({
id: `katsuya_lim_${items.length + 1}`,
brand: chain.name,
brandSlug: chain.slug || chain.id,
category: '期間限定',
name: name,
description: `${price}。かつや公式発表の期間限定・新メニュー`,
price: price,
sourceUrl: url,
emoji: chain.emoji || '🍛',
bg: chain.bg || '#f9e0c7',
isLimited: true,
isNew: true,
isOfficial: true,
sourceDate: '期間限定メニュー',
image: img
});
}
}
}
}
return items;
}

// からやま公式の期間限定メニュー直接パース
if (chain.slug === 'karayama' || chain.name === 'からやま') {
const res = await fetch('https://www.arclandservice.co.jp/karayama/menu/', {
headers: { 'User-Agent': 'Mozilla/5.0'},
signal: AbortSignal.timeout(6000)
});
if (res.ok) {
const html = await res.text();
const regex = /<a[^>]*href="([^"]+)"[^>]*class="[^"]*menu-list__link[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
let m;
while ((m = regex.exec(html))!== null) {
const url = m[1];
const block = m[2];
if (block.includes('期間限定')) {
const nameM = block.match(/class="menu-list__name">([^<]+)</);
const taxPriceM = block.match(/class="menu-price__tax">([^<]+)</);
const numPriceM = block.match(/class="menu-price__number--karayama">([^<]+)</) || block.match(/class="menu-price__number">([^<]+)</);
const bgM = block.match(/url\(([^)]+)\)/i);
const name = nameM? nameM[1].trim(): '';
if (!name) continue;
if (name.endsWith('弁当') || url.includes('TO-') || (bgM && bgM[1].includes('TO-'))) continue;
const price = taxPriceM? taxPriceM[1].trim(): (numPriceM? `¥${numPriceM[1].trim()}`: '店舗公表値');
const img = bgM? bgM[1].replace(/['"]/g, '').trim(): '';
if (!items.some(it => it.name === name)) {
items.push({
id: `karayama_lim_${items.length + 1}`,
brand: chain.name,
brandSlug: chain.slug || chain.id,
category: '期間限定',
name: name,
description: `${price}。からやま公式発表の期間限定・新メニュー`,
price: price,
sourceUrl: url,
emoji: chain.emoji || '🍗',
bg: chain.bg || '#fef08a',
isLimited: true,
isNew: true,
isOfficial: true,
sourceDate: '期間限定メニュー',
image: img
});
}
}
}
}
return items;
}

// 伝説のすた丼屋公式のおすすめ・新メニュー・期間限定メニュー直接パース
if (chain.slug === 'sutadonya' || chain.name.includes('すた丼') || domain.includes('sutadonya')) {
const res = await fetch('https://sutadonya.com/menu/', {
headers: { 'User-Agent': 'Mozilla/5.0'},
signal: AbortSignal.timeout(8000)
});
if (res.ok) {
const html = await res.text();
const sliderMatch = html.match(/おすすめメニュー[\s\S]*?<div class="slider">([\s\S]*?)<\/div>/i);
if (sliderMatch) {
const slides = [...sliderMatch[1].matchAll(/<a href="([^"]+)"[^>]*>[\s\S]*?<img src="([^"]+)" alt="([^"]+)"/gi)];
for (const s of slides) {
const link = s[1];
const img = s[2];
const alt = s[3];
const nameM = alt.match(/「([^」]+)」/);
let name = nameM? nameM[1].trim(): alt.replace(/^[0-9\/\(（）\)\s～〜]+[販売開始中！]+/, '').trim();
if (alt.includes('チャーハン')) name = 'すた丼屋流 チャーハン';
if (name === chain.name || name.includes('新業態') || name.includes('オープン') || name.includes('DNA')) continue;
if (name &&!items.some(i => i.name === name)) {
items.push({
id: `sutadon_lim_${items.length + 1}`,
brand: chain.name,
brandSlug: chain.slug || chain.id,
category: '期間限定',
name: name,
description: `${alt}`,
price: '店舗公表値',
sourceUrl: link,
emoji: chain.emoji || '🥩',
bg: chain.bg || '#fee2e2',
isLimited: true,
isNew: true,
isOfficial: true,
sourceDate: '新メニュー・期間限定',
image: img
});
}
}
}
}

try {
const resNews = await fetch('https://sutadonya.com/category/news/', {
headers: { 'User-Agent': 'Mozilla/5.0'},
signal: AbortSignal.timeout(8000)
});
if (resNews.ok) {
const htmlNews = await resNews.text();
const newsLinks = [...htmlNews.matchAll(/<a[^>]*href="([^"]*\/[0-9]{4}\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)];
for (const nl of newsLinks.slice(0, 15)) {
const link = nl[1];
const text = nl[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
if ((text.includes('販売開始') || text.includes('販売中') || text.includes('新登場') || text.includes('期間限定')) && text.includes('「')) {
const nameM = text.match(/「([^」]+)」/);
if (nameM) {
const name = nameM[1].trim();
if (name === chain.name || name.includes('特典') || name.includes('ポイントカード') || name.includes('新業態') || name.includes('オープン')) continue;
if (!items.some(i => i.name === name)) {
let img = '';
try {
const artRes = await fetch(link, { headers: { 'User-Agent': 'Mozilla/5.0'}, signal: AbortSignal.timeout(4000)});
if (artRes.ok) {
const artHtml = await artRes.text();
const imgM = artHtml.match(/<article[\s\S]*?<img[^>]*src="([^"]+)"/i) || artHtml.match(/<div class="post-thumb"[\s\S]*?<img[^>]*src="([^"]+)"/i);
if (imgM) img = imgM[1];
}
} catch (e) {}

items.push({
id: `sutadon_lim_${items.length + 1}`,
brand: chain.name,
brandSlug: chain.slug || chain.id,
category: '期間限定',
name: name,
description: `${text.slice(0, 45)}...`,
price: '店舗公表値',
sourceUrl: link,
emoji: chain.emoji || '🥩',
bg: chain.bg || '#fee2e2',
isLimited: true,
isNew: true,
isOfficial: true,
sourceDate: '新メニュー・期間限定',
image: img
});
}
}
}
}
}
} catch (e) {
console.warn(`[Sutadon News Warning]:`, e.message);
}
return items;
}

// ココス公式の期間限定・フェアメニュー直接パース
if (chain.slug === 'cocos' || chain.slug === 'cocos-jpn' || chain.name === 'ココス' || domain.includes('cocos-jpn')) {
const menuRes = await fetch('https://www.cocos-jpn.co.jp/menu/', {
headers: { 'User-Agent': 'Mozilla/5.0'},
signal: AbortSignal.timeout(8000)
});
if (menuRes.ok) {
const html = await menuRes.text();
const fairLinks = [...html.matchAll(/<a[^>]*href="(\/menu_contents\/[a-zA-Z0-9_\-]+\.html)"[^>]*>([\s\S]*?)<\/a>/gi)]
.map(m => 'https://www.cocos-jpn.co.jp' + m[1])
.filter((v, i, a) => a.indexOf(v) === i);

for (const fairUrl of fairLinks.slice(0, 4)) {
try {
const fRes = await fetch(fairUrl, {
headers: { 'User-Agent': 'Mozilla/5.0'},
signal: AbortSignal.timeout(6000)
});
if (!fRes.ok) continue;
const fHtml = await fRes.text();

const cardMatches = [...fHtml.matchAll(/<li[^>]*class="[^"]*box_c[^"]*"[^>]*>([\s\S]*?)<\/li>/gi)];
for (const cm of cardMatches) {
const block = cm[1];
const imgM = block.match(/<img[^>]*src="([^"]+)"[^>]*alt="([^"]*)"/i);
const nameM = block.match(/<h3[^>]*>[\s\S]*?<span[^>]*>([^<]+)<\/span>/i) || block.match(/<h3[^>]*>([^<]+)<\/h3>/i);
const name = (nameM? nameM[1]: (imgM? imgM[2]: '')).trim();
if (!name || name === 'おすすめフェア・メニュー' || name.includes("Coco's App") || name.includes('公式SNS')) continue;

const taxInM = block.match(/class="tax_in"[^>]*>\(?<span>税込<\/span>([^<)]+)\)?/i) || block.match(/<span>税込<\/span>\s*¥?\s*([0-9,]+)/i);
const taxExM = block.match(/class="tax_ex"[^>]*><span>¥<\/span>([0-9,]+)/i);
let price = '店舗公表値';
if (taxInM) {
price = '税込¥' + taxInM[1].replace(/[^0-9,]/g, '').trim();
} else if (taxExM) {
price = '¥' + taxExM[1].trim();
}

const descM = block.match(/class="item_desc"[^>]*>([\s\S]*?)<\/p>/i);
const desc = descM? descM[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(): '';

const linkM = block.match(/<a[^>]*href="([^"]+)"[^>]*class="btn"/i) || block.match(/<a[^>]*href="([^"]+)"/i);
const link = linkM? (linkM[1].startsWith('http')? linkM[1]: 'https://www.cocos-jpn.co.jp' + linkM[1]): fairUrl;

let img = '';
if (imgM) {
img = imgM[1].startsWith('http')? imgM[1]: 'https://www.cocos-jpn.co.jp' + imgM[1];
}

if (!items.some(i => i.name === name)) {
items.push({
id: `cocos_lim_${items.length + 1}`,
brand: chain.name,
brandSlug: chain.slug || chain.id,
category: '期間限定',
name: name,
description: desc? `${desc.slice(0, 50)}...`: `${price}。季節の限定メニュー`,
price: price,
sourceUrl: link,
emoji: chain.emoji || '🍽️',
bg: chain.bg || '#fef3c7',
isLimited: true,
isNew: true,
isOfficial: true,
sourceDate: '限定フェア・今月のグルメ',
image: img
});
}
}
} catch (e) {
console.warn(`[Cocos Fair Warning] ${fairUrl}:`, e.message);
}
}
}
return items;
}
} catch (err) {
console.warn(`[Official Parser Warning] ${chain.name}:`, err.message);
}

return items;
}

/* =====================================================================
 * 価格リゾルバ（sync-tabecal.js の該当部分を移植）
 * '店舗公表値' の項目だけを対象にする（永続価格キャッシュは持たない）。
 * ===================================================================== */
/* =====================================================================
 * タベカル系チェーンの取得（sync-tabecal.js の syncTabecalChain 移植）
 *  1. /changes?event=added（最新50件）で追加イベントのある商品を拾い、
 *     直近2か月以内のものを料理単位のディッシュにする
 *  2. /chains/{slug}/items?sort=updated（50件）で価格・栄養・カテゴリを補完
 *     （追加イベントが0件のチェーンではこちらが主経路になる）
 *  3. ノイズ（トッピング・単品・ソース等）を除外し、新しい順に最大10件
 *  4. 公式画像は統合リゾルバ（前回 menus.json シード → 公式JSON →
 *     og/JSON-LD → WP REST → Yahoo検索）で付ける
 * ===================================================================== */
async function fetchTabecalChainMenus(chain, previousItems) {
  // 1. 各ブランドごとに最新の「added (新商品追加イベント)」50件を取得
  let chainAdded = [];
  if (chain.slug) {
    try {
      const cRes = await fetchWithRetry(`${TABECAL_API_BASE}/changes?event=added&chain=${chain.slug}&limit=50`, 6000, 1);
      if (cRes && cRes.ok) {
        const cJson = await cRes.json();
        chainAdded = cJson.data || [];
        console.log(`[Tabecal] ${chain.name}: /changes?event=added 最新${chainAdded.length}件取得完了`);
      }
    } catch (err) {
      console.warn(`[Tabecal] ${chain.name} changes取得エラー:`, err.message);
    }
  }

  // 2. 直近更新順の商品一覧 (sort=updated&limit=50) も取得して詳細情報を補完
  let rawItems = [];
  if (chain.slug) {
    try {
      const iRes = await fetchWithRetry(`${TABECAL_API_BASE}/chains/${chain.slug}/items?sort=updated&limit=50`, 6000, 1);
      if (iRes && iRes.ok) {
        const iJson = await iRes.json();
        rawItems = iJson.data || [];
      }
    } catch (err) {
      console.warn(`[Tabecal] ${chain.name} items取得エラー:`, err.message);
    }
  }

  let fetchedItems = [];

  // ノイズ除去フィルター（トッピング、追加ソース、ケチャップ、単品ドリンク等を除外）
  const isNoise = (name) => {
    return name.startsWith('[追加]') ||
      name.startsWith('トッピング') ||
      name.startsWith('単品') ||
      name.startsWith('ミニサラダ') ||
      name.includes('ソース') ||
      name.includes('ドレッシング') ||
      name.includes('ケチャップ') ||
      name.includes('ドリンク') ||
      name.includes('大盛');
  };

  if (chainAdded.length > 0 || rawItems.length > 0) {
    const dishes = new Map();

    // 直近2か月の基準日を動的に算出（ハードコーディングなし）
    const twoMonthsAgo = new Date();
    twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);
    const cutoffDateStr = twoMonthsAgo.toISOString().slice(0, 10);

    // (A) ブランドごとの add 50件をまず確実にすべてディッシュ化
    for (const a of chainAdded) {
      const name = (a.name || '').trim();
      if (!name || isNoise(name)) continue;

      const eventDate = a.event_date || '';
      // 直近2か月以内のもの（または日付情報なしで最近追加されたもの）を対象
      if (eventDate && eventDate < cutoffDateStr) continue;

      if (!dishes.has(name)) {
        dishes.set(name, {
          id: `tabecal_${chain.slug}_${a.item_key || Math.random().toString(36).slice(2, 8)}`,
          brand: chain.name,
          brandSlug: chain.slug,
          category: chain.defaultCategory || '期間限定',
          name: name,
          prices: [],
          kcals: a.new_value ? [parseFloat(a.new_value)] : [],
          protein_g: null,
          salt_g: null,
          valid_from: eventDate,
          emoji: chain.emoji || '🍽️',
          bg: chain.bg || '#f3f4f6',
          isLimited: true,
          isNew: Boolean(eventDate >= cutoffDateStr),
          addedEvent: a
        });
      }
    }

    // (B) rawItems から栄養情報・価格・カテゴリをマージ
    for (const it of rawItems) {
      const name = (it.name || '').trim();
      if (!name || isNoise(name)) continue;

      const validFrom = it.valid_from || '';

      if (dishes.has(name)) {
        const d = dishes.get(name);
        if (it.price && !d.prices.includes(it.price)) d.prices.push(it.price);
        if (it.kcal && !d.kcals.includes(it.kcal)) d.kcals.push(it.kcal);
        if (it.protein_g != null) d.protein_g = it.protein_g;
        if (it.salt_g != null) d.salt_g = it.salt_g;
        if (it.category && d.category === (chain.defaultCategory || '期間限定')) d.category = it.category;
        if (validFrom > d.valid_from) d.valid_from = validFrom;
        if (d.valid_from >= cutoffDateStr) d.isNew = true;
      } else if (chainAdded.length === 0) {
        // chainAdded が0件の場合のフォールバック（直近2か月以内のもの）
        if (validFrom && validFrom < cutoffDateStr) continue;

        dishes.set(name, {
          id: `tabecal_${chain.slug}_${it.item_key || Math.random().toString(36).slice(2, 8)}`,
          brand: chain.name,
          brandSlug: chain.slug,
          category: it.category || chain.defaultCategory || '期間限定',
          name: name,
          prices: it.price ? [it.price] : [],
          kcals: it.kcal ? [it.kcal] : [],
          protein_g: it.protein_g,
          salt_g: it.salt_g,
          valid_from: validFrom,
          emoji: chain.emoji || '🍽️',
          bg: chain.bg || '#f3f4f6',
          isLimited: true,
          isNew: Boolean(validFrom >= cutoffDateStr),
          addedEvent: null
        });
      }
    }

    // 新しい順（valid_from / event_date 降順）に最大10件を抽出
    const sorted = Array.from(dishes.values()).sort((a, b) => {
      return (b.valid_from || '').localeCompare(a.valid_from || '');
    });

    // 販売終了など、チェーン設定で除外指定された商品を落とす（上位10件の選定前）
    const excludeInc = chain.excludeNameIncludes || [];
    const filtered = excludeInc.length
      ? sorted.filter(d => !excludeInc.some(kw => (d.name || '').includes(kw)))
      : sorted;
    if (filtered.length !== sorted.length) {
      console.log(`[Tabecal] ${chain.name}: 除外指定で ${sorted.length - filtered.length} 件を除外しました`);
    }

    // ブランドごとに新しい順に最大10件まで厳選
    fetchedItems = filtered.slice(0, 10);
  }

  // 3. APIで取得できた商品の整形 & 公式商品ページ/公式画像の解決
  const results = [];
  for (const d of fetchedItems) {
    const priceStr = d.prices.length > 0
      ? (d.prices.length > 1 ? `¥${Math.min(...d.prices).toLocaleString()}〜` : `¥${d.prices[0].toLocaleString()}`)
      : PRICE_PLACEHOLDER;

    const nutParts = [];
    if (d.kcals.length > 0) {
      nutParts.push(d.kcals.length > 1 ? `${Math.min(...d.kcals)}〜${Math.max(...d.kcals)}kcal` : `${d.kcals[0]}kcal`);
    }
    if (d.protein_g != null) nutParts.push(`P:${d.protein_g}g`);
    if (d.salt_g != null) nutParts.push(`塩分:${d.salt_g}g`);

    const nutText = nutParts.length > 0 ? `` : '';
    const dateText = d.addedEvent ? `新発売 (${d.addedEvent.event_date})` : (d.valid_from ? `公表日: ${d.valid_from}` : '最新公表値');

    d.price = priceStr;
    d.description = `${nutText} タベカルAPI同期（公式栄養公表値）。${dateText}`;
    d.sourceDate = dateText;
    delete d.prices;
    delete d.kcals;
    delete d.score;

    // 画像は統合パイプラインで解決（前回 menus.json シード → 公式JSON → og/JSON-LD → WP REST → Yahoo検索）
    const prevItem = (previousItems || []).find(m => m.name === d.name);
    const resolved = await resolveOfficialImage({
      brand: d.brand,
      name: d.name,
      chain,
      sourceUrlHint: prevItem?.sourceUrl || ''
    });
    d.image = resolved.image || '';
    d.isOfficial = resolved.isOfficial;
    d.imageMethod = resolved.method;
    d.sourceUrl = resolved.sourceUrl || chain.menuPage;

    // 販売終了チェック（チェーン設定時のみ）: 公式の商品詳細ページ自体が
    // 404 の商品は販売終了として結果から落とす（2026-12-01 ジョイフルで導入）
    if (chain.dropWhenSourcePage404 && d.sourceUrl && chain.domain && d.sourceUrl.includes(chain.domain)) {
      try {
        const res = await fetch(d.sourceUrl, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(8000) });
        if (res.status === 404 || res.status === 410) {
          console.log(`[Tabecal] ${chain.name}: 公式ページが無いため販売終了として除外: ${d.name}`);
          continue;
        }
      } catch { /* 判定不能なものは残す */ }
    }

    results.push(d);
  }

  return results;
}

function formatPriceYen(n) {
  return `¥${Math.round(n).toLocaleString('ja-JP')}`;
}

function parsePriceNumber(s) {
  const n = parseInt(String(s ?? '').replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function resolvePriceSutadonya(item) {
  const url = item.sourceUrl || '';
  if (!url.includes('sutadonya.com')) return null;
  const html = await fetchTextCached(url);
  if (!html) return null;
  const text = htmlToPlainText(html)
    .replace(/([0-9])[\s　]*,[\s　]*([0-9])/g, '$1,$2')
    .replace(/([0-9])[\s　]+([0-9])/g, '$1$2');
  const variants = [...new Set([item.name, item.name.replace(/^すた丼屋流\s*/, '')])].filter(v => v.length >= 2);
  const patterns = [
    /通常価格\s*[0-9,]+\s*円\s*[（(]\s*税込\s*([0-9,]+)\s*円\s*[）)]/,
    /[0-9,]+\s*円\s*[（(]\s*税込\s*([0-9,]+)\s*円\s*[）)]/,
    /([0-9,]+)\s*円\s*[（(]\s*税込\s*[）)]/
  ];
  const occurrences = [];
  for (const v of variants) {
    let idx = text.indexOf(v);
    while (idx !== -1) {
      const before = idx === 0 ? '' : text[idx - 1];
      if (!/[ぁ-んァ-ヶ一-龥々]/.test(before)) occurrences.push({ idx, end: idx + v.length });
      idx = text.indexOf(v, idx + 1);
    }
  }
  for (const re of patterns) {
    for (const o of occurrences) {
      const seg = text.slice(o.end, o.end + 90);
      const m = seg.match(re);
      if (m && m.index <= 25) {
        const p = parsePriceNumber(m[1]);
        if (p != null) return { price: formatPriceYen(p), method: 'sutadonya_news_article' };
      }
    }
  }
  for (const re of patterns) {
    for (const o of occurrences) {
      const m = text.slice(o.idx, o.idx + 240).match(re);
      if (m) {
        const p = parsePriceNumber(m[1]);
        if (p != null) return { price: formatPriceYen(p), method: 'sutadonya_news_article' };
      }
    }
  }
  return null;
}

async function resolvePriceGeneric(item, chain) {
  const url = item.sourceUrl || '';
  if (!url || url === chain?.menuPage || isDomainRootUrl(url)) return null;
  const html = await fetchTextCached(url);
  if (!html) return null;
  const text = htmlToPlainText(html);
  const idx = text.indexOf(item.name);
  if (idx === -1) return null;
  const win = text.slice(idx, idx + 200);
  const m = win.match(/[（(]\s*税込\s*[¥￥]?\s*([0-9,]+)\s*円?\s*[）)]/)
    || win.match(/([0-9,]+)\s*円\s*[（(]\s*税込\s*[）)]/);
  if (m) {
    const p = parsePriceNumber(m[1]);
    if (p != null) return { price: formatPriceYen(p), method: 'generic_page_tax_price' };
  }
  return null;
}

/* ---------- タベカル系チェーン向け価格リゾルバ（sync-tabecal.js 移植） ---------- */
const SUSHIRO_REF_POINT = { lat: 35.6451, lng: 139.4976 }; // 東京都稲城市（最寄り店舗の特定用）
let donkeyPriceIndexCache = undefined; // { shopName, byCode: Map } | null
let nakauPriceIndexCache = undefined; // Map(normalizedName -> { price, rawName }) | null
let sushiroStoreIndexCache = undefined; // { store, byName: Map } | null

async function resolvePriceMcdonalds(item) {
  const url = item.sourceUrl || '';
  if (!/mcdonalds\.co\.jp\/products\//.test(url)) return null;
  const html = await fetchTextCached(url);
  if (!html) return null;
  const pairs = [];
  const re = /pdp__product-info-quantity['"]>([^<]+)<\/span>[\s\S]{0,260}?product-section-price-primary-val['"]>([0-9,]+)~?<\/span>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const price = parsePriceNumber(m[2]);
    if (price != null) pairs.push({ label: m[1].trim(), price });
  }
  if (pairs.length === 0) {
    const jm = html.match(/"price":"(\d+)"/);
    return jm ? { price: formatPriceYen(parseInt(jm[1], 10)), method: 'mcdonalds_product_json' } : null;
  }
  const sizeM = item.name.match(/[(（]\s*([SML])\s*[)）]/);
  let pick = null;
  if (sizeM) pick = pairs.find(p => p.label === `${sizeM[1]}サイズ`);
  if (!pick) pick = pairs.find(p => p.label === '単品');
  if (!pick && pairs.length === 1) pick = pairs[0];
  if (!pick) {
    const jm = html.match(/"price":"(\d+)"/);
    if (jm) return { price: formatPriceYen(parseInt(jm[1], 10)), method: 'mcdonalds_product_json' };
    return null;
  }
  return { price: formatPriceYen(pick.price), method: 'mcdonalds_product_page' };
}

async function resolvePriceJoyfull(item) {
  const url = item.sourceUrl || '';
  if (!/joyfull\.co\.jp\/menu\//.test(url)) return null;
  const html = await fetchTextCached(url);
  if (!html) return null;
  const taxOf = (block) => {
    const mm = block.match(/（税込[¥￥]\s*([0-9,]+)）/);
    return mm ? parsePriceNumber(mm[1]) : null;
  };
  if (item.name.includes('単品')) {
    const subRe = /class="menu-title-sub">([^<]+)<\/div>\s*<div class="menu-price-sub">([\s\S]{0,140}?)<\/div>/g;
    let m;
    while ((m = subRe.exec(html)) !== null) {
      if (m[1].trim() === '単品') {
        const p = taxOf(m[2]);
        if (p != null) return { price: formatPriceYen(p), method: 'joyfull_product_page' };
      }
    }
    return null;
  }
  const mainM = html.match(/class="menu-price">([\s\S]{0,140}?)<\/div>/);
  if (mainM) {
    const p = taxOf(mainM[1]);
    if (p != null) return { price: formatPriceYen(p), method: 'joyfull_product_page' };
  }
  return null;
}

async function resolvePriceSkylark(item, chain) {
  if (!chain) return null;
  const midM = (item.sourceUrl || '').match(/[?&]mid=([0-9]+_[0-9]+)/);
  if (midM) {
    const uidIndex = await loadSkylarkUidIndex(chain);
    const byUid = uidIndex?.get(midM[1]);
    if (byUid?.price) return { price: byUid.price, method: 'skylark_official_json' };
  }
  const index = await loadSkylarkIndex(chain);
  const hit = lookupSkylarkIndex(index, item.name);
  if (hit?.price) return { price: hit.price, method: 'skylark_official_json' };
  return null;
}

async function loadDonkeyPriceIndex() {
  if (donkeyPriceIndexCache !== undefined) return donkeyPriceIndexCache;
  donkeyPriceIndexCache = null;
  try {
    const res = await fetch('https://www.bikkuri-donkey.com/wp-json/shop/list?v=20220830', {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(60000)
    });
    if (res.ok) {
      const shops = await res.json();
      // 価格は店舗ごとに異なるため、東京都稲城市に近隣の店舗を優先して参照する
      const preferredNames = ['狛江店', '聖蹟桜ヶ丘店', '府中けやき通り店', '西府中店'];
      let shop = preferredNames.map(n => shops.find(s => s.shop_name === n)).find(Boolean);
      if (!shop) {
        shop = shops.find(s => s.representative_pref === 'tokyo' && s.shop_id === s.representative_shop_id)
          || shops.find(s => s.pref === 'tokyo');
      }
      if (shop) {
        const byCode = new Map();
        for (const p of shop.price_list || []) {
          const prices = (p.menu_kinds || []).map(k => parsePriceNumber(k.menu_price)).filter(v => v != null);
          if (prices.length) byCode.set(String(p.menu_code), { name: p.menu_name, prices });
        }
        donkeyPriceIndexCache = { shopName: shop.shop_name, byCode };
        console.log(`[Price] びっくりドンキー参照店舗: ${shop.shop_name}（価格表 ${byCode.size} 件）`);
      }
    }
  } catch (err) {
    console.warn('[Price] びっくりドンキー店舗リストの取得に失敗:', err.message);
  }
  return donkeyPriceIndexCache;
}

async function resolvePriceBikkuriDonkey(item) {
  const idx = await loadDonkeyPriceIndex();
  if (!idx) return null;
  let entry = null;
  const codeM = (item.sourceUrl || '').match(/menu_(\d+)/);
  if (codeM) entry = idx.byCode.get(codeM[1]) || null;
  if (!entry) {
    const target = normalizeName(item.name);
    for (const v of idx.byCode.values()) {
      if (normalizeName(v.name) === target) { entry = v; break; }
    }
  }
  if (!entry) return null;
  const uniq = [...new Set(entry.prices)];
  if (uniq.length === 1) return { price: formatPriceYen(uniq[0]), method: 'bikkuri_shop_price_list' };
  return { price: `¥${Math.min(...uniq).toLocaleString('ja-JP')}〜`, method: 'bikkuri_shop_price_list' };
}

async function loadNakauPriceIndex() {
  if (nakauPriceIndexCache !== undefined) return nakauPriceIndexCache;
  nakauPriceIndexCache = null;
  try {
    const top = await fetchText('https://www.nakau.co.jp/jp/menu/', 9000);
    const cats = [...new Set([...(top || '').matchAll(/\/jp\/menu\/category\/(\d+)\.html/g)].map(m => m[1]))];
    const index = new Map();
    for (const c of cats) {
      const html = await fetchText(`https://www.nakau.co.jp/jp/menu/category/${c}.html`, 9000);
      if (!html) continue;
      const blocks = html.match(/<li class="c-product_list_item[^"]*">[\s\S]*?<\/li>/g) || [];
      for (const b of blocks) {
        const nm = b.match(/<p>\s*([^<]+?)\s*<\/p>/);
        if (!nm) continue;
        const name = nm[1].trim();
        const rows = [...b.matchAll(/c-product_list_block_price_unit">([^<]*)<\/span>\s*<span>([0-9,]+)<\/span>/g)]
          .map(r => ({ unit: r[1].trim(), price: parsePriceNumber(r[2]) }))
          .filter(r => r.price != null);
        let price = null;
        if (rows.length) {
          price = (rows.find(r => r.unit === '並盛' || r.unit === '並') || rows[0]).price;
        } else {
          const sm = b.match(/<span>([0-9,]+)<\/span>\s*円\(税込\)/);
          if (sm) price = parsePriceNumber(sm[1]);
        }
        const key = normalizeName(name);
        if (price != null && !index.has(key)) index.set(key, { price, rawName: name });
      }
    }
    if (index.size > 0) {
      nakauPriceIndexCache = index;
      console.log(`[Price] なか卯メニュー索引: ${index.size} 件`);
    }
  } catch (err) {
    console.warn('[Price] なか卯メニュー索引の構築に失敗:', err.message);
  }
  return nakauPriceIndexCache;
}

async function resolvePriceNakau(item) {
  const index = await loadNakauPriceIndex();
  if (!index) return null;
  const key = normalizeName(item.name);
  if (index.has(key)) return { price: formatPriceYen(index.get(key).price), method: 'nakau_menu_list' };
  const base = normalizeName(item.name.replace(/[(（]単品[)）]\s*$/, ''));
  if (base && base !== key) {
    if (index.has(base)) return { price: formatPriceYen(index.get(base).price), method: 'nakau_menu_list' };
    const cands = [...index.entries()].filter(([k]) => k.startsWith(base + '('));
    if (cands.length === 1) return { price: formatPriceYen(cands[0][1].price), method: 'nakau_menu_list' };
  }
  return null;
}

async function loadSushiroStoreIndex() {
  if (sushiroStoreIndexCache !== undefined) return sushiroStoreIndexCache;
  sushiroStoreIndexCache = null;
  let store = null;
  try {
    const res = await fetch(
      `https://www.akindo-sushiro.co.jp/lacne/shop/api/gps.php?lat=${SUSHIRO_REF_POINT.lat}&lng=${SUSHIRO_REF_POINT.lng}`,
      { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(10000) }
    );
    if (res.ok) {
      const json = await res.json();
      const nearest = (json.items || [])[0];
      if (nearest && nearest.sushipass_id) {
        store = {
          name: nearest.name,
          shopId: String(nearest.id),
          sushipassId: String(nearest.sushipass_id),
          city: nearest.city_name || ''
        };
      }
    }
  } catch {
    // GPS APIが使えない場合はスシローの価格統一をスキップする
  }
  if (!store?.sushipassId) return null;
  const html = await fetchText(`https://www.akindo-sushiro.co.jp/menu/menu_detail/?s_id=${store.sushipassId}`, 20000);
  if (!html) return null;
  const byName = new Map();
  const re = /<div class="menu-item__name">([^<]+)<\/div>\s*<div class="menu-item__price">\s*([0-9,]+)円\(税込\)\s*<\/div>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const key = normalizeName(m[1].trim());
    const price = parsePriceNumber(m[2]);
    if (price != null && !byName.has(key)) byName.set(key, price);
  }
  if (byName.size === 0) return null;
  sushiroStoreIndexCache = { store, byName };
  console.log(`[Price] スシロー参照店舗: ${store.name}（s_id=${store.sushipassId}、メニュー ${byName.size} 件）`);
  return sushiroStoreIndexCache;
}

// スシローは価格が店舗依存のため、価格のある項目も含め全項目を
// 稲城市の最寄り店舗の価格で統一する（sync-tabecal.js と同じ方針）
async function applySushiroPrices(items) {
  const sushiro = await loadSushiroStoreIndex();
  if (!sushiro) return;
  for (const item of items) {
    const hit = sushiro.byName.get(normalizeName(item.name));
    if (hit != null) {
      item.price = formatPriceYen(hit);
      item.priceMethod = 'sushiro_store_menu';
    }
  }
}

/* ---------- オリーブの丘 価格リゾルバ ----------
 * 公式メニューページは /menu/data/menu_*.csv を読み込んで描画しており、価格はその CSV が正。
 * 列は [名前, 税抜, 税込, 画像, ...]。タベカル側のランチ表記「(スープ・サラダ除く)」を
 * 外した名前でも照合するが、部分一致はしない（別商品の価格を付けないため）。 */
const OLIVE_CSV_FILES = ['menu_season', 'menu_pasta', 'menu_pizza', 'menu_appetizer', 'menu_meat', 'menu_rice', 'menu_desert', 'menu_kids', 'menu_drink'];
let olivePriceIndexCache = undefined; // Map(name -> 税込価格) | null

async function loadOlivePriceIndex() {
  if (olivePriceIndexCache !== undefined) return olivePriceIndexCache;
  const byName = new Map();
  for (const f of OLIVE_CSV_FILES) {
    const text = await fetchText(`https://www.olivenooka.jp/menu/data/${f}.csv`);
    if (!text) continue;
    const lines = text.trim().split(/\r?\n/).slice(1);
    for (const line of lines) {
      if (!line.trim()) continue;
      const cols = (line.includes('\t') ? line.split('\t') : line.split(',')).map(c => c.trim());
      const taxin = parsePriceNumber(cols[2]);
      if (cols[0] && taxin != null && !byName.has(cols[0])) byName.set(cols[0], taxin);
    }
  }
  olivePriceIndexCache = byName.size > 0 ? byName : null;
  if (olivePriceIndexCache) console.log(`[Price] オリーブの丘: 公式CSVから ${byName.size} 件の価格インデックスを構築`);
  return olivePriceIndexCache;
}

async function resolvePriceOlive(item) {
  const index = await loadOlivePriceIndex();
  if (!index) return null;
  const stripped = item.name.replace(/[（(]スープ・サラダ除く[）)]/g, '').trim();
  const hit = index.get(item.name) ?? index.get(stripped);
  if (hit != null) return { price: formatPriceYen(hit), method: 'olive_official_csv' };
  return null;
}

/* ---------- Gemini 抽出価格（最終フォールバック） ----------
 * gemini-prices.json は週次ジョブが公式メニューページ／公式CSVから Gemini で抽出して
 * 更新する補助インデックス。公式リゾルバで価格が取れなかった項目だけに使う。
 * 形式: { "prices": { "<slug>": { "<商品名>": { "price": "¥1,234", "source": "...", "checked_at": "..." } } } } */
let geminiPriceIndexCache = undefined; // Map("slug::name" -> price文字列) | null

async function loadGeminiPriceIndex() {
  if (geminiPriceIndexCache !== undefined) return geminiPriceIndexCache;
  try {
    const text = await readFile(GEMINI_PRICES_PATH, 'utf8');
    const data = JSON.parse(text);
    const map = new Map();
    for (const [slug, items] of Object.entries(data?.prices || {})) {
      for (const [name, v] of Object.entries(items || {})) {
        const price = typeof v === 'string' ? v : v?.price;
        if (price) map.set(`${slug}::${name}`, price);
      }
    }
    geminiPriceIndexCache = map.size > 0 ? map : null;
    if (geminiPriceIndexCache) console.log(`[Price] Gemini抽出価格インデックス: ${map.size} 件`);
  } catch {
    geminiPriceIndexCache = null;
  }
  return geminiPriceIndexCache;
}

async function resolveItemPrice(item, chain) {
  const slug = chain?.slug || item.brandSlug || '';
  let result = null;
  try {
    switch (slug) {
      case 'olive-no-oka': result = await resolvePriceOlive(item); break;
      case 'sutadonya': result = await resolvePriceSutadonya(item); break;
      case 'mcdonalds': result = await resolvePriceMcdonalds(item); break;
      case 'joyfull': result = await resolvePriceJoyfull(item); break;
      case 'gusto':
      case 'bamiyan':
      case 'yumean': result = await resolvePriceSkylark(item, chain); break;
      case 'bikkuri-donkey': result = await resolvePriceBikkuriDonkey(item); break;
      case 'nakau': result = await resolvePriceNakau(item); break;
      default: result = await resolvePriceGeneric(item, chain);
    }
  } catch (err) {
    console.warn(`[Price] ${item.brand}「${item.name}」の価格解決中にエラー:`, err.message);
    result = null;
  }
  if (result?.price) return result;
  const geminiIndex = await loadGeminiPriceIndex();
  const geminiHit = geminiIndex?.get(`${slug}::${item.name}`);
  if (geminiHit) return { price: geminiHit, method: 'gemini_extract' };
  return result;
}

/* =====================================================================
 * メイン処理
 * ===================================================================== */
async function main() {
  // 前回の menus.json（取得失敗チェーンのデータ維持用）
  let previous = null;
  try {
    previous = JSON.parse(await readFile(OUTPUT_PATH, 'utf-8'));
  } catch { /* 初回は無し */ }

  // リンク切れ画像のシード防止（2026-12-01）: 前回画像のうち 404/410 や
  // HTML を返す URL はリンク切れとして前回データ側で無効化し、再解決させる。
  // （コラボ終了で公式ページが消えた後も死んだ画像 URL が残り続けた問題への対処）
  if (previous?.chains) {
    const urlSet = new Set();
    for (const prevChain of Object.values(previous.chains)) {
      for (const m of prevChain?.items || []) {
        if (m?.image && !isGenericImageUrl(m.image)) urlSet.add(m.image);
      }
    }
    const deadUrls = new Set();
    const urls = [...urlSet];
    let cursor = 0;
    const checkOne = async (url) => {
      try {
        const res = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.status === 404 || res.status === 410 || (res.ok && ct.includes('text/html'))) deadUrls.add(url);
      } catch { /* 判定不能なものは保持する */ }
    };
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (cursor < urls.length) await checkOne(urls[cursor++]);
    }));
    if (deadUrls.size > 0) {
      let dropped = 0;
      for (const prevChain of Object.values(previous.chains)) {
        for (const m of prevChain?.items || []) {
          if (m?.image && deadUrls.has(m.image)) { m.image = ''; dropped++; }
        }
      }
      console.log(`[Image Cache] リンク切れ画像 ${deadUrls.size} 件（${dropped} 商品分）をシードから除外しました`);
    }
  }

  // 前回 menus.json を画像解決のキャッシュとして imageMemCache にシードする。
  // 同一商品（ブランド＋商品名）があれば image を引き継ぎ、不足分だけを
  // 新規に解決する（週次 Actions の新規環境でも精度が落ちないようにするため）
  let seededImages = 0;
  if (previous?.chains) {
    for (const prevChain of Object.values(previous.chains)) {
      for (const m of prevChain?.items || []) {
        if (!m || !m.image || !m.brand || !m.name) continue;
        if (isGenericImageUrl(m.image)) continue; // 汎用画像・アバター等はシードしない
        const key = `${m.brand}|${m.name}`;
        if (!imageMemCache.has(key)) {
          imageMemCache.set(key, {
            image: m.image,
            sourceUrl: m.sourceUrl || '',
            isOfficial: m.isOfficial !== false,
            method: m.imageMethod || 'prev_menus_json'
          });
          seededImages++;
        }
      }
    }
  }
  if (seededImages > 0) {
    console.log(`[Image Cache] 前回 menus.json から ${seededImages} 件の画像をシードしました`);
  }

  const chainsOut = {};
  const warnings = [];
  let total = 0;

  for (const chain of CHAINS) {
    const slug = chain.slug || chain.id;
    console.log(`[Fetch] ${chain.name} (${slug}) 取得中...`);
    let items = [];
    try {
      if (chain.directOfficialOnly) {
        items = await fetchOfficialLimitedMenus(chain);
      } else {
        const prevItems = previous?.chains?.[slug]?.items;
        items = await fetchTabecalChainMenus(chain, Array.isArray(prevItems) ? prevItems : []);
      }
    } catch (err) {
      console.warn(`[Fetch] ${chain.name}: 取得エラー`, err.message);
      items = [];
    }

    // 公式パース由来で画像が無い項目は、統合パイプラインで補完する
    if (items.length > 0) {
      for (const it of items) {
        if (!it.image) {
          const resolved = await resolveOfficialImage({
            brand: it.brand,
            name: it.name,
            chain,
            sourceUrlHint: it.sourceUrl || ''
          });
          if (resolved.image) {
            it.image = resolved.image;
            it.isOfficial = resolved.isOfficial;
            it.imageMethod = resolved.method;
            if (resolved.sourceUrl && resolved.sourceUrl !== chain.menuPage) it.sourceUrl = resolved.sourceUrl;
          }
        }
      }

      // 商品リンク（sourceUrl）品質の監査
      for (const it of items) {
        const r = await classifyItemLink({ name: it.name, chain, url: it.sourceUrl || '' });
        if (r.url !== (it.sourceUrl || '')) it.sourceUrl = r.url;
      }

      // スシローは価格のある項目も含め最寄り店舗の価格で統一する
      if (slug === 'sushiro') {
        await applySushiroPrices(items);
      }

      // 価格リゾルバ（'店舗公表値' の項目のみ）
      for (const it of items) {
        if (!it.price || it.price === PRICE_PLACEHOLDER) {
          const r = await resolveItemPrice(it, chain);
          if (r?.price) {
            it.price = r.price;
            it.priceMethod = r.method;
          } else {
            it.price = PRICE_PLACEHOLDER;
          }
        }
      }
    }

    // 0件のチェーンは前回データを維持する（元パイプラインと同じ方針）
    if (items.length === 0) {
      const prevItems = previous?.chains?.[slug]?.items;
      if (Array.isArray(prevItems) && prevItems.length > 0) {
        items = prevItems;
        warnings.push(`${chain.name}: 今回0件のため前回データ（${prevItems.length}件）を維持`);
      } else {
        warnings.push(`${chain.name}: 0件（前回データも無し）`);
      }
    }

    chainsOut[slug] = { name: chain.name, items };
    total += items.length;
    console.log(`[Fetch] ${chain.name}: ${items.length} 件`);
  }

  const out = {
    generated_at: new Date().toISOString(),
    chains: chainsOut
  };
  await writeFile(OUTPUT_PATH, JSON.stringify(out, null, 2), 'utf-8');
  console.log(`[Done] menus.json を生成しました（全 ${total} 件）`);
  for (const w of warnings) console.warn(`[Warning] ${w}`);

  if (total === 0) {
    console.error('[Error] 全チェーン0件のため異常終了します');
    process.exit(1);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
