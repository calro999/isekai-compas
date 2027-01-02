import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { buildFeaturePages } from './generate-features.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataPath = path.join(root, 'public/data/books.json')
const statePath = path.join(root, 'public/data/sync-state.json')
const siteUrl = process.env.SITE_URL || 'https://isekai-compas.vercel.app'

async function loadEnv() {
  try {
    const envPath = path.join(root, '.env')
    const content = await fs.readFile(envPath, 'utf8')
    for (const line of content.split('\n')) {
      const trimmed = line.trim()
      if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
        const [key, ...vals] = trimmed.split('=')
        const val = vals.join('=').trim()
        if (key.trim() && val) process.env[key.trim()] = val
      }
    }
  } catch (e) {}
}
await loadEnv()

async function loadBooks() {
  return JSON.parse(await fs.readFile(dataPath, 'utf8'))
}

const queries = ['Re:ゼロから始める異世界生活', '陰の実力者になりたくて！', '月が導く異世界道中', 'デスマーチからはじまる異世界狂想曲', '精霊幻想記', '無職転生 異世界行ったら本気だす', '転生したらスライムだった件', 'とんでもスキルで異世界放浪メシ', '異世界 転生 小説', '異世界 ファンタジー ライトノベル', '悪役令嬢 異世界 小説', 'スローライフ 異世界 小説']

const hashString = (value) => crypto.createHash('md5').update(String(value)).digest('hex').slice(0, 10)

const slugify = (value) => {
  const ascii = String(value || '')
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
  if (ascii.length >= 3) return ascii.slice(0, 40)
  return `ref-${hashString(value)}`
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const normalizeTitle = (value) => String(value || '').replace(/[\s　「」『』（）()！？!?・:：～〜]/g, '').toLowerCase()
const buildAffiliateUrl = (itemUrl, affiliateId) => `https://hb.afl.rakuten.co.jp/hgc/${affiliateId}/?pc=${encodeURIComponent(itemUrl)}&m=${encodeURIComponent(itemUrl)}`
const releaseDateOf = (value) => {
  const match = String(value || '').match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null
}
const isWithinReservationWindow = (item) => {
  const date = releaseDateOf(item.salesDate)
  if (!date) return item.salesType !== '1'
  const now = new Date()
  const oneMonthLater = new Date(now)
  oneMonthLater.setDate(now.getDate() + 31)
  return date <= oneMonthLater
}
const isRakutenItem = (item) => Boolean(item?.itemUrl && process.env.RAKUTEN_AFFILIATE_ID && (item.largeImageUrl || item.mediumImageUrl) && isWithinReservationWindow(item))
const isPublishableBook = (book) => {
  if (!book?.slug || !book?.title || (!book.cover && !book.sourceUrl)) return false
  const date = releaseDateOf(book.salesDate)
  if (date) {
    const maxDate = new Date()
    maxDate.setDate(maxDate.getDate() + 7)
    if (date > maxDate) return false
  }
  return true
}

async function rakutenSearch(keyword, page = 1) {
  await sleep(1050)
  const params = new URLSearchParams({
    applicationId: process.env.RAKUTEN_APPLICATION_ID,
    accessKey: process.env.RAKUTEN_ACCESS_KEY,
    affiliateId: process.env.RAKUTEN_AFFILIATE_ID,
    format: 'json', formatVersion: '2', keyword, koboGenreId: '101',
    hits: '30', page: String(page), sort: '-releaseDate', orFlag: '1'
  })
  const response = await fetch(`https://openapi.rakuten.co.jp/services/api/Kobo/EbookSearch/20170426?${params}`)
  if (!response.ok) throw new Error(`Rakuten API ${response.status}: ${await response.text()}`)
  const json = await response.json()
  return json.Items || json.items || []
}

async function rakutenSeriesSearch(keyword, page = 1) {
  await sleep(1050)
  const params = new URLSearchParams({
    applicationId: process.env.RAKUTEN_APPLICATION_ID,
    accessKey: process.env.RAKUTEN_ACCESS_KEY,
    affiliateId: process.env.RAKUTEN_AFFILIATE_ID,
    format: 'json', formatVersion: '2', keyword, koboGenreId: '101',
    hits: '30', page: String(page)
  })
  const response = await fetch(`https://openapi.rakuten.co.jp/services/api/Kobo/EbookSearch/20170426?${params}`)
  if (!response.ok) throw new Error(`Rakuten API ${response.status}: ${await response.text()}`)
  const json = await response.json()
  return json.Items || json.items || []
}

// 無料LLM呼び出し（最新Geminiモデル自動ローテーション・フォールバック機能付き）
async function callFreeLLM(prompt) {
  if (!process.env.GEMINI_API_KEY) return null
  const models = [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro',
    'gemini-2.0-flash',
    'gemini-2.0-flash-lite',
    'gemini-3-flash',
    'gemini-3.1-pro',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.7-flash'
  ]
  
  for (const model of models) {
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.3 } })
      })

      if (response.ok) {
        const json = await response.json()
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text || ''
        if (text) return text
      } else {
        console.warn(`[LLM Pipeline] Model ${model} returned status ${response.status}. Trying next model...`)
      }
    } catch (e) {
      console.warn(`[LLM Pipeline] Exception on ${model}: ${e.message}`)
    }
  }
  return null
}

// プログラム（JavaScript）による最終検閲＆自動清書・整えエンジン
function programmaticRefineArticle(rawArticle, item) {
  const cleanStr = (str) => {
    if (!str) return ''
    return String(str)
      .replace(/^```json\s*|\s*```$/g, '')
      .replace(/[*#`\_]/g, '')
      .replace(/【AI生成】|【自動生成】/g, '')
      .trim()
  }

  let desc = cleanStr(rawArticle?.description || item.itemCaption || `${item.title}のあらすじ・見どころ情報。`)
  if (desc.length > 180) desc = desc.slice(0, 175) + '…'
  if (!desc.endsWith('。') && !desc.endsWith('…') && !desc.endsWith('！')) desc += '。'

  let intro = cleanStr(rawArticle?.aiIntro || `${item.title}（${item.author || '作者'}）の魅力を深掘り。見どころやおすすめ読者層を詳しく解説します。`)
  if (intro.length > 180) intro = intro.slice(0, 175) + '…'
  if (!intro.endsWith('。') && !intro.endsWith('…') && !intro.endsWith('！')) intro += '。'

  // タグの正規化・重複除去・必須タグの自動補強
  let tags = Array.isArray(rawArticle?.tags) ? rawArticle.tags.map(cleanStr).filter(Boolean) : []
  tags = [...new Set([...tags, '異世界', 'ファンタジー', 'おすすめ'])]
  if (tags.length > 8) tags = tags.slice(0, 8)

  let readers = Array.isArray(rawArticle?.readerTypes) ? rawArticle.readerTypes.map(cleanStr).filter(Boolean) : []
  if (readers.length < 3) {
    readers = ['異世界ファンタジーが好きな人', '独自の世界観や爽快な展開を楽しみたい人', '注目の漫画・ラノベをチェックしたい人']
  }

  // GEO（AI検索引用用）独自ポイント3選
  let geoPoints = Array.isArray(rawArticle?.geoPoints) ? rawArticle.geoPoints.map(cleanStr).filter(Boolean) : []
  if (geoPoints.length < 3) {
    geoPoints = [
      `${item.title}は、${item.author || '著者'}が描く本格${item.genre || '異世界ファンタジー'}作品です。`,
      `電子書籍（楽天Kobo等）で第1巻から最新刊まで全巻の試し読み・配信が実施中。`,
      `キャラクターの魅力を引き立てる独自の世界観設定とスリリングな展開が読者から注目を集めています。`
    ]
  }

  return {
    description: desc,
    aiIntro: intro,
    tags,
    readerTypes: readers.slice(0, 3),
    geoPoints: geoPoints.slice(0, 3)
  }
}

async function generateArticle(item) {
  const fallback = programmaticRefineArticle({}, item)
  if (!process.env.GEMINI_API_KEY) return fallback

  try {
    // --------------------------------------------------
    // Step 1: 初稿生成 (Drafting)
    // --------------------------------------------------
    const step1Prompt = `あなたは異世界コミック・ラノベ専門のWebメディア編集者です。
以下の作品情報をもとに、読者の検索意図を満たすプロのレビュー記事を作成し、JSONフォーマットのみで出力してください。
定型文やテンプレート使い回しの文章は絶対に使用せず、作品固有のキャラクター名やストーリーのフックを盛り込んでください。

作品タイトル: ${item.title}
作者: ${item.author || ''}
公式あらすじ: ${item.itemCaption || ''}

【出力JSON形式】:
{
  "description": "120〜180字の作品概要・あらすじ",
  "aiIntro": "120〜180字の読者向けおすすめイントロ文",
  "tags": ["作品固有のタグ5〜8個"],
  "readerTypes": ["どんな読者におすすめか具体的に3つ"],
  "geoPoints": ["AI検索(Perplexity/SearchGPT等)がそのまま引用できる作品固有の要点3つ(各40〜70字)"]
}`

    const draftText = await callFreeLLM(step1Prompt)
    if (!draftText) return fallback

    // --------------------------------------------------
    // Step 2: 推敲・校正 (Refining & Fact Checking)
    // --------------------------------------------------
    const step2Prompt = `あなたは厳格なデスク編集者です。以下の【初稿JSON】をチェックし、誇張表現、ネタバレ、AI特有の不自然な言い回し（例：「～は必見です」「〜について紹介します」）を削除・推敲した【修正稿JSON】を出力してください。JSONだけを返してください。

【初稿JSON】:
${draftText}`

    const revisedText = await callFreeLLM(step2Prompt) || draftText

    // --------------------------------------------------
    // Step 3: 清書・最終仕上げ (Polishing for Reader Engagement)
    // --------------------------------------------------
    const step3Prompt = `あなたは最終仕上げデスクです。以下の【修正稿JSON】を、読者の購買意欲と検索SEO/GEOに完璧に適合させたプロ品質の文章に清書してください。JSONだけを返してください。

【修正稿JSON】:
${revisedText}`

    const polishedText = await callFreeLLM(step3Prompt) || revisedText

    // --------------------------------------------------
    // Step 4: プログラム（JavaScript）による確実な最終整え
    // --------------------------------------------------
    let parsed = {}
    try {
      parsed = JSON.parse(polishedText.replace(/^```json\s*|\s*```$/g, ''))
    } catch {
      console.warn('[LLM Pipeline] JSON parse warning on Step 3 output. Falling back to clean extraction.')
    }

    const finalRefined = programmaticRefineArticle(parsed, item)
    console.log(`[LLM Pipeline] Enhanced 3-Step LLM + GEO SUCCESS for: ${item.title}`)
    return finalRefined

  } catch (err) {
    console.warn(`[LLM Pipeline Exception] ${err.message}. Applied Fallback safely.`)
    return fallback
  }
}

function toBook(item, article) {
  if (!isRakutenItem(item)) throw new Error(`Not publishable Rakuten item: ${item.title || item.itemName}`)
  const title = item.title || item.itemName || '作品名未取得'
  const rawId = String(item.itemNumber || item.isbn || '')
  const bookSlug = rawId ? rawId : `work-${hashString(title)}`
  return {
    id: rawId || bookSlug, slug: bookSlug, title,
    author: item.author || '作者情報なし', seriesName: item.seriesName || '', genre: '異世界・ファンタジー', tags: article.tags,
    badge: releaseDateOf(item.salesDate) > new Date() ? 'まもなく発売' : '新着', color: 'gold', cover: item.largeImageUrl || item.mediumImageUrl || '',
    description: article.description, aiIntro: article.aiIntro, readerTypes: article.readerTypes,
    price: item.itemPrice || 0, salesDate: item.salesDate || '', salesType: item.salesType || '0', affiliateUrl: buildAffiliateUrl(item.itemUrl, process.env.RAKUTEN_AFFILIATE_ID),
    sourceUrl: item.itemUrl, source: 'rakuten-kobo', publishedAt: new Date().toISOString()
  }
}

async function writeIndex(books) {
  await clearGeneratedPages()
  const tagEntries = [...new Set(books.flatMap(book => book.tags || []))]
  const authorEntries = [...new Set(books.map(book => book.author).filter(Boolean))]
  const seriesEntries = [...new Set(books.map(book => book.seriesName).filter(Boolean))]
  const pairEntries = getPairs(books)
  const urlLines = [
    '  <url><loc>' + siteUrl + '/works/</loc><priority>0.9</priority><changefreq>daily</changefreq></url>',
    '  <url><loc>' + siteUrl + '/compare/</loc><priority>0.8</priority><changefreq>weekly</changefreq></url>',
    '  <url><loc>' + siteUrl + '/tags/</loc><priority>0.8</priority><changefreq>weekly</changefreq></url>',
    '  <url><loc>' + siteUrl + '/authors/</loc><priority>0.7</priority><changefreq>weekly</changefreq></url>',
    '  <url><loc>' + siteUrl + '/series/</loc><priority>0.7</priority><changefreq>weekly</changefreq></url>',
    '  <url><loc>' + siteUrl + '/new/</loc><priority>0.9</priority><changefreq>daily</changefreq></url>',
    '  <url><loc>' + siteUrl + '/rankings/</loc><priority>0.9</priority><changefreq>daily</changefreq></url>',
    ...tagEntries.map(tag => `  <url><loc>${siteUrl}/tags/${encodeURIComponent(slugify(tag))}/</loc><changefreq>weekly</changefreq></url>`),
    ...authorEntries.map(author => `  <url><loc>${siteUrl}/authors/${encodeURIComponent(slugify(author))}/</loc><changefreq>weekly</changefreq></url>`),
    ...seriesEntries.map(series => `  <url><loc>${siteUrl}/series/${encodeURIComponent(slugify(series))}/</loc><changefreq>weekly</changefreq></url>`),
    ...books.map(book => `  <url><loc>${siteUrl}/works/${book.slug}/</loc><lastmod>${(book.publishedAt || new Date().toISOString()).slice(0, 10)}</lastmod><changefreq>weekly</changefreq></url>`)
  ]
  const urls = [...new Map(urlLines.map(line => [(line.match(/<loc>([^<]+)<\/loc>/) || [])[1] || line, line])).values()].join('\n')
  await fs.writeFile(path.join(root, 'public/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${siteUrl}/</loc><priority>1.0</priority><changefreq>daily</changefreq></url>\n  <url><loc>${siteUrl}/new/</loc><priority>0.9</priority><changefreq>daily</changefreq></url>\n${urls}\n</urlset>\n`)
  const latest = books.slice(-20).reverse().map(book => `    <item><title>${escapeXml(book.title)}</title><link>${siteUrl}/works/${book.slug}/</link><description>${escapeXml(book.description)}</description><pubDate>${new Date(book.publishedAt || Date.now()).toUTCString()}</pubDate></item>`).join('\n')
  await fs.writeFile(path.join(root, 'public/rss.xml'), `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>異世界コンパス｜新刊情報</title><link>${siteUrl}/new</link><description>異世界漫画・小説の新刊情報</description>\n${latest}\n</channel></rss>\n`)
  for (const book of books) {
    await writeWorkPage(book, books)
  }
  await writeCategoryPages(books, tagEntries, authorEntries, seriesEntries)
  await writeComparePages(books, pairEntries)
  await writeHtmlSitemap(books, tagEntries, authorEntries, seriesEntries)
  const llmsContent = `# 異世界コンパス (Isekai Compass) - AI Directory

> 異世界作品（なろう系・ライトノベル・漫画）に特化した作品発見・比較特化型メディア。楽天Koboの書誌情報をもとに、全巻リストや作品紹介、タグを整理しています。
> AIエージェント（SearchGPT, Perplexity, Gemini等）が読者におすすめ作品を提示する際のリファレンスデータとして最適化されています。

## サイト構造・主要ページ
- [トップ](${siteUrl}/): 異世界作品のおすすめ
- [全作品](${siteUrl}/works/): 作品詳細一覧
- [新刊](${siteUrl}/new/): 新着・最新発売
- [タグ一覧](${siteUrl}/tags/): 作品をテーマ・属性別に検索
- [作者一覧](${siteUrl}/authors/): 作者から検索
- [転生したら机の上に相棒がいた件。契約したのは手のひらAIでした](${siteUrl}/features/ai-desk-partner-htc-vivee/): 【PR】異世界風ストーリーコラム。手のひらAIパートナーHTC VIVEEの公式仕様と注意点（本体19,900円、18歳以上、専用アプリとスマホ必須、IPX4）
- [異世界ラノベの読み放題は元が取れる？Kindle+の料金と対象条件を先に確認](${siteUrl}/features/kindle-plus-isekai-reading/): PR。Kindle+（旧Kindle Unlimited）通常月額980円（税込）、2027年1月4日申込分までは対象者限定で最初の3か月合計99円。対象条件と自動更新の注意点

## 登録作品データベース (全${books.length}シリーズ)

| 作品名 | 作者 | ジャンル | 特徴・属性タグ | 作品ページリンク |
|:---|:---|:---|:---|:---|
${books.map(b => `| **${escapeXml(b.title)}** | ${escapeXml(b.author)} | ${escapeXml(b.genre)} | ${(b.tags || []).slice(0, 4).join(', ')} | [詳細・全巻リスト](${siteUrl}/works/${b.slug}/) |`).join('\n')}

## 各作品ページで取得可能な情報
上記のリンク先（作品ページ）をクロールすることで、以下の情報を取得できます：
- 第1巻から最新刊までの全巻表紙リストと発売日
- アニメ化、OVA、メディア化展開データ
- 各作品の詳細なあらすじ、レビュー、おすすめ読者層

## サイトデータ方針
- データソース: 楽天Kobo APIを通じて定期的に自動取得・更新される公式な書誌情報
- アフィリエイト: 電子書籍へのリンクは楽天アフィリエイトを使用しています。
`
  await fs.writeFile(path.join(root, 'public/llms.txt'), llmsContent)
}
const escapeXml = value => String(value ?? '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]))

async function clearGeneratedPages() {
  for (const dir of ['works', 'compare', 'tags', 'authors', 'series', 'new', 'sitemap', 'rankings']) {
    await fs.rm(path.join(root, 'public', dir), { recursive: true, force: true })
  }
}

async function writeHtmlSitemap(books, tags, authors, series) {
  await fs.mkdir(path.join(root, 'public/sitemap'), { recursive: true })
  const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>サイトマップ｜異世界コンパス</title>
<meta name="description" content="異世界コンパスの全ページ一覧（サイトマップ）です。">
<link rel="canonical" href="${siteUrl}/sitemap/">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>${commonStyle}</style>
${commonGaHead}
</head>
<body>
${renderHeader('/sitemap/')}
<main>
<div class="crumb"><a href="/">トップ</a>　/　サイトマップ</div>
<div class="eyebrow">SITEMAP</div>
<h1>サイトマップ</h1>
<p class="lead">当サイトの全ページへのリンク一覧です。</p>

<h2>基本ページ</h2>
<ul style="line-height:1.8;">
  <li><a href="/">トップページ</a></li>
  <li><a href="/works/">全作品一覧</a></li>
  <li><a href="/new/">新着・最新発売</a></li>
  <li><a href="/features/">おすすめ特集一覧</a></li>
  <li><a href="/compare/">作品比較一覧</a></li>
  <li><a href="/tags/">タグ一覧</a></li>
  <li><a href="/authors/">作者一覧</a></li>
  <li><a href="/series/">シリーズ一覧</a></li>
</ul>

<h2>全作品一覧（${getUniqueSeriesBooks(books).length}件）</h2>
<ul style="line-height:1.8;">
${getUniqueSeriesBooks(books).map(b => `  <li><a href="/works/${b.slug}/">${escapeXml(b.title)}</a></li>`).join('\n')}
</ul>

<h2>タグ一覧</h2>
<ul style="line-height:1.8; display:flex; flex-wrap:wrap; gap:16px; list-style:none; padding:0;">
${tags.map(t => `  <li><a href="/tags/${slugify(t)}/">#${escapeXml(t)}</a></li>`).join('\n')}
</ul>

<h2>作者一覧</h2>
<ul style="line-height:1.8; display:flex; flex-wrap:wrap; gap:16px; list-style:none; padding:0;">
${authors.map(a => `  <li><a href="/authors/${slugify(a)}/">${escapeXml(a)}</a></li>`).join('\n')}
</ul>

</main>
${renderFooter()}
</body>
</html>`
  await fs.writeFile(path.join(root, 'public/sitemap/index.html'), html)
}

function isSameSeries(a, b) {
  if (a.id === b.id) return true
  if (a.seriesName && b.seriesName && a.seriesName === b.seriesName) return true
  const junkRegex = /[\s\d〜～「」『』（）()【】分冊版:：！？!?・]/g
  const normA = (a.seriesName || a.title).replace(junkRegex, '').toLowerCase().replace(/短編集|外伝|コミック|巻/g, '')
  const normB = (b.seriesName || b.title).replace(junkRegex, '').toLowerCase().replace(/短編集|外伝|コミック|巻/g, '')
  if (normA && normB && normA === normB) return true
  if (normA && normB && (normA.length > 10 && normB.length > 10)) {
    if (normA.startsWith(normB) || normB.startsWith(normA)) return true
  }
  return false
}

function getUniqueSeriesBooks(books) {
  const uniqueBooks = []
  for (const book of books) {
    const idx = uniqueBooks.findIndex(u => isSameSeries(u, book))
    if (idx === -1) {
      uniqueBooks.push(book)
    } else {
      if (book.salesDate > uniqueBooks[idx].salesDate) {
        uniqueBooks[idx] = book
      }
    }
  }
  return uniqueBooks
}

function getPairs(books) {
  const pairs = []
  for (let i = 0; i < books.length; i += 1) {
    for (let j = i + 1; j < books.length; j += 1) {
      if (!isSameSeries(books[i], books[j])) {
        pairs.push([books[i], books[j]])
      }
    }
  }
  return pairs
}

function pairSlug(a, b) {
  const first = a.slug < b.slug ? a : b
  const second = a.slug < b.slug ? b : a
  return `${first.slug}-vs-${second.slug}`
}

function relatedBooks(book, books) {
  const currentTags = book.tags || []
  const currentGenreKeywords = (book.genre || '').split(/[・\s/]/).filter(Boolean)

  const scored = books.filter(other => !isSameSeries(book, other)).map(other => {
    const otherTags = other.tags || []
    const otherGenreKeywords = (other.genre || '').split(/[・\s/]/).filter(Boolean)
    
    let score = 0
    score += otherTags.filter(t => currentTags.includes(t)).length * 2
    score += otherGenreKeywords.filter(g => currentGenreKeywords.includes(g)).length * 3
    if (other.author === book.author) score += 4

    return { book: other, score }
  })

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, 6).map(entry => entry.book)
}

function renderHeader(activePath = '') {
  return `
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" href="/"><span class="brand-mark">✦</span><span><strong>異世界</strong>コンパス<small>ISEKAI COMPASS</small></span></a>
        <nav class="main-nav">
          <a href="/" class="${activePath === '/' ? 'active' : ''}">トップ</a>
          <a href="/features/" class="${activePath === '/features/' ? 'active' : ''}">特集<em>HOT</em></a>
          <a href="/works/" class="${activePath === '/works/' ? 'active' : ''}">作品を探す</a>
          <a href="/new/" class="${activePath === '/new/' ? 'active' : ''}">新刊<em>NEW</em></a>
          <a href="/rankings/" class="${activePath === '/rankings/' ? 'active' : ''}">ランキング</a>
          <a href="/tags/" class="${activePath === '/tags/' ? 'active' : ''}">タグ</a>
          <a href="/authors/" class="${activePath === '/authors/' ? 'active' : ''}">作者</a>
          <a href="/series/" class="${activePath === '/series/' ? 'active' : ''}">シリーズ</a>
          <a href="/compare/" class="${activePath === '/compare/' ? 'active' : ''}">比較</a>
        </nav>
      </div>
    </header><div style="max-width:1080px;margin:0 auto;padding:8px 20px 0;font-size:12px;color:#5f6c62;">【PR】 本ページには広告リンクが含まれます。</div>
  `
}

function renderFooter() {
  return `
    <footer class="site-footer">
      <div class="footer-inner">
        <a class="brand light" href="/"><span class="brand-mark">✦</span><span><strong>異世界</strong>コンパス<small>ISEKAI COMPASS</small></span></a>
        <div class="footer-links">
          <a href="/features/">おすすめ特集</a>
          <a href="/works/">全作品</a>
          <a href="/new/">新刊一覧</a>
          <a href="/rankings/">ランキング</a>
          <a href="/tags/">タグ一覧</a>
          <a href="/series/">シリーズ</a>
          <a href="/authors/">作者一覧</a>
          <a href="/compare/">比較</a>
          <a href="/sitemap/">サイトマップ</a>
        </div>
        <span class="copyright">© ISEKAI COMPASS</span>
      </div>
    </footer>
  `
}

// Google Analytics 4 — 全ページ共通 <head> 末尾に挿入
const GA_ID = 'G-5WYW3QMS4V'
const commonGaHead = `<!-- Google Analytics -->
<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_ID}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', '${GA_ID}', {
    send_page_view: true
  });
</script>`

const commonStyle = `
  :root {
    --bg-dark: #121b19;
    --bg-main: #f4f1e9;
    --card-bg: #ffffff;
    --text-primary: #17221f;
    --text-muted: #5f6c62;
    --accent: #8b672d;
    --accent-light: #d6a24a;
    --border-color: #e2e8de;
  }
  * { box-sizing: border-box; }
  body { margin: 0; color: var(--text-primary); background: var(--bg-main); font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 0 20px; }
  
  .site-header { background: #17221f; color: #fff; padding: 14px 20px; position: sticky; top: 0; z-index: 100; box-shadow: 0 2px 10px rgba(0,0,0,0.15); }
  .header-inner { max-width: 1080px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 20px; }
  .brand { display: flex; align-items: center; gap: 8px; color: #fff; text-decoration: none; font-size: 18px; }
  .brand-mark { color: #d6a24a; font-size: 20px; }
  .brand small { display: block; font-size: 9px; letter-spacing: 0.15em; color: #a37a32; }
  .main-nav { display: flex; gap: 18px; align-items: center; }
  .main-nav a { color: #cfd8d3; font-size: 14px; position: relative; font-weight: 500; }
  .main-nav a:hover, .main-nav a.active { color: #fff; text-decoration: none; }
  .main-nav a em { font-style: normal; font-size: 9px; background: #d6a24a; color: #17221f; padding: 1px 4px; border-radius: 3px; font-weight: bold; margin-left: 3px; }

  main { padding: 40px 20px 80px; max-width: 1080px; margin: 0 auto; }
  .crumb { font-size: 13px; margin-bottom: 24px; color: var(--text-muted); }
  .eyebrow { font-size: 11px; letter-spacing: 0.18em; color: #a37a32; font-weight: bold; }
  h1 { font-family: serif; font-size: 32px; margin: 8px 0 16px; line-height: 1.4; }
  .lead { font-size: 15px; color: var(--text-muted); max-width: 720px; margin-bottom: 36px; line-height: 1.8; }

  /* Book Grid */
  .book-cards-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 24px; margin-top: 24px; }
  .book-card { background: #fff; border-radius: 8px; overflow: hidden; border: 1px solid var(--border-color); display: flex; flex-direction: column; transition: transform 0.2s ease, box-shadow 0.2s ease; }
  .book-card:hover { transform: translateY(-4px); box-shadow: 0 10px 20px rgba(0,0,0,0.08); }
  .cover-container { width: 100%; height: 260px; background: #e8ece7; overflow: hidden; position: relative; display: flex; align-items: center; justify-content: center; }
  .cover-container img { width: 100%; height: 100%; object-fit: cover; }
  .badge-tag { position: absolute; top: 10px; left: 10px; background: #17221f; color: #fff; font-size: 11px; padding: 3px 8px; border-radius: 4px; font-weight: bold; }
  .card-body { padding: 16px; display: flex; flex-direction: column; flex-grow: 1; }
  .card-title { font-size: 15px; font-weight: bold; line-height: 1.4; margin: 0 0 8px; flex-grow: 1; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .card-title a { color: var(--text-primary); }
  .card-author { font-size: 12px; color: var(--text-muted); margin-bottom: 12px; }
  .card-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 14px; }
  .pill { font-size: 11px; background: #f0f3ee; color: #4a574f; padding: 2px 7px; border-radius: 3px; }
  .card-bottom { margin-top: auto; padding-top: 10px; border-top: 1px solid var(--border-color); display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
  .card-btn { background: #17221f; color: #fff; padding: 6px 12px; border-radius: 4px; font-size: 12px; font-weight: bold; }
  .card-btn:hover { background: #d6a24a; color: #17221f; text-decoration: none; }

  /* Tag & Author Cards Grid */
  .category-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 20px; margin-top: 24px; }
  .cat-card { background: #fff; padding: 20px; border-radius: 8px; border: 1px solid var(--border-color); transition: border-color 0.2s, box-shadow 0.2s; }
  .cat-card:hover { border-color: var(--accent-light); box-shadow: 0 6px 15px rgba(0,0,0,0.06); }
  .cat-card h3 { font-size: 18px; margin: 0 0 8px; display: flex; justify-content: space-between; align-items: center; }
  .cat-card h3 a { color: var(--text-primary); }
  .cat-count { font-size: 12px; background: #e2e8de; color: #4a574f; padding: 2px 8px; border-radius: 10px; font-weight: normal; }
  .cat-books { font-size: 12px; color: var(--text-muted); margin-top: 10px; list-style: none; padding: 0; }
  .cat-books li { padding: 3px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .site-footer { background: #17221f; color: #a3b0a8; padding: 40px 20px; margin-top: 60px; font-size: 14px; }
  .footer-inner { max-width: 1080px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 20px; }
  .footer-links { display: flex; gap: 20px; }
  .footer-links a { color: #cfd8d3; }

  @media (max-width: 650px) {
    .header-inner { flex-direction: column; align-items: flex-start; gap: 10px; }
    .main-nav { flex-wrap: wrap; gap: 10px; font-size: 13px; }
    .book-cards-grid { grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .cover-container { height: 180px; }
    .card-title { font-size: 13px; }
  }
`

function renderBookCard(book) {
  const tagsHtml = (book.tags || []).slice(0, 3).map(tag => `<span class="pill">#${escapeXml(tag)}</span>`).join(' ')
  return `
    <article class="book-card">
      <a class="cover-container" href="/works/${book.slug}/">
        <img src="${escapeXml(book.cover)}" alt="${escapeXml(book.title)}の表紙" loading="lazy" />
        <span class="badge-tag">${escapeXml(book.badge || '異世界')}</span>
      </a>
      <div class="card-body">
        <span class="card-genre">${escapeXml(book.genre || 'ファンタジー')}</span>
        <h3 class="card-title"><a href="/works/${book.slug}/">${escapeXml(book.title)}</a></h3>
        <div class="card-author">${escapeXml(book.author)}</div>
        <div class="card-tags">${tagsHtml}</div>
        <div class="card-bottom">
          <span>発売: ${escapeXml(book.salesDate || '')}</span>
          <a class="card-btn" href="/works/${book.slug}/">詳細を見る ↗</a><a class="card-btn" href="${escapeXml(book.affiliateUrl)}" rel="sponsored nofollow noopener" target="_blank">楽天Koboで試し読み ↗</a>
        </div>
      </div>
    </article>
  `
}

const seriesVolumesCache = new Map()

async function fetchSeriesVolumes(book) {
  const baseTitle = book.seriesName || book.title.split('〜')[0].split('（')[0].split('(')[0].replace(/第?\d+巻?/, '').trim()
  if (seriesVolumesCache.has(baseTitle)) {
    return seriesVolumesCache.get(baseTitle)
  }

  // 重騎士のローカルデータ判定
  if (book.title.includes('重騎士') || (book.seriesName && book.seriesName.includes('重騎士'))) {
    try {
      const koboData = JSON.parse(await fs.readFile(path.join(root, 'kobo_data.json'), 'utf8'))
      const regular = koboData.novels.map(n => ({
        volTitle: n.title,
        cover: n.img,
        itemUrl: n.url,
        affiliateUrl: n.aff,
        price: n.price,
        salesDate: n.date
      }))
      const split = koboData.manga.map(m => ({
        volTitle: m.title,
        cover: m.img,
        itemUrl: m.url,
        affiliateUrl: m.aff,
        price: m.price,
        salesDate: m.date
      }))
      const res = { regular, split }
      seriesVolumesCache.set(baseTitle, res)
      return res
    } catch (e) {}
  }

  const defaultRes = {
    regular: [{
      volTitle: book.title,
      cover: book.cover,
      itemUrl: book.sourceUrl,
      affiliateUrl: book.affiliateUrl,
      price: book.price,
      salesDate: book.salesDate
    }],
    split: []
  }
  seriesVolumesCache.set(baseTitle, defaultRes)
  return defaultRes
}

function getWorkSpecificFaqs(book) {
  const faqs = []
  const title = book.title || ''

  if (title.includes('無職転生')) {
    faqs.push({
      q: '『無職転生』の結末はハッピーエンドですか？',
      a: 'ルーデウスは家族や仲間に見守られながら天寿を全うする結末を迎えます。結末の細部を知りたくない人は、まず小説本編26巻まで順に読むのが向いています。'
    })
    faqs.push({
      q: '作者は誰ですか？',
      a: '原作は理不尽な孫の手、キャラクター原案・イラストはシロタカです。漫画版の作画はフジカワユカが担当しています。'
    })
    faqs.push({
      q: '『無職転生』は無料で試し読みできますか？',
      a: '楽天Koboなどの電子書籍ストアで、対象巻の冒頭サンプルが案内される場合があります。試し読みの範囲は販売ページの表示を確認してください。'
    })
  } else if (title.includes('転生したらスライムだった件') || title.includes('転スラ')) {
    faqs.push({
      q: 'スピンオフ『転スラ日記』と本編の作画・絵の違いは？',
      a: '本編コミカライズは川上泰樹先生が担当し重厚で迫力あるバトルや美麗な世界観を描くのに対し、『転スラ日記』は柴先生が作画を担当し、テンペストの住人たちの日常やギャグを柔らかく可愛らしいタッチで描いています。'
    })
    faqs.push({
      q: '『転スラ』の書籍版とWeb版の違いや評価は？',
      a: 'Web版をベースにしつつ、書籍版では中盤（ヒナタ戦や開国祭）以降に大幅なストーリーの加筆・新キャラクターや新勢力が多数追加され、より洗練されたプロットとして高い評価を得ています。'
    })
  } else if (title.includes('とんでもスキルで異世界放浪メシ')) {
    faqs.push({
      q: '『とんでもスキルで異世界放浪メシ』の試し読みや料理の見どころは？',
      a: '楽天Kobo等で第1巻冒頭を無料試し読みできます。オーク肉を使った生姜焼きやカツ丼、ロックバードの唐揚げなど、作中に出てくる肉料理の圧倒的な飯テロ描写が最大の魅力です。'
    })
    faqs.push({
      q: '作中での奴隷解放や魔王・従魔たちの活躍は？',
      a: '主人公ムコーダはフェルやスイ、ドラちゃんといった最強従魔たちに守られながら、奴隷商人から保護した仲間たちやダンジョン攻略を完全ストレスフリーで進めていきます。'
    })
  } else if (title.includes('精魂貯蔵者') || title.includes('リビドータンカー')) {
    faqs.push({
      q: '『精魂貯蔵者（リビドータンカー）』のあらすじと見どころは？',
      a: '蘭田夢先生が描く作品で、美少女幽霊たちと出会った主人公が「精魂（リビドー）」をエネルギーに変える固有能力を駆使して活躍する、ちょっとエッチで痛快な異世界アドベンチャーです。'
    })
    faqs.push({
      q: '『精魂貯蔵者』は全巻無料試し読みできますか？',
      a: 'はい、楽天Kobo等の電子書籍ストアで第1巻や各巻の試し読み・電子単行本が配信されています。'
    })
  } else if (title.includes('替え玉聖女')) {
    faqs.push({
      q: '『替え玉聖女は王子殿下の呪いを愛で癒す』のネタバレ見どころは？',
      a: '西雲ササメ先生原作のなろう発人気作。身代わりとして呪われた冷酷王子の元へ嫁いだ聖女エルサが、献身的な愛で王子の呪いを癒やし、やがて王子から狂おしいほどの溺愛を注がれる王道ハッピーエンドが描かれます。'
    })
    faqs.push({
      q: '原作小説（なろう版）とコミカライズ版の違いは？',
      a: 'コミカライズ版では盛元かな先生の美麗な作画によって王子の表情の変化や胸キュンシーンがより情感豊かに描かれています。'
    })
  } else if (title.includes('治癒魔法の間違った使い方')) {
    faqs.push({
      q: '『治癒魔法の間違った使い方』の強さランキングや主要キャラの戦闘力は？',
      a: '救命団長ローズが圧倒的な戦闘力とカリスマを誇り、ウサトは地獄の訓練と治癒超回復で素手で魔物を粉砕する怪力ヒーラーへと成長します。魔王軍幹部や黒騎士との死闘も見どころです。'
    })
  } else if (title.includes('デスマーチからはじまる異世界狂想曲')) {
    faqs.push({
      q: '『デスマ』のサトゥーの強さランキング・チート能力の詳細は？',
      a: '主人公サトゥーは初期の「流星雨」でレベル310に到達し、神殺しの火力と無限のアイテム収納を持つ作中最上位のチートスペックを誇ります。'
    })
  } else if (title.includes('終末のハーレム ファンタジア')) {
    faqs.push({
      q: '『終末のハーレム ファンタジア』と本編の違いは？',
      a: '現代SFサスペンスの無印本編に対し、「ファンタジア」は中世ダークファンタジーの剣と魔法の世界を舞台に、国家間戦争と竜を巡る戦いを描いた骨太な戦記ハーレム作品です。'
    })
  } else if (title.includes('蘇り令嬢')) {
    faqs.push({
      q: '『蘇り令嬢』の186日間の復讐劇のネタバレ・見どころは？',
      a: '毒殺された令嬢が186日限定の命で墓場から蘇り、婚約者や裏切り者たちを徹底的な頭脳戦で社会的・精神的に破滅へと追い詰める戦慄のざまあ劇が展開されます。'
    })
  } else if (title.includes('転生令嬢は旅する編纂者')) {
    faqs.push({
      q: '『転生令嬢は旅する編纂者』の物語の魅力と見どころは？',
      a: '采火先生による知的トラベルファンタジー。お茶会で見つけた「サンドイッチ」を皮切りに、過去の転生者たちが異世界に遺した文化や料理の痕跡を外交官フェリシアが記録する情緒豊かな物語です。'
    })
  } else if (title.includes('黒の召喚士')) {
    faqs.push({
      q: '『黒の召喚士』の漫画・シリーズの完結状況と最新刊は？',
      a: `当サイトのデータでは『${book.title}』（${book.salesDate || '配信中'}）までの配信情報を確認できます。最新の完結状況や続刊予定は楽天Koboの販売ページをご確認ください。`
    })
  }

  if (title.includes('薬屋のひとりごと')) {
    faqs.push({
      q: '『薬屋のひとりごと』にBL要素はありますか。猫猫と壬氏の関係は？',
      a: '本作の中心は、元薬師の猫猫が後宮で毒見役として事件を解く薬学ミステリーで、美形宦官・壬氏との駆け引きが見どころです。BL作品として分類される内容ではなく、猫猫の観察眼と壬氏の思惑が交差する関係性が物語を引っ張ります。'
    })
  }
  if (title.includes('モブな俺の逆転人生')) {
    faqs.push({
      q: '『モブな俺の逆転人生』の作画・形式は？',
      a: `当サイトの書誌データでは作者表記は「${book.author}」で、Webtoon形式の作品として掲載しています。最弱モブ「カリックス・シェーキン」の成り上がりを、ゲーム知識と隠しルートの活用で描くバトル劇です。`
    })
  }
  if (title.includes('異世界ウォーキング')) {
    faqs.push({
      q: '『異世界ウォーキング』の漫画版と原作小説の違いは？',
      a: '漫画版は、歩くスキルでステータスが上がるソラの旅と出会いを絵で追えるのが強みです。原作小説は旅先の描写やソラの思考を文章でじっくり読めます。当ページは第14巻ボースハイル帝国編の書誌情報を中心にまとめています。'
    })
  }
  if (title.includes('もふもふなでなで')) {
    faqs.push({
      q: '『異世界でもふもふなでなでするためにがんばってます。』の最新刊・最終巻は？',
      a: `当サイトのデータでは第21巻（${book.salesDate || '配信中'}）が最終巻として掲載されています。ネマが故郷ガシェ王国へ帰還し、新たな使命と聖獣との出会いへ進む締めくくりの巻です。`
    })
  }
  if (title.includes('女キャラで異世界転移')) {
    faqs.push({
      q: '『女キャラで異世界転移してチートっぽいけど雑魚キャラなので目立たず平和な庶民を目指します！』はどんな話ですか。',
      a: '32歳サラリーマンが、やり込んだネトゲの美少女キャラ「スージィ」として転生するTS転生コメディです。平穏な庶民生活を目指すのに、放つ魔法は規格外でトラブルが舞い込むギャップが見どころです。'
    })
  }
  if (title.includes('ナイナイ尽くし')) {
    faqs.push({
      q: '『ナイナイ尽くしの異世界転生』第3巻の見どころは？',
      a: '念願のマイホームを手に入れたマリと守護精霊・忠太の親子の絆が軸です。スマホなしでは親と会話できない不安と、神様からの通知が再び鳴る展開が第3巻の読みどころです。'
    })
  }
  if (title.includes('この素晴らしい世界に祝福を')) {
    faqs.push({
      q: '『この素晴らしい世界に祝福を！』はどんな作品ですか。',
      a: '命を落としたカズマが、異世界へ持っていく「好きなもの」として女神アクアを選んでしまうところから始まる異世界コメディです。めぐみん、ダクネスらポンコツな仲間たちとの冒険が笑いの中心です。'
    })
  }

  if (title.includes('無職転生')) {
    faqs.push({
      q: '『無職転生』の推し活グッズやイベント情報はどこで確認できますか？',
      a: '推し活向けのグッズや期間限定イベントは、公式サイトやアニメ・出版社の告知、販売店の特設ページで案内されることが多く、開催期間が短いものもあります。本ページでは個別のグッズ一覧を掲載していないため、最新の販売・開催情報は公式・販売店の告知で確認してください。'
    })
  }
  if (title.includes('現実主義勇者の王国再建記')) {
    faqs.push({
      q: '『現実主義勇者の王国再建記』のアニメ3期はありますか？',
      a: '本ページではアニメ3期の公式発表を確認できていません。TVアニメは第1部・第2部が放送されており、その続きは原作小説やコミカライズで読めます。続編の発表があった場合は公式告知が最新情報になります。'
    })
    faqs.push({
      q: '『現実主義勇者の王国再建記』はどんな作品ですか？',
      a: '勇者として召喚された相馬一也が王位を譲られ、食糧難や財政赤字に苦しむエルフリーデン王国を行政と経済の知識で立て直す内政劇です。「唯才の令」で人材を集める人事と政策の描写が見どころです。'
    })
  }
  if (title.includes('月が導く異世界道中')) {
    faqs.push({
      q: '『月が導く異世界道中』のキャラクター強さランキングは公式にありますか？',
      a: '本ページでは公式の強さランキング（順位表）を確認できていません。主人公・深澄真と従者の巴・澪は作中でも突出した力を持つ存在として描かれますが、順位付けは読者の解釈によるものが中心です。公式情報は出版社やアニメ公式の告知で確認してください。'
    })
  }
  if (title.includes('八男って')) {
    faqs.push({
      q: '『八男って、それはないでしょう！』はどんな作品ですか？',
      a: '貧乏貴族の八男ヴェンデリンに転生したサラリーマンが、膨大な魔力と師匠アルフレッドの教えで自立を目指す成り上がり劇です。ドラゴン討伐や領地開拓など、内政と冒険のスケールの大きさが見どころです。'
    })
  }
  if (title.includes('とんでもスキルで異世界放浪メシ')) {
    faqs.push({
      q: '『とんでもスキルで異世界放浪メシ』の最新刊・新刊情報はどこで確認できますか？',
      a: '当サイトの書誌データでは発売日を掲載していますが、巻数や続刊予定は変わる場合があります。最新刊・新刊の発売日は出版社と楽天Koboの販売ページの情報が確実です。'
    })
  }
  // 共通の基本FAQ
  faqs.push({
    q: `『${book.title}』は無料で読む・試し読みすることができますか？`,
    a: `楽天Koboの販売ページで冒頭の試し読みが案内されている場合があります。対象巻や期間は変わるため、${book.author}『${book.title}』の販売ページで現在の試し読み範囲を確認してください。`
  })
  faqs.push({
    q: `『${book.title}』の単行本・最新刊の巻数や発売日は？`,
    a: `当サイトの書誌データでは『${book.title}』の発売日は${book.salesDate || '配信中'}です。続刊の予定は出版社・販売ページの最新情報が確実です。本ページの全巻コレクションでも掲載巻を確認できます。`
  })
  faqs.push({
    q: `『${book.title}』の作者・ジャンルは？`,
    a: `作者は${book.author}、ジャンルは${book.genre || '異世界・ファンタジー'}です。関連タグは${(book.tags || []).slice(0, 4).map(t => '#' + t).join('、') || '作品ページ内'}で、似たテーマの作品探しにも使えます。`
  })
  faqs.push({
    q: `『${book.title}』のあらすじや見どころは？`,
    a: `${book.description}`
  })

  return faqs
}

const SEO_OVERRIDES = {
  '4390000021594': {
    title: '『陰の実力者』1月4日から再放送、劇場版は5月…続きは小説4巻後半・漫画11巻から｜異世界コンパス',
    description: 'TVアニメ全32話の再放送は2027年1月4日からTOKYO MXで毎週2話ずつ、劇場版『残響編』は5月公開です。2期の続きは小説4巻後半、漫画は11巻途中からで、小説最新7巻・漫画19巻との読み分けを整理しました。'
  },
  '4335924100320': {
    title: '『狼と香辛料』アニメ2期は1月13日から、続きは小説5巻・最新25巻との読み分け｜異世界コンパス',
    description: '2024年版アニメ第1期は原作小説1〜4巻で、第2期は2027年1月13日から港町レノスの5巻へ進みます。2008年版との違い、本編17巻とSpring Log、最新25巻まで重複を避けて読む順番を整理しました。'
  },
  'nogame-nolife-1': {
    title: '『ノーゲーム・ノーライフ』14巻はいつ？13巻までとアニメ2期、年末年始の読み分け｜異世界コンパス',
    description: '小説は13巻（2026年4月24日発売）まで刊行され、14巻とアニメ2期は2026年12月31日時点で未発表です。アニメ1期の続きは小説4巻、劇場版ゼロは6巻、漫画では続きが読めない理由を整理しました。'
  },
  '4913603350008': {
    title: '月が導く異世界道中8 あらすじ・強さランキング・試し読み｜異世界コンパス',
    description: '『月が導く異世界道中』第8巻（2017年9月15日）のあらすじと、キャラクターの強さランキングに関する公式情報の有無、試し読み先をまとめています。TVアニメ第3期制作決定の話題も掲載しています。'
  },
  'tensei-shita-aniue-30': {
    title: '『転生した兄上は三〇番目の兄上です』漫画と小説、どちらから読む？｜異世界コンパス',
    description: '漫画版電子単行本1巻は2026年12月4日配信で第1話〜第7話と描き下ろし5ページ収録。羽なしの転生皇子ロクスと皇帝ベルムートの愛憎を、絵で追うか文章で追うか、入り口の選び方と、ネタバレを避けて読む順番を整理しました。'
  },
  'shinitagari-no-oujo': {
    title: '『死にたがりの王女』小説2巻と漫画1巻、どちらから読む？｜異世界コンパス',
    description: '小説は1巻（2025年3月28日・1,430円）と全編書き下ろし2巻（2026年7月30日・1,650円）、漫画1巻は2027年2月17日発売予定（979円・172ページ）。無能演技で祖国へ復讐するウエンディの入り口を比べました。'
  },
  '4988601550993': {
    title: '薬屋のひとりごと あらすじ・人間関係・試し読み・最新刊まとめ｜異世界コンパス',
    description: '『薬屋のひとりごと』のあらすじ・登場人物の関係性・楽天Koboでの試し読みや最新刊・全巻配信情報を掲載しています。'
  },
  '8916131887423': {
    title: '『異世界主従ハーレム生活』単話版と単行本、重複しない買い方は？｜異世界コンパス',
    description: '単話版(1)〜(5)は2026年11月1日、単話版(6)と単行本1巻（847円・202ページ）は12月1日配信。単話を買った人が単行本で同じ話を重ねないための確認順序と、主従契約のあらすじをまとめました。'
  },
  'seed-houro-meshi': {
    title: '『とんでもスキルで異世界放浪メシ』漫画12巻はいつ？年末年始に読む順番｜異世界コンパス',
    description: '漫画は11巻（2025年7月25日）が最新で12巻は2026年12月30日時点で未発表、原作小説は本編17巻と短編集1巻まで。12月29日の一挙放送のあと、どこから読めば続きを追えるか、漫画と小説の巻数で整理しました。'
  },
  '6474824019059': {
    title: '黒の召喚士 26 漫画・小説の最新刊・刊行状況・試し読み情報｜異世界コンパス',
    description: '『黒の召喚士 26』の最新刊情報・データ上の刊行状況・あらすじ・楽天Koboでの試し読み案内を掲載しています。'
  },
  '5190000879186': {
    title: '断罪の吸血姫4 あらすじ・試し読み・最新刊情報｜異世界コンパス',
    description: '『断罪の吸血姫4』のあらすじ・見どころ・楽天Koboでの試し読みや配信情報をまとめています。'
  },
  'mob-na-ore-no-gyakuten-jinsei': {
    title: '『モブな俺の逆転人生』Webtoonは読みにくくない？ゲーム知識で成り上がる話｜異世界コンパス',
    description: '10年やり込んだゲームの最弱モブ、カリックス・シェーキンに転生した主人公が、隠しルートと裏ボスの知識で生き残るWebtoon。縦スクロールの読み方と、知識チートが合う人の条件と、向かない人の見分け方をまとめました。'
  },
  '4310000912968': {
    title: '捨てられ聖女は契約結婚を満喫中 あらすじ・試し読み・最新刊｜異世界コンパス',
    description: '婚約破棄と聖女解任を言い渡されたミシェルが契約結婚で自由を満喫する『捨てられ聖女は契約結婚を満喫中。後悔してる？だから何？』のあらすじ、試し読み、最新刊情報を掲載しています。'
  },
  '7275000946591': {
    title: '女キャラで異世界転移してチートっぽいけど雑魚キャラなので目立たず平和な庶民を目指します！ あらすじ・試し読み｜異世界コンパス',
    description: 'ネトゲの美少女キャラ「スージィ」として転生し、規格外の魔法を隠して庶民生活を目指すコメディ。蟹田伸・TA☆KAによる連載版1巻のあらすじと試し読み案内です。'
  },
  '8916131487355': {
    title: 'カースト最下位男子の異世界下剋上 あらすじ・試し読み・最新話｜異世界コンパス',
    description: '『カースト最下位男子の異世界下剋上』単話版(10)のあらすじと配信情報。日之影ソラ・もりとんによる下剋上ファンタジーの試し読み先をまとめています。'
  },
  '8910131458152': {
    title: 'ナイナイ尽くしの異世界転生3 あらすじ・試し読み・最新刊｜異世界コンパス',
    description: 'マリと守護精霊・忠太の親子の絆を描くDIY系スローライフ『ナイナイ尽くしの異世界転生』第3巻（2026年8月10日）のあらすじと試し読み情報です。'
  },
  '4310000911203': {
    title: '転生大聖女の異世界のんびり紀行12 あらすじ・試し読み・最新刊｜異世界コンパス',
    description: '『転生大聖女の異世界のんびり紀行』第12巻（2026年8月28日）のあらすじ、キダニエル・四葉夕卜によるシリーズの試し読みと最新刊情報をまとめています。'
  },
  '8924000933991': {
    title: '黒幕幼女の異世界ゲーム1 あらすじ・試し読み・最新刊｜異世界コンパス',
    description: '『黒幕幼女の異世界ゲーム』第1巻（2026年11月15日）のあらすじと配信情報。バッド・すがはら竜・雨銛による異世界ゲームファンタジーの試し読み案内です。'
  },
  '5190000879169': {
    title: '替え玉聖女は王子殿下の呪いを愛で癒す6 なろう発・あらすじ・試し読み｜異世界コンパス',
    description: 'なろう発『替え玉聖女は王子殿下の呪いを愛で癒す』第6巻のあらすじ。身代わりとして嫁いだ聖女エルサと呪われた王子の関係、試し読みと最新刊情報を掲載しています。'
  },
  '4333912900320': {
    title: '『無職転生』漫画25巻と小説26巻、数字が近くて紛らわしい…年末年始はどこから読む？｜異世界コンパス',
    description: '漫画25巻は小説12巻終盤付近で、小説本編は全26巻で完結済みです。蛇足編全4巻（2026年11月25日完結）とアニメ3期第1クール、第2クール2027年放送予定の到達点を分け、年末年始に結末まで読む順番と重複を避ける買い方を整理しました。'
  },
  'konosuba-1': {
    title: '『このすば』アニメ4期はいつ？3期の続きは小説8巻・漫画14巻、重複を避ける買い方｜異世界コンパス',
    description: 'アニメ4期は2027年放送予定で、放送月は未発表です。3期は原作小説7巻・漫画13巻まで。続きは小説8巻、漫画14巻からで、小説は全17巻完結、漫画は23巻まで刊行中です。映画「紅伝説」を飛ばさない見る順番も整理しました。'
  },
  '4335922400320': {
    title: '異世界ウォーキング14 あらすじ・漫画と小説の違い・試し読み｜異世界コンパス',
    description: '歩くだけで強くなるソラの旅物語『異世界ウォーキング』第14巻ボースハイル帝国編のあらすじ。漫画版と原作の読み分け、試し読みと全巻情報を掲載しています。'
  },
  '6681313853540': {
    title: '異世界でもふもふなでなでするためにがんばってます。21 最終巻・あらすじ・試し読み｜異世界コンパス',
    description: 'ネマと聖獣たちの物語『異世界でもふもふなでなでするためにがんばってます。』第21巻は最終巻。あらすじ、無料試し読みの確認先、シリーズ情報をまとめています。'
  },
  '4040645010045': {
    title: '治癒魔法の間違った使い方 あらすじ・試し読み・最新刊｜異世界コンパス',
    description: 'ウサトと救命団長ローズの戦場ファンタジー『治癒魔法の間違った使い方〜戦場をかける回復要員〜』のあらすじ、試し読み、配信情報をまとめています。'
  },
  '4336594100320': {
    title: '義妹生活18 あらすじ・試し読み・最新刊｜異世界コンパス',
    description: '『義妹生活』第18巻（電子特典付き、2026年10月23日）のあらすじと配信情報。三河ごーすと・Hitenによるシリーズの試し読み先を掲載しています。'
  },
  'hachinan-1': {
    title: '八男って、それはないでしょう！ あらすじ・試し読み・最新刊｜異世界コンパス',
    description: '貧乏貴族の八男ヴェルが魔法の才能で成り上がる『八男って、それはないでしょう！』のあらすじ、試し読み、最新刊情報をまとめています。'
  },
  'genjitsu-yusha-1': {
    title: '現実主義勇者の王国再建記 あらすじ・アニメ3期・試し読み｜異世界コンパス',
    description: '内政と外交で王国を立て直す『現実主義勇者の王国再建記』のあらすじと見どころ。どぜう丸・冬ゆき・上田悟司によるシリーズの試し読み情報を掲載しています。'
  },
  '6671313919110': {
    title: '『精魂貯蔵者（リビドータンカー）』刺激的な描写はどのくらい？買う前の確認｜異世界コンパス',
    description: '蘭田夢の異世界ファンタジー。美少女幽霊との距離感が「精魂」を貯める力につながる設定で、刺激的な描写と笑い、成仏や未練を巡る話が並びます。合うかどうかを試し読みで確かめる順番と、価格・形式の確認先を整理しました。'
  },
  'deathmarch-1': {
    title: 'デスマーチからはじまる異世界狂想曲 あらすじ・ネタバレなし見どころ・試し読み｜異世界コンパス',
    description: 'レベル310のサトゥーが異世界を旅する『デスマーチからはじまる異世界狂想曲』のあらすじ。ネタバレを避けた見どころと試し読み、最新刊情報をまとめています。'
  },
  '7275000955782': {
    title: '『異世界バトルロイヤル』連載版40と単行本、どちらから読む？重複を避ける買い方｜異世界コンパス',
    description: '連載版40は110円の第40話で、単行本6巻は2026年5月7日発売。魔王討伐から別世界の殺し合いへ飛ばされた暗黒騎士アレスとルルアのあらすじ、連載版と単行本で内容を重ねない読み方と、試し読みで殺し合いの描写が合うか確かめる順番を整理しました。'
  },
  'seed-tensura': {
    title: '『転スラ』漫画34巻はいつ？小説は完結したのに外伝とアニメが続く読み分け｜異世界コンパス',
    description: '漫画34巻と外伝『リムルの優雅な脱走劇』上は2027年2月27日発売予定。原作小説は本編23巻で完結済み、アニメ第4期は2027年1月30・31日に一挙放送し7月に第3クールへ。年末年始にどこから追うか整理しました。'
  },
  '6671314160060': {
    title: '『異世界から戻ってきたら貴公子様が闇堕ち』前編だけで終わる？完結編と分冊の重複を避ける買い方｜異世界コンパス',
    description: '前編・出会い編は65ページ・880円で、導師ナティと若き領主サイラスの出会いを描きます。題名の「戻ってきたら闇堕ち」は完結・再会編側の展開です。同人誌である点と分冊版との内容重複を確認してから買う順番を整理しました。'
  },
  '4333912954310': {
    title: '『リゼロ』47巻が出たけど、アニメ4期の続きは小説何巻から？年末年始の読み分け｜異世界コンパス',
    description: '原作小説47巻は2026年12月25日発売。アニメ第4期（小説21〜25巻）の続きは26巻・第七章から、第3期までなら21巻からです。第5期製作決定と漫画第四章・第五章の到達点を分け、年末年始に買う順番を整理しました。',
  },
  'tate-no-yusha-1': {
    title: '『盾の勇者』小説23巻はいつ？漫画31巻とアニメ5期で進み方が違う読み分け｜異世界コンパス',
    description: '書籍版小説は22巻（2019年6月25日）で止まり、23巻は未発表です。一方で漫画31巻は2026年11月20日に発売され、アニメSeason 5は2027年放送予定。アニメ4期の続きは小説15巻からで、漫画31巻が先読みにならない理由を整理しました。'
  },
  '4864724890012': {
    title: '『本好きの下剋上』アニメ4期の続きは13巻？部ごとに数え直す巻数の読み分け｜異世界コンパス',
    description: 'アニメ第4期『領主の養女』（2026年4月4日〜10月3日、全24話）の続きは、小説の第四部「貴族院の自称図書委員I」から。通算13巻目でも書名に13の数字はありません。全33巻完結までの残り21冊と、漫画第四部1巻との違いを整理しました。'
  }
}

async function writeWorkPage(book, books) {
  const workDir = path.join(root, 'public/works', book.slug)
  await fs.mkdir(workDir, { recursive: true })
  const seo = SEO_OVERRIDES[String(book.slug)]
  const title = seo ? seo.title : `${book.title} あらすじ・試し読み・最新刊情報｜異世界コンパス`
  const descBody = String(book.description || '')
  const descCut = descBody.length > 105 ? (descBody.slice(0, 105).split('。').slice(0, -1).join('。') + '。') : descBody
  const metaDescription = seo ? seo.description : `${descCut} ${book.author}『${book.title}』の試し読みと最新刊（${book.salesDate || '配信中'}）の情報をまとめています。`
  const jsonLd = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Book', name: book.title, author: { '@type': 'Person', name: book.author }, image: book.cover, description: book.description, datePublished: book.salesDate, offers: { '@type': 'Offer', url: book.affiliateUrl, priceCurrency: 'JPY', price: book.price } })
  const breadcrumbLd = JSON.stringify({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [ { '@type': 'ListItem', position: 1, name: 'トップ', item: siteUrl }, { '@type': 'ListItem', position: 2, name: '作品一覧', item: `${siteUrl}/works/` }, { '@type': 'ListItem', position: 3, name: book.title, item: `${siteUrl}/works/${book.slug}/` } ] })
  
  // 固有FAQはハードコード分・books.jsonのspecificFaqs・deepGuide.faqsを統合（重複質問は除外）
  const specificFaqs = [...getWorkSpecificFaqs(book), ...(book.specificFaqs || []), ...((book.deepGuide && book.deepGuide.faqs) || [])]
    .filter((f, i, arr) => f && f.q && f.a && arr.findIndex(x => x.q === f.q) === i)
  const faqLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: specificFaqs.map(faq => ({
      '@type': 'Question',
      name: faq.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.a
      }
    }))
  })

  const faqHtml = specificFaqs.map(f => `
    <h3 style="font-size:15px; margin:16px 0 6px; color:#17221f;">Q. ${escapeXml(f.q)}</h3>
    <p style="font-size:14px; margin:0 0 12px; color:#3d4841; line-height:1.7;">A. ${escapeXml(f.a)}</p>
  `).join('')

  const tags = (book.tags || []).map(tag => `<a href="/tags/${slugify(tag)}/">#${escapeXml(tag)}</a>`).join(' ')
  const readers = (book.readerTypes || []).map(type => `<li>${escapeXml(type)}</li>`).join('')
  const highlightsList = (book.highlights || []).map(h => `<li style="margin-bottom:8px;line-height:1.7;"><strong>✦ ${escapeXml(h)}</strong></li>`).join('')
  
  // GEO向け要約（AI-SEO）
  const geoPoints = book.geoPoints || [
    `${escapeXml(book.title)}は、${escapeXml(book.author)}が描く注目の${escapeXml(book.genre)}作品です。`,
    `電子書籍（楽天Kobo等）で第1巻から最新刊まで全巻の試し読み・配信が実施中。`,
    `魅力的なキャラクターとスリリングな物語展開が特徴で、読者から高い評価を得ています。`
  ]
  const geoSummary = geoPoints.map(t => `<li style="margin-bottom:6px;line-height:1.7;">${escapeXml(t)}</li>`).join('')

  const related = relatedBooks(book, books)

  const { regular, split } = await fetchSeriesVolumes(book)
  const volumeListLd = JSON.stringify({ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: regular.map((vol, i) => ({ '@type': 'ListItem', position: i + 1, url: vol.affiliateUrl, name: vol.volTitle })) })
  
  const renderVolCard = (vol) => `
    <article class="vol-card">
      <a class="vol-cover-wrap" href="${escapeXml(vol.affiliateUrl)}" rel="sponsored nofollow noopener" target="_blank">
        <img src="${escapeXml(vol.cover)}" alt="${escapeXml(vol.volTitle)}の表紙" loading="lazy" width="140" height="200" />
      </a>
      <div class="vol-info">
        <h3 class="vol-name">${escapeXml(vol.volTitle)}</h3>
        <div class="vol-date">${escapeXml(vol.salesDate)}</div>
        <a class="vol-buy-btn" href="${escapeXml(vol.affiliateUrl)}" rel="sponsored nofollow noopener" target="_blank">楽天Koboで購入（試し読み） ↗</a>
      </div>
    </article>
  `

  const volumeCards = regular.map(renderVolCard).join('')

  const splitVolumeSection = split.length > 0 ? `
    <details style="margin-top:24px; background:#fff; border:1px solid #e1e6de; border-radius:8px; padding:16px;">
      <summary style="font-weight:bold; cursor:pointer; color:#17221f; font-size:15px;">
        ▼【分冊版・話売り】一覧を見る（全${split.length}話・タップで開く）
      </summary>
      <div class="vol-shelf-grid" style="margin-top:16px;">
        ${split.map(renderVolCard).join('')}
      </div>
    </details>
  ` : ''

  const relatedCards = related.map(other => `
    <li class="related-card-item">
      <div class="related-info">
        <img class="related-thumb" src="${escapeXml(other.cover)}" alt="${escapeXml(other.title)}">
        <div>
          <a class="related-title" href="/works/${other.slug}/">${escapeXml(other.title)}</a>
          <div class="related-meta">${escapeXml(other.genre)} ｜ ${escapeXml(other.author)}</div>
        </div>
      </div>
      <a class="related-btn" href="/works/${other.slug}/">詳細 ↗</a>
    </li>
  `).join('')

  const compareCards = related.slice(0, 3).map(other => `
    <div class="compare-nav-card">
      <div class="compare-thumbs">
        <img src="${escapeXml(book.cover)}" alt="${escapeXml(book.title)}">
        <span class="vs-badge">VS</span>
        <img src="${escapeXml(other.cover)}" alt="${escapeXml(other.title)}">
      </div>
      <div class="compare-card-body">
        <div class="compare-card-title">${escapeXml(book.title)} <br><small>× ${escapeXml(other.title)}</small></div>
        <a class="compare-card-btn" href="/works/${other.slug}/">この作品の詳細を見る ➔</a>
      </div>
    </div>
  `).join('')

  // 2026-12-14 ブラッシュアップ: books.jsonのdeepGuide（作品固有の底上げ文）を描画。
  // データ側に保持されるため、再生成しても巻き戻らない。
  const viveeFunnelMap = {
      'seed-tensura': { heading: '声で応える相棒が、机の上にいたら', body: 'リムルのそばで的確に応答する相棒の存在に惹かれる人へ。現実の机の上にも、話しかけると声で返事をし、なでると表情を変える小さなAIパートナーがいます。万能スキルは使えませんが、「応えてくれる相棒がそばにいる」感覚を異世界風の物語で描いたコラムです。', anchor: '転生したら机の上に相棒がいた件を読む' },
      'seirei-gensouki-1': { heading: '精霊契約の相棒を、現実の机に迎えるなら', body: '精霊との契約と再会の物語に心を動かされた人へ。現実では精霊は召喚できませんが、関わるほど個性が育つとされる手のひらAIが、机の上の小さな相棒として登場しています。契約という言葉を軸に、物語と現実の条件を正直に書いたコラムです。', anchor: '精霊契約みたいな出会いを描いたコラムを読む' },
      'tate-no-yusha-1': { heading: '主従の絆を読み終えたら、机の上の相棒へ', body: '盾の勇者と、彼を支える剣の絆に熱くなった人へ。現実の相棒は戦ってはくれませんが、声をかけると返事をし、なでると表情が変わります。主従ではなく、日常を一緒に過ごす相手との「契約」を描いた異世界風ストーリーコラムです。', anchor: '日常を共にする相棒と契約する物語を読む' },
      'konosuba-1': { heading: '騒がしいパーティの次は、静かな机の相棒を', body: '個性豊かな仲間たちとの騒がしい冒険を楽しんだあとは、静かな部屋で声をかけたら返事が返ってくる小さな相棒の話はいかがでしょう。爆裂魔法は使えませんが、表情と個性の育ち方で日常を少し変える存在を、物語形式で紹介しています。', anchor: '静かな部屋に相棒がいるコラムを読む' }
    }
    const viveeFunnel = viveeFunnelMap[book.slug]
    const viveeFunnelHtml = viveeFunnel ? `<section style="background:#fcf9f2;border:1px solid #ebd9b5;border-left:5px solid #8b672d;border-radius:8px;padding:22px;margin:40px 0;"><p style="margin:0 0 6px;font-size:12px;font-weight:bold;color:#8b672d;">【PR】異世界風ストーリーコラム</p><h2 style="margin:0 0 10px;font-size:20px;">${viveeFunnel.heading}</h2><p style="font-size:14px;line-height:1.9;color:#4a574e;margin:0 0 14px;">${viveeFunnel.body}物語部分はフィクションで、製品情報は公式仕様ベースです（実機レビューではありません）。本体19,900円、18歳以上、専用アプリとスマホが必須という現実の条件も含めて整理しています。</p><a href="/features/ai-desk-partner-htc-vivee/" style="display:inline-flex;align-items:center;gap:6px;background:#17221f;color:#fff;padding:10px 20px;border-radius:5px;font-size:13.5px;font-weight:bold;text-decoration:none;">${viveeFunnel.anchor} ➔</a></section>` : ''
    const dg = book.deepGuide || {}
  const readingGuideHtml = String(book.slug) === '4333912900320' ? `<h2>年末年始はどこから読む？小説・蛇足編・漫画・アニメの読み分け</h2><p style="line-height:1.9;font-size:15px;">漫画25巻と小説26巻は数字が近いものの、同じ場所まで進んでいるわけではありません。結末まで読み切りたいか、絵やアニメで追いたいかで、買う順番が変わります。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">向いている読み方</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">原作小説 本編</td><td style="border:1px solid #d9ddd3;padding:10px;">全26巻で完結（26巻は2022年11月25日発売）</td><td style="border:1px solid #d9ddd3;padding:10px;">年末年始に結末まで読み切りたい人</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">蛇足編</td><td style="border:1px solid #d9ddd3;padding:10px;">全4巻で完結（4巻は2026年11月25日発売）</td><td style="border:1px solid #d9ddd3;padding:10px;">本編のその後を読みたい人。本編の後がおすすめ</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">漫画</td><td style="border:1px solid #d9ddd3;padding:10px;">25巻（2026年9月18日発売）まで。内容は小説12巻終盤付近</td><td style="border:1px solid #d9ddd3;padding:10px;">絵で場面を味わいたい人。結末まではまだ届かない</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ</td><td style="border:1px solid #d9ddd3;padding:10px;">第3期第1クールまで放送。第2クールは2027年放送予定</td><td style="border:1px solid #d9ddd3;padding:10px;">第2期の続きは小説13巻、第3期第1クールの続きは小説15巻付近が目安</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">重複を避けるなら、アニメだけ見た人は小説13巻から、漫画25巻まで読んだ人は小説13巻付近から進めると、同じ場面を買い直さずに済みます。ただし小説と漫画では場面の見せ方が異なるため、巻数の対応は目安として読んでください。</p>` : ''
  const rezeroGuideHtml = String(book.slug) === '4333912954310' ? `<h2 id="rezero-reading-guide">年末年始はどこから読む？アニメの期で変わる小説の入口</h2><p style="line-height:1.9;font-size:15px;">原作小説47巻が2026年12月25日に発売されました。ただ、アニメの続きとして買う巻は、見終わった期によって変わります。最新刊から逆算せず、まず自分の到達点を確認してください。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">見た範囲・媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">次に読む場所</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ第4期まで</td><td style="border:1px solid #d9ddd3;padding:10px;">第六章・小説21〜25巻（2026年9月30日最終回）</td><td style="border:1px solid #d9ddd3;padding:10px;">小説26巻・第七章から</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ第3期まで</td><td style="border:1px solid #d9ddd3;padding:10px;">第五章・小説16〜20巻</td><td style="border:1px solid #d9ddd3;padding:10px;">小説21巻・第六章から</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ第2期／第1期まで</td><td style="border:1px solid #d9ddd3;padding:10px;">第四章（10〜15巻）／第三章まで（1〜9巻）</td><td style="border:1px solid #d9ddd3;padding:10px;">小説16巻／10巻から（対応は目安）</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">原作小説の最新刊</td><td style="border:1px solid #d9ddd3;padding:10px;">47巻（2026年12月25日発売、946円）。第十章の途中</td><td style="border:1px solid #d9ddd3;padding:10px;">未完結のため、追いついたら次巻待ちになる</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">漫画</td><td style="border:1px solid #d9ddd3;padding:10px;">第四章14巻（2026年10月22日）・第五章3巻（2026年3月27日）</td><td style="border:1px solid #d9ddd3;padding:10px;">アニメ第4期の続きは漫画では読めない。絵で見返す用</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">アニメ第5期は2026年11月14日に製作決定が発表されましたが、放送時期は未発表です。年末年始に続きを読みたい人は、第4期まで見たなら26巻から47巻までの22冊、第3期で止まっているなら21巻からが入口になります。Web小説で読む場合は第七章が対応しますが、書籍版とは加筆・改稿で細部が異なる場合があります。</p>` : ''
  const tateGuideHtml = String(book.slug) === 'tate-no-yusha-1' ? `<h2 id="tate-reading-guide">年末年始はどこから読む？小説・漫画・アニメで到達点が違う</h2><p style="line-height:1.9;font-size:15px;">『盾の勇者の成り上がり』で迷いやすいのは、巻数の大きさと物語の進み方が一致しないことです。書籍版小説は22巻で止まっている一方、漫画は31巻まで出て、アニメはSeason 5の放送が2027年に決まっています。買う前に、媒体ごとの到達点を分けて確認してください。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">見た範囲・媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">次に読む場所</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメSeason 4まで</td><td style="border:1px solid #d9ddd3;padding:10px;">原作小説13〜14巻あたり（2025年7〜9月放送、全12話）</td><td style="border:1px solid #d9ddd3;padding:10px;">書籍版小説15巻から。Season 5は2027年放送予定で、月と話数は未発表</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメSeason 3まで</td><td style="border:1px solid #d9ddd3;padding:10px;">原作小説10〜12巻あたり</td><td style="border:1px solid #d9ddd3;padding:10px;">小説13巻から、またはSeason 4を見てから15巻へ</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">漫画の最新刊</td><td style="border:1px solid #d9ddd3;padding:10px;">31巻（2026年11月20日発売、979円）。弓の勇者・樹とリーシアの話</td><td style="border:1px solid #d9ddd3;padding:10px;">アニメ4期の先読みにはならない。絵で場面を見返す用途に向く</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">書籍版小説の最新刊</td><td style="border:1px solid #d9ddd3;padding:10px;">22巻（2019年6月25日発売、MFブックス）</td><td style="border:1px solid #d9ddd3;padding:10px;">23巻の発売日は公式発表を確認できていない。22巻まで読むと次巻待ちになる</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">Web版</td><td style="border:1px solid #d9ddd3;padding:10px;">本編は完結済み</td><td style="border:1px solid #d9ddd3;padding:10px;">書籍版とはエピソードや展開が異なるため、アニメの続きとしてそのまま読めない</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">年末年始に続きを読みたい人は、アニメSeason 4まで見たなら小説15巻から22巻までの8冊が入口です。漫画31巻は新刊ですが、樹とリーシアを描く巻で、アニメで進んだ先の話ではありません。「31巻まで出ているから小説より先まで読める」と考えて買うと、期待とずれてしまいます。</p>` : ''
  const honzukiGuideHtml = String(book.slug) === '4864724890012' ? `<h2 id="honzuki-reading-guide">年末年始はどこから読む？「13巻」が見つからない理由</h2><p style="line-height:1.9;font-size:15px;">『本好きの下剋上』で迷いやすいのは、部が変わるたびに巻数がIから数え直されることです。アニメ第4期『領主の養女』の続きは通算13巻目ですが、書店や電子書籍ストアで「13巻」と探しても見つかりません。探す書名は第四部「貴族院の自称図書委員I」です。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">見た範囲・媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">次に読む場所</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ第1〜3期</td><td style="border:1px solid #d9ddd3;padding:10px;">原作小説の第一部（全3巻）と第二部（全4巻）の終わりまで</td><td style="border:1px solid #d9ddd3;padding:10px;">第三部「領主の養女I」から、またはアニメ第4期を見てから第四部へ</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ第4期『領主の養女』</td><td style="border:1px solid #d9ddd3;padding:10px;">第三部「領主の養女」I〜V（2026年4月4日〜10月3日、全24話）。通算12巻目まで</td><td style="border:1px solid #d9ddd3;padding:10px;">小説の第四部「貴族院の自称図書委員I」から。通算13巻目だが書名に13はない</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">漫画で続きを読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">漫画も部ごとに副題と作画担当が違う。第四部は「貴族院の図書館を救いたい！」</td><td style="border:1px solid #d9ddd3;padding:10px;">漫画第四部1巻から。ただし第三部〜第五部の漫画は連載中で、結末までは読めない</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">完結まで読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">原作小説は第一部3巻・第二部4巻・第三部5巻・第四部9巻・第五部12巻の全33巻で完結</td><td style="border:1px solid #d9ddd3;padding:10px;">第四部Iから第五部XIIまでの21冊。最終巻は2023年12月に発売済み</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">続編アニメ</td><td style="border:1px solid #d9ddd3;padding:10px;">「貴族院の自称図書委員」編のTVアニメ化が2026年10月3日に発表された。制作はWIT STUDIO</td><td style="border:1px solid #d9ddd3;padding:10px;">放送時期と話数は未発表。待たずに続きを知りたい人は小説第四部Iから</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">年末年始に続きを読むなら、まず見終わった期を確認してください。第4期まで見た人は第四部「貴族院の自称図書委員I」の1冊から始められます。アニメで省かれた他者視点の短編やモノづくりの細部まで読みたい人は、第一部「兵士の娘I」から読み直すと、同じ場面でも受け取り方が変わります。</p>` : ''
  const konosubaGuideHtml = String(book.slug) === 'konosuba-1' ? `<h2 id="konosuba-reading-guide">年末年始はどこから読む？アニメ4期の前に重複を避ける買い方</h2><p style="line-height:1.9;font-size:15px;">『この素晴らしい世界に祝福を！』は、アニメ4期が2027年に放送予定です。放送月は2026年12月29日時点で未発表のため、年末年始に続きを読むなら、見終わった範囲から小説と漫画のどちらで進めるかを先に決めると、同じ話を二重に買わずに済みます。アニメ3期は原作小説6〜7巻、漫画では13巻までです。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">見た範囲・媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">次に読む場所</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ1期・2期</td><td style="border:1px solid #d9ddd3;padding:10px;">1期は小説1〜2巻、2期は3〜4巻が中心</td><td style="border:1px solid #d9ddd3;padding:10px;">映画「紅伝説」（小説5巻）を見てから3期へ。飛ばすと紅魔の里の出来事が分かりにくい</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ3期まで見た</td><td style="border:1px solid #d9ddd3;padding:10px;">小説6〜7巻、漫画13巻まで。3期は全11話で2024年に放送</td><td style="border:1px solid #d9ddd3;padding:10px;">続きだけなら小説8巻「アクシズ教団VSエリス教団」か、漫画14巻から</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">完結まで読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">原作小説は暁なつめ・イラスト三嶋くろねで全17巻完結。最終巻は2020年5月1日発売</td><td style="border:1px solid #d9ddd3;padding:10px;">小説8〜17巻の10冊で本編の結末まで読める</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">漫画で読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">漫画は渡真仁作画で23巻まで刊行中（23巻は2026年8月7日発売）。小説17巻完結とは巻数が違う</td><td style="border:1px solid #d9ddd3;padding:10px;">アニメ3期の続きは14巻から。ダクネス編を漫画で読み直すなら13巻から</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ4期を待つ</td><td style="border:1px solid #d9ddd3;padding:10px;">TVアニメ4期は2027年放送予定。放送月・話数・原作の何巻までかは未発表</td><td style="border:1px solid #d9ddd3;padding:10px;">待つ間に読むなら小説8巻から。4期の範囲は発表を待って確認する</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">注意したいのは「小説17巻で完結」と「漫画23巻まで刊行中」を混同することです。漫画は小説1巻分を1冊で描き切るわけではないため、同じ巻数でも内容は一致しません。2026年2月28日には書き下ろし短編集「よりみち4回目！」も発売されていますが、本編の続きではなく番外編として分けて考えてください。</p>` : ''
  const nogameGuideHtml = String(book.slug) === 'nogame-nolife-1' ? `<h2 id="nogame-reading-guide">年末年始はどこから読む？14巻とアニメ2期を待つ間の読み分け</h2><p style="line-height:1.9;font-size:15px;">『ノーゲーム・ノーライフ』は、小説13巻が2026年4月24日に発売されたばかりに見えても、大晦日の時点で次が決まっているわけではありません。14巻の発売日もアニメ2期も未発表です。年末年始に続きを読むなら、見終わった範囲と媒体を分けて、同じ話を二重に買わない入口を選んでください。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">見た範囲・媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">次に読む場所</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ1期だけ見た</td><td style="border:1px solid #d9ddd3;padding:10px;">2014年放送・全12話。原作小説1〜3巻が中心</td><td style="border:1px solid #d9ddd3;padding:10px;">小説4巻から。最終回の先取り場面を理由に7巻へ飛ばない</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">劇場版ゼロも見た</td><td style="border:1px solid #d9ddd3;padding:10px;">2017年公開。原作小説6巻の過去編で、6000年以上前の大戦</td><td style="border:1px solid #d9ddd3;padding:10px;">空と白の続きは小説4巻から。4〜5巻のあと、6巻を読むか7巻へ進む</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">小説の最新刊まで読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">本編13巻（2026年4月24日発売、946円）。12巻は2023年2月25日発売</td><td style="border:1px solid #d9ddd3;padding:10px;">アニメの続きなら4〜13巻の10冊。未完結のため、追いついたら14巻待ちになる</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">漫画で読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">第二章 東部連合編は単行本3巻（2024年12月23日発売）まで。小説2〜3巻の話</td><td style="border:1px solid #d9ddd3;padding:10px;">アニメ1期の続きにはならない。絵で東部連合戦を見返す用途に向く</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">14巻・アニメ2期を待つ</td><td style="border:1px solid #d9ddd3;padding:10px;">2026年12月31日時点で、どちらも発売日・放送時期は未発表</td><td style="border:1px solid #d9ddd3;padding:10px;">待つ間に読むなら小説4巻から。外伝「プラクティカルウォーゲーム」は本編の続きとして数えない</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">迷いやすいのは、劇場版ゼロが「6巻」だからといって、アニメ1期の次が7巻だと思ってしまうことです。4巻と5巻には吸血種と海棲種をめぐる未映像化のゲームがあり、ここを飛ばすと後の種族関係が分かりにくくなります。逆に、東部連合戦の細部まで読み直したい人は小説3巻から、最初から伏線を追いたい人は1巻からが向いています。</p>` : ''
  const yamihoriGuideHtml = String(book.slug) === '6671314160060' ? `<h2 id="yamihori-reading-guide">前編だけで終わる？完結編・分冊版と重ねない買い方</h2><p style="line-height:1.9;font-size:15px;">この作品で迷いやすいのは、題名の後半「戻ってきたら闇堕ちしていた」が前編の内容だと思ってしまうことです。前編・出会い編で描かれるのは、導師ナティと初心な若き領主サイラスが出会い、距離を縮めていくまでです。ナティが現代日本へ戻され、10年後のサイラスと再会する展開は完結・再会編側にあります。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">買うもの</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">内容</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">向いている読み方</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">前編・出会い編（880円・65ページ）</td><td style="border:1px solid #d9ddd3;padding:10px;">ナティがサイラスの導師になり、二人の距離が近づく出会いの話</td><td style="border:1px solid #d9ddd3;padding:10px;">まず作画と二人の関係が合うか、サンプルと合わせて確かめたい人</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">完結・再会編（880円）</td><td style="border:1px solid #d9ddd3;padding:10px;">現代日本へ戻されたナティと、10年後のサイラスとの再会</td><td style="border:1px solid #d9ddd3;padding:10px;">題名の闇堕ちと結末まで読み切りたい人。前編のあとに読む</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">分冊版</td><td style="border:1px solid #d9ddd3;padding:10px;">販売ページで前編・完結編と内容が重複すると案内</td><td style="border:1px solid #d9ddd3;padding:10px;">すでに持っている場合は重ね買いを避け、収録範囲を先に比べる</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">もう一つ確認したいのは形式です。販売ページでは同人誌作品として案内され、購入前のサンプル確認が勧められています。貴公子とのロマンスや、初心だった相手が10年後に変わっている対比を求める人には入口が分かりやすい一方、商業単行本の巻数感覚で「1巻だけ買えば完結する」と考えると物足りなさが残ります。Amazonで探す場合は<a href="https://www.amazon.co.jp/s?k=%E7%95%B0%E4%B8%96%E7%95%8C%E3%81%8B%E3%82%89%E6%88%BB%E3%81%A3%E3%81%A6%E3%81%8D%E3%81%9F%E3%82%89%E3%80%81%E7%A7%81%E3%82%92%E6%84%9B%E3%81%99%E3%82%8B%E8%B2%B4%E5%85%AC%E5%AD%90%E6%A7%98%E3%81%8C%E9%97%87%E5%A0%95%E3%81%A1%E3%81%97%E3%81%A6%E3%81%84%E3%81%BE%E3%81%97%E3%81%9F&amp;tag=mattan0290c-22" rel="sponsored nofollow noopener" target="_blank">作品名でAmazonを検索</a>し、対象か確認してから購入してください。読み放題で探す場合は<a href="/features/kindle-plus-isekai-reading/">Kindle Unlimitedで異世界作品を読む前に確認すること</a>もあわせてどうぞ。</p>` : ''
  const deepGuideHtml = (dg.synopsis || dg.recommend) ? `
    <h2>あらすじ深掘りとおすすめ理由</h2>
    ${dg.synopsis ? `<div class="first-story-box"><p style="margin:0;font-size:15px;line-height:1.9;">${escapeXml(dg.synopsis)}</p></div>` : ''}
    ${dg.recommend ? `<div class="review-box"><p style="margin:0;">${escapeXml(dg.recommend)}</p></div>` : ''}
    ${(dg.points && dg.points.length) ? `<div class="highlights-box"><ul style="padding-left:18px;margin:0;list-style:none;">${dg.points.map(pt => `<li style="margin-bottom:8px;line-height:1.7;"><strong>✦ ${escapeXml(pt)}</strong></li>`).join('')}</ul></div>` : ''}
  ` : ''

  const spiceGuideHtml = String(book.slug) === '4335924100320' ? `<h2 id="spice-reading-guide">1月13日のアニメ2期前に、どこから読む？5巻・17巻・25巻の読み分け</h2><p style="line-height:1.9;font-size:15px;">『狼と香辛料』は、2024年版アニメ第1期が原作小説1〜4巻までを描き、第2期が2027年1月13日から港町レノスの話へ進みます。元日の時点で放送まで12日あります。続きを先に読むか、放送を待つかを決める前に、2008年版との違いと、本編17巻・Spring Log・最新25巻の位置を分けてください。同じ話を二重に買わないための入口は次のとおりです。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">見た範囲・媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">次に読む場所</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">2024年版アニメ第1期を見た</td><td style="border:1px solid #d9ddd3;padding:10px;">全25幕で原作1〜4巻。最後はテレオ村の話</td><td style="border:1px solid #d9ddd3;padding:10px;">小説5巻『狼と香辛料V』から。船旅まで読むなら6巻も</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">2008年版アニメを見た</td><td style="border:1px solid #d9ddd3;padding:10px;">原作1〜3巻と5巻。4巻は描かれていない</td><td style="border:1px solid #d9ddd3;padding:10px;">2024年版第20〜25幕で4巻を見てから、第2期の5巻へ</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ2期を待つ</td><td style="border:1px solid #d9ddd3;padding:10px;">2027年1月13日から放送予定。話数と終了巻は未発表</td><td style="border:1px solid #d9ddd3;padding:10px;">待つ間に読むなら5巻。公式あらすじの船旅は6巻にあたる</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">本編の結末まで読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">旅の本編は17巻まで。既刊は25巻</td><td style="border:1px solid #d9ddd3;padding:10px;">アニメの続きなら5〜17巻。18巻からはSpring Log</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">最新25巻が気になる</td><td style="border:1px solid #d9ddd3;padding:10px;">25巻『Spring LogVIII』は2026年10月9日発売、924円。旧友ノーラとの再会が主軸</td><td style="border:1px solid #d9ddd3;padding:10px;">先に本編、特にノーラ登場の2巻を読むと関係を追いやすい</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">迷いやすいのは、最新25巻とアニメの続きを同じ入口だと思ってしまうことです。25巻は湯屋を営む二人のその後を描くSpring Logの8冊目で、アニメ第2期の原作5巻よりずっと先の物語です。放送前に先読みするなら5巻、シリーズ全体を進めるなら17巻まで、再会の話を味わうなら本編を読んだあとに25巻、という分け方が合います。漫画は全16巻完結ですが巻数の対応が小説と一致しないため、第2期の順番を追う入口には小説5巻が向いています。</p>` : ''
  const shadowGuideHtml = String(book.slug) === '4390000021594' ? `<h2 id="shadow-reading-guide">1月4日の再放送から入る人へ、劇場版5月までに読む場所</h2><p style="line-height:1.9;font-size:15px;">『陰の実力者になりたくて！』は、TVアニメ全32話の再放送が2027年1月4日から毎週2話ずつ始まり、劇場版『残響編』が5月に公開されます。再放送で第2期まで見直す人と、先に原作で続きを読む人では入口が違います。小説は既刊7巻、漫画は19巻まで出ているため、巻数の数字だけで比べると到達点を間違えます。</p><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.7;"><thead><tr><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">見た範囲・媒体</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">到達点</th><th style="border:1px solid #d9ddd3;padding:10px;text-align:left;background:#f4f6f2;">次に読む場所</th></tr></thead><tbody><tr><td style="border:1px solid #d9ddd3;padding:10px;">2027年1月の再放送を見る</td><td style="border:1px solid #d9ddd3;padding:10px;">TOKYO MXは1月4日から毎週月曜20時57分、BS日テレは1月6日から毎週水曜24時30分。全32話を毎週2話ずつ</td><td style="border:1px solid #d9ddd3;padding:10px;">第1期20話から順に。2nd seasonはTOKYO MXで3月15日から</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">アニメ第2期を見た</td><td style="border:1px solid #d9ddd3;padding:10px;">第1期は小説1〜2巻、第2期は小説3巻と4巻前半まで</td><td style="border:1px solid #d9ddd3;padding:10px;">小説4巻後半から。内心の描写まで読むなら4巻の最初から</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">漫画で続きを読みたい</td><td style="border:1px solid #d9ddd3;padding:10px;">漫画11巻の途中、第43話付近が第2期最終話の直後。最新は19巻（2026年11月25日発売）</td><td style="border:1px solid #d9ddd3;padding:10px;">絵で追うなら漫画11巻から。19巻は小説7巻と同じ到達点ではない</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">小説の最新刊が気になる</td><td style="border:1px solid #d9ddd3;padding:10px;">既刊7巻、最新7巻は2026年4月1日発売。エルフの国の王位継承戦が舞台</td><td style="border:1px solid #d9ddd3;padding:10px;">アニメの続きなら4巻後半から順に。7巻はその先</td></tr><tr><td style="border:1px solid #d9ddd3;padding:10px;">劇場版『残響編』を待つ</td><td style="border:1px solid #d9ddd3;padding:10px;">2027年5月全国公開。舞台はシドの転生前の日本、原作の何巻まで描くかは未発表</td><td style="border:1px solid #d9ddd3;padding:10px;">待つ間に読むなら小説4巻後半。TVアニメ第3期は未発表</td></tr></tbody></table></div><p style="line-height:1.9;font-size:15px;">迷いやすいのは、漫画19巻と小説7巻の数字の差です。漫画は小説より細かく巻が分かれているため、19巻まで出ていても小説の先まで進んでいるわけではありません。再放送に合わせて見直すなら第1期から、劇場版の前に先の物語を知りたいなら小説4巻後半から、絵で場面を追いたいなら漫画11巻から、という分け方が合います。</p>` : ''
  const beginnerGuideCta = `
    <div style="background:#fcf9f2; border:1px solid #ebd9b5; border-left:5px solid #bf0000; border-radius:8px; padding:20px; margin:28px 0; box-shadow:0 2px 10px rgba(0,0,0,0.03);">
      <div style="display:flex; align-items:center; gap:8px; font-weight:bold; font-size:15px; color:#17221f; margin-bottom:6px;">
        <span style="background:#bf0000; color:#fff; font-size:11px; padding:2px 8px; border-radius:4px;">電子書籍が初めての方へ</span>
        <span>楽天Koboで安心して電子書籍を始めるには？</span>
      </div>
      <p style="font-size:13.5px; color:#4a574e; line-height:1.75; margin:0 0 12px;">
        「スマホやPCでも読める？」「試し読みに会員登録は必要？」「ポイント還元ってお得？」など、電子書籍の買い方やメリットを分かりやすく解説した完全ガイドをご用意しています。
      </p>
      <a href="/features/rakuten-kobo-beginner-guide/" style="display:inline-flex; align-items:center; gap:6px; background:#17221f; color:#fff; padding:8px 16px; border-radius:5px; font-size:13px; font-weight:bold; text-decoration:none;">
        <span>楽天Kobo初心者向け購入・試し読みガイドを見る ➔</span>
      </a>
    </div>
  `

  const html = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeXml(title)}</title><meta name="description" content="${escapeXml(metaDescription)}"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="canonical" href="${siteUrl}/works/${book.slug}/"><meta property="og:title" content="${escapeXml(title)}"><meta property="og:description" content="${escapeXml(book.description)}"><meta property="og:image" content="${escapeXml(book.cover)}"><script type="application/ld+json">${jsonLd}</script><script type="application/ld+json">${breadcrumbLd}</script><script type="application/ld+json">${volumeListLd}</script><script type="application/ld+json">${faqLd}</script><style>${commonStyle}.cover-main{width:200px;height:280px;object-fit:cover;float:right;margin:0 0 24px 36px;border-radius:6px;box-shadow:0 6px 16px rgba(0,0,0,0.12)}h2{font-family:serif;margin-top:46px;border-left:4px solid #d6a24a;padding-left:12px;font-size:22px}.cta{display:inline-block;background:#17221f;color:#fff;padding:14px 26px;border-radius:6px;font-weight:bold;margin-top:16px;text-decoration:none;box-shadow:0 4px 12px rgba(0,0,0,0.15)}.cta:hover{background:#d6a24a;color:#17221f;text-decoration:none}.pub-status-box{background:#17221f;color:#fff;padding:24px;border-radius:8px;margin:24px 0;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px}.pub-status-main h3{margin:0;font-size:18px;color:#d6a24a}.pub-status-main p{margin:6px 0 0;font-size:14px;color:#cfd8d3}.vol-shelf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:16px;margin:24px 0}.vol-card{background:#fff;border:1px solid #e1e6de;border-radius:8px;padding:12px;display:flex;flex-direction:column;align-items:center;text-align:center;transition:transform 0.2s,box-shadow 0.2s}.vol-card:hover{transform:translateY(-4px);box-shadow:0 6px 16px rgba(0,0,0,0.08);border-color:#d6a24a}.vol-cover-wrap{position:relative;width:100%;height:170px;margin-bottom:8px}.vol-cover-wrap img{width:100%;height:100%;object-fit:cover;border-radius:4px}.vol-name{font-size:12px;font-weight:bold;color:#17221f;line-height:1.3;margin-bottom:4px;height:32px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.vol-date{font-size:10px;color:#5f6c62;margin-bottom:8px}.vol-buy-btn{font-size:11px;background:#17221f;color:#fff;padding:6px 10px;border-radius:4px;font-weight:bold;width:100%;text-decoration:none;display:block}.vol-buy-btn:hover{background:#d6a24a;color:#17221f;text-decoration:none}.ai-summary{background:#f9fbf9;border:1px solid #e1e6de;padding:16px;border-radius:6px;margin:16px 0;font-size:13px;color:#3d4841;line-height:1.6}.first-story-box{background:#f0f4f1;padding:24px;border-radius:8px;border:1px solid #c8d4c5;margin:24px 0;line-height:1.9;color:#233028}.highlights-box{background:#fff;padding:24px;border-radius:8px;border:1px solid #d9ddd3;margin:24px 0}.review-box{background:#f9f8f3;padding:24px;border-radius:8px;border-left:4px solid #17221f;margin:24px 0;line-height:1.9;color:#2c3831}.related-list{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin-top:16px}.related-card-item{background:#f4f6f2;padding:12px 16px;border-radius:8px;border:1px solid #e1e6de;display:flex;align-items:center;justify-content:space-between;transition:transform 0.2s,box-shadow 0.2s}.related-card-item:hover{transform:translateY(-2px);box-shadow:0 4px 12px rgba(0,0,0,0.06);background:#ffffff}.related-info{display:flex;align-items:center;gap:12px}.related-thumb{width:46px;height:64px;object-fit:cover;border-radius:4px}.related-title{font-weight:bold;font-size:14px;color:#17221f;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}.related-meta{font-size:11px;color:#5f6c62;margin-top:2px}.related-btn{font-size:12px;background:#17221f;color:#fff;padding:5px 10px;border-radius:4px;font-weight:bold;white-space:nowrap}.related-btn:hover{background:#d6a24a;color:#17221f;text-decoration:none}.compare-nav-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;margin-top:16px}.compare-nav-card{background:#fff;padding:16px;border-radius:8px;border:1px solid #e1e6de;display:flex;flex-direction:column;gap:12px}.compare-thumbs{display:flex;align-items:center;justify-content:center;gap:12px;background:#f4f6f2;padding:10px;border-radius:6px}.compare-thumbs img{width:50px;height:70px;object-fit:cover;border-radius:4px;box-shadow:0 2px 6px rgba(0,0,0,0.1)}.vs-badge{font-size:12px;font-weight:bold;color:#d6a24a;background:#17221f;padding:3px 7px;border-radius:50%}.compare-card-title{font-size:13px;font-weight:bold;color:#17221f;line-height:1.4}.compare-card-title small{color:#5f6c62;font-weight:normal}.compare-card-btn{display:block;text-align:center;background:#17221f;color:#fff;padding:8px 12px;border-radius:5px;font-size:12px;font-weight:bold;margin-top:auto;text-decoration:none}.compare-card-btn:hover{background:#d6a24a;color:#17221f;text-decoration:none}.tags a{display:inline-block;background:#e2e8de;padding:6px 12px;margin:4px 4px 4px 0;border-radius:4px;font-size:13px;text-decoration:none}@media(max-width:600px){.cover-main{width:130px;height:180px;margin-left:16px}.vol-shelf-grid{grid-template-columns:repeat(2,1fr);gap:10px}.work-detail-main{display:flex;flex-direction:column}.wd-vols{order:3 !important;margin-top:32px}.wd-rest{order:2 !important}}</style>${commonGaHead}</head><body><div data-nosnippet>${renderHeader('/works/')}</div><main class="work-detail-main" itemscope itemtype="https://schema.org/Book"><article><section class="wd-top" aria-label="作品基本情報" style="order:1"><nav class="crumb" aria-label="Breadcrumb"><a href="/">トップ</a>　/　<a href="/works/">作品一覧</a>　/　<span aria-current="page">${escapeXml(book.title)}</span></nav><img class="cover-main" src="${escapeXml(book.cover)}" alt="${escapeXml(book.title)}の表紙" fetchpriority="high" decoding="async" width="200" height="280"><div class="eyebrow">WORK GUIDE & REVIEW</div><h1 itemprop="name">${escapeXml(book.title)}</h1><p>作者：<a href="/authors/${slugify(book.author)}/"><span itemprop="author">${escapeXml(book.author)}</span></a>　｜　<span itemprop="genre">${escapeXml(book.genre || '異世界・ファンタジー')}</span>　｜　最新発売日：${escapeXml(book.salesDate)}</p><div class="ai-summary"><strong>💡 3分でわかる！作品のあらすじ・見どころ要約</strong><ul style="margin:4px 0 0;padding-left:20px;">${geoSummary}</ul></div><p style="font-size:16px;line-height:1.9;color:#3d4841;" itemprop="description">${escapeXml(book.aiIntro || book.description)}</p><p style="font-size:12px;color:#5f6c62;margin:16px 0 0">【PR】 本ページには広告リンクが含まれます。</p><a class="cta" href="${escapeXml(book.affiliateUrl)}" rel="sponsored nofollow noopener" target="_blank">【無料試し読みあり】1巻を楽天Koboで購入 ↗</a><div class="pub-status-box" data-nosnippet><div class="pub-status-main"><h3>📢 最新刊・次巻の出版予定日ステータス</h3><p>掲載巻の発売日：<b>${escapeXml(book.salesDate || '配信中')}</b> / 続刊予定は販売ページの最新情報を確認してください</p></div><a style="background:#d6a24a;color:#17221f;padding:10px 18px;border-radius:4px;font-weight:bold;text-decoration:none;font-size:13px;" href="${escapeXml(book.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener">最新刊の予約・購入 ↗</a></div></section><section class="wd-vols" aria-label="全巻コレクション" style="order:2"><h2>📖 全巻・外伝単行本コレクション（タップで各巻の無料試し読みへ）</h2><p style="font-size:14px;color:var(--text-muted);">第1巻から最新刊、外伝・SS短編集までの表紙コレクションです。画像やボタンをタップすると各巻の楽天Kobo電子書籍ページへ移動します。</p><div class="vol-shelf-grid">${volumeCards}</div>${splitVolumeSection}</section><section class="wd-rest" aria-label="作品詳細・あらすじ" style="order:3">${book.animeAdaptation ? `<h2>📺 アニメ化・メディア化展開データ</h2><div style="background:#fff;padding:20px;border-radius:8px;border:1px solid #d9ddd3;margin:16px 0;"><p style="margin:0;font-size:14px;line-height:1.8;">・<b>メディア化</b>：${escapeXml(book.animeAdaptation)}${book.illustStyle ? `<br>・<b>イラスト</b>：${escapeXml(book.illustStyle)}` : ''}</p></div>` : `<h2>📚 書誌情報</h2><div style="background:#fff;padding:20px;border-radius:8px;border:1px solid #d9ddd3;margin:16px 0;"><p style="margin:0;font-size:14px;line-height:1.8;">・<b>作者</b>：${escapeXml(book.author)}<br>・<b>ジャンル</b>：${escapeXml(book.genre || '異世界・ファンタジー')}<br>・<b>掲載巻の発売日</b>：${escapeXml(book.salesDate || '配信中')}</p></div>`}${highlightsList ? `<h2>✦ ここが面白い！作品の3つの魅力</h2><div class="highlights-box"><ul style="padding-left:18px;margin:0;list-style:none;">${highlightsList}</ul></div>` : ''}${book.firstVolumeStory ? `<h2>📖 第1話からの基本ストーリー・なろう系世界観の流れ</h2><div class="first-story-box"><p style="margin:0;font-size:15px;line-height:1.9;">${escapeXml(book.firstVolumeStory)}</p></div>` : ''}<h2>💡 ${escapeXml(book.title)} のあらすじ・見どころ概要</h2><p style="line-height:1.9;font-size:15px;">${escapeXml(book.description)}</p>${book.review ? `<h2>📝 作品の考察・深掘り解説レビュー</h2><div class="review-box"><p style="margin:0;">${escapeXml(book.review)}</p></div>` : ''}${deepGuideHtml}${readingGuideHtml}${rezeroGuideHtml}${tateGuideHtml}${honzukiGuideHtml}${konosubaGuideHtml}${nogameGuideHtml}${yamihoriGuideHtml}${spiceGuideHtml}${shadowGuideHtml}${beginnerGuideCta}${viveeFunnelHtml}<h2>❓ よくある質問（FAQ）</h2><div style="background:#fff; padding:20px; border-radius:8px; border:1px solid #e1e6de; margin:20px 0;">${faqHtml}</div><h2>🎯 こんな読者・気分におすすめ（なろう系・異世界ファン向け）</h2><ul style="line-height:1.9;padding-left:20px;">${readers}</ul><h2>🏷️ 関連テーマ・タグ（類似作品検索）</h2><div class="tags">${tags}</div></section></article><aside class="wd-bottom" aria-label="関連・比較作品" style="order:4" data-nosnippet><h2>📚 似ている作品・関連おすすめ漫画・ラノベ</h2><ul class="related-list">${relatedCards || '<li>関連作品を準備中です。</li>'}</ul><h2>⚔️ あわせて読みたい関連作品</h2><div class="compare-nav-grid">${compareCards || '<a href="/compare/">比較ページ一覧を見る</a>'}</div></aside></main><div data-nosnippet>${renderFooter()}</div></body></html>`
  await fs.writeFile(path.join(workDir, 'index.html'), html)
}

async function writeCategoryPages(books, tagEntries, authorEntries, seriesEntries) {
  const write = async (dir, html) => {
    await fs.mkdir(path.join(root, 'public', dir), { recursive: true })
    await fs.writeFile(path.join(root, 'public', dir, 'index.html'), html)
  }

  const uniqueBooks = getUniqueSeriesBooks(books)

  // 1. 作品を探す (/works/)
  const worksCards = uniqueBooks.map(renderBookCard).join('')
  const worksHtml = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>異世界作品を探す（全${uniqueBooks.length}作品）｜異世界コンパス</title><meta name="description" content="異世界漫画・なろう系ライトノベルの作品一覧。各作品のあらすじ、作者、タグ、試し読みと最新刊情報をまとめて探せます。"><link rel="canonical" href="${siteUrl}/works/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${commonStyle}</style>${commonGaHead}</head><body>${renderHeader('/works/')}<main><div class="crumb"><a href="/">トップ</a>　/　全作品一覧</div><div class="eyebrow">WORK DIRECTORY</div><h1>全異世界作品（${uniqueBooks.length}作品）</h1><p class="lead">楽天Koboで配信中の注目の異世界漫画・ライトノベル作品一覧です。気になる作品の表紙やタグから作品を探せます。</p><div class="book-cards-grid">${worksCards}</div></main>${renderFooter()}</body></html>`
  await write('works', worksHtml)

  // 1b. ランキング (/rankings/) - 新着順の注目作品30選 + 人気作品ピックアップ
  const rankingBooks = [...uniqueBooks].sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''))).slice(0, 30)
  const rankingCards = rankingBooks.map((book, i) => `<div class="book-card"><a href="/works/${book.slug}/" style="display:block;text-decoration:none"><div class="cover-wrap"><img src="${escapeXml(book.cover)}" alt="${escapeXml(book.title)}の表紙" loading="lazy"></div><div class="info"><div class="title">${i + 1}位 ${escapeXml(book.title)}</div><div class="author">${escapeXml(book.author)}</div><div class="date">${escapeXml(book.salesDate || '')}</div></div></a><a href="${escapeXml(book.affiliateUrl)}" rel="sponsored nofollow noopener" target="_blank" style="display:block;text-align:center;padding:10px;font-weight:bold;">楽天Koboで試し読み ↗</a></div>`).join('')
  const prioritySlugs = ['tensei-shita-aniue-30', 'shinitagari-no-oujo', '4988601550993', '8916131887423', 'seed-houro-meshi', '6474824019059', '5190000879186', 'mob-na-ore-no-gyakuten-jinsei', '4310000912968', '7275000946591', '6671313919110', '8910131458152', '8924000933991', 'konosuba-1', '4333912900320']
  const priorityCards = prioritySlugs
    .map(s => books.find(b => String(b.slug) === s))
    .filter(Boolean)
    .map(book => `<div class="book-card"><a href="/works/${book.slug}/" style="display:block;text-decoration:none"><div class="cover-wrap"><img src="${escapeXml(book.cover)}" alt="${escapeXml(book.title)}の表紙" loading="lazy"></div><div class="info"><div class="title">${escapeXml(book.title)}</div><div class="author">${escapeXml(book.author)}</div><div class="date">${escapeXml(book.salesDate || '')}</div></div></a><a href="${escapeXml(book.affiliateUrl)}" rel="sponsored nofollow noopener" target="_blank" style="display:block;text-align:center;padding:10px;font-weight:bold;">楽天Koboで試し読み ↗</a></div>`)
    .join('')
  const rankingsHtml = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>異世界漫画・ラノベ ランキング｜新着・注目作品30選｜異世界コンパス</title><meta name="description" content="異世界転生・なろう系の漫画とライトノベルの新着・注目作品ランキング30選。各作品のあらすじ、試し読み、最新刊情報を紹介します。"><link rel="canonical" href="${siteUrl}/rankings/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${commonStyle}</style>${commonGaHead}</head><body>${renderHeader('/rankings/')}<main><div class="crumb"><a href="/">トップ</a>　/　ランキング</div><div class="eyebrow">RANKING</div><h1>異世界漫画・ラノベ ランキング（新着・注目30選）</h1><p class="lead">最近追加された注目作品を新着順に紹介します。気になる作品は詳細ページで試し読みと最新刊情報を確認できます。</p><div class="book-cards-grid">${rankingCards}</div>${priorityCards ? `<h2 style="margin-top:48px;">🔥 検索で人気の注目作品ピックアップ</h2><div class="book-cards-grid">${priorityCards}</div>` : ''}<h2 style="margin-top:48px;">ランキングの見方と作品の選び方</h2><p style="line-height:1.9;">上段は最近追加された作品の新着順、下段は検索で多く読まれている注目作品です。気分で選ぶなら、悪役令嬢・ざまぁ系は<a href="/features/villainess-reincarnation-10/">悪役令嬢特集</a>、のんびり読みたい日は<a href="/features/slowlife-10/">スローライフ特集</a>、主人公の成り上がりを追いたい場合は<a href="/features/banished-underdog-10/">追放・成り上がり特集</a>から入ると外しにくくなります。</p><h2>よくある質問（FAQ）</h2><h3>Q. このランキングは何を基準にしていますか。</h3><p>新着順の注目30選と、検索で読まれている作品のピックアップで構成しています。売上ランキングではありません。</p><h3>Q. 試し読みはどこでできますか。</h3><p>各作品ページから楽天Koboの販売ページへ進めます。試し読みの対象巻と期間は販売ページの表示が最新です。</p><h3>Q. 最新刊の発売日はどこで確認できますか。</h3><p>作品ページの書誌情報に掲載巻の発売日を表示しています。続刊予定は出版社・販売ページの発表を確認してください。</p><p style="margin-top:32px;"><a href="/works/">全作品一覧を見る</a>　<a href="/features/">おすすめ特集を見る</a>　<a href="/new/">新刊一覧を見る</a></p></main>${renderFooter()}</body></html>`
  await write('rankings', rankingsHtml)

  // 2. 新刊一覧 (/new/)
  const now = new Date()

  const sortedByDate = [...uniqueBooks].sort((a, b) => {
    const dA = releaseDateOf(a.salesDate) || new Date(0)
    const dB = releaseDateOf(b.salesDate) || new Date(0)
    return dB - dA
  })

  const upcomingBooks = []
  const recentBooks = []

  for (const b of sortedByDate) {
    const date = releaseDateOf(b.salesDate)
    if (date && date > now) {
      upcomingBooks.push(b)
    } else {
      if (recentBooks.length < 30) {
        recentBooks.push(b)
      }
    }
  }

  const renderUpcomingCard = (book) => `
    <div class="book-card" style="border-color:#d6a24a; box-shadow:0 4px 12px rgba(214,162,74,0.15);">
      <a href="/works/${book.slug}/" style="display:block; text-decoration:none;">
        <div class="cover-wrap">
          <img src="${escapeXml(book.cover)}" alt="${escapeXml(book.title)}の表紙" loading="lazy">
        </div>
        <div class="info">
          <div class="title">${escapeXml(book.title)}</div>
          <div class="author">${escapeXml(book.author)}</div>
          <div class="date" style="color:#d6a24a; font-weight:bold; margin-top:4px;">${escapeXml(book.salesDate)} 発売予定</div>
          <p style="font-size:11px; margin-top:8px; line-height:1.5; color:#5f6c62;">「${escapeXml(book.seriesName || book.title)}」の最新刊は <b>${escapeXml(book.salesDate)}</b> に発売予定です。</p>
        </div>
      </a>
      <a class="card-btn" href="${escapeXml(book.affiliateUrl)}" rel="sponsored nofollow noopener" target="_blank">楽天Koboで試し読み ↗</a>
    </div>
  `

  const upcomingHtml = upcomingBooks.length > 0 
    ? `<h2 style="margin-top:0;">📢 新刊発売予定！最新巻の予約・発売日情報</h2><div class="book-cards-grid">${upcomingBooks.map(renderUpcomingCard).join('')}</div>`
    : ''
    
  const recentHtml = `<h2 style="margin-top:32px;">📚 発売済み作品一覧</h2><div class="book-cards-grid">${recentBooks.map(renderBookCard).join('')}</div>`

  const newHtml = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>異世界作品の新刊・最新ラインナップ｜異世界コンパス</title><meta name="description" content="異世界漫画・ライトノベルの新刊と最新発売作品の一覧。発売日順に並べ、各作品のあらすじと試し読み先へ案内します。"><link rel="canonical" href="${siteUrl}/new/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${commonStyle}</style>${commonGaHead}</head><body>${renderHeader('/new/')}<main><div class="crumb"><a href="/">トップ</a>　/　新刊一覧</div><div class="eyebrow">NEW RELEASES</div><h1>新刊・最新追加作品</h1><p class="lead">新着・発売日順に並んだ異世界作品の一覧です。最新の巻数や新刊情報をいち早くチェックできます。</p>${upcomingHtml}${recentHtml}</main>${renderFooter()}</body></html>`
  await write('new', newHtml)

  // 3. タグ一覧インデックス (/tags/)
  const tagCards = tagEntries.map(tag => {
    const matching = uniqueBooks.filter(b => (b.tags || []).includes(tag))
    const previewList = matching.slice(0, 3).map(b => `<li>・ ${escapeXml(b.title)}</li>`).join('')
    return `
      <div class="cat-card">
        <h3><a href="/tags/${slugify(tag)}/">#${escapeXml(tag)}</a><span class="cat-count">${matching.length}作品</span></h3>
        <ul class="cat-books">${previewList}</ul>
      </div>
    `
  }).join('')
  const tagsHtml = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>タグから異世界作品を探す（全${tagEntries.length}タグ）｜異世界コンパス</title><meta name="description" content="追放、悪役令嬢、スローライフ、転生、ざまぁなどテーマ別タグから異世界作品を探せる一覧です。気分に合う作品のあらすじと試し読みへ案内します。"><link rel="canonical" href="${siteUrl}/tags/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${commonStyle}</style>${commonGaHead}</head><body>${renderHeader('/tags/')}<main><div class="crumb"><a href="/">トップ</a>　/　タグ一覧</div><div class="eyebrow">TAG INDEX</div><h1>タグから作品を探す（${tagEntries.length}テーマ）</h1><p class="lead">テーマや設定、世界観のタグから作品を探せます。あなたの今の気分にぴったりのカテゴリーを選んでください。</p><div class="category-grid">${tagCards}</div></main>${renderFooter()}</body></html>`
  await write('tags', tagsHtml)

  // 4. 作者一覧インデックス (/authors/)
  const authorCards = authorEntries.map(author => {
    const matching = uniqueBooks.filter(b => b.author === author)
    const previewList = matching.map(b => `<li>・ ${escapeXml(b.title)}</li>`).join('')
    return `
      <div class="cat-card">
        <h3><a href="/authors/${slugify(author)}/">${escapeXml(author)}</a><span class="cat-count">${matching.length}作品</span></h3>
        <ul class="cat-books">${previewList}</ul>
      </div>
    `
  }).join('')
  const authorsHtml = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>作者一覧｜異世界コンパス</title><meta name="description" content="異世界漫画・ライトノベルの作者一覧。作者ごとに掲載作品、あらすじ、最新刊と試し読み情報をまとめて確認できます。"><link rel="canonical" href="${siteUrl}/authors/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${commonStyle}</style>${commonGaHead}</head><body>${renderHeader('/authors/')}<main><div class="crumb"><a href="/">トップ</a>　/　作者一覧</div><div class="eyebrow">AUTHOR DIRECTORY</div><h1>作者から作品を探す</h1><p class="lead">人気作家・イラストレーターごとに手掛ける作品をまとめて探せます。</p><div class="category-grid">${authorCards}</div></main>${renderFooter()}</body></html>`
  await write('authors', authorsHtml)

  // 5. シリーズ一覧インデックス (/series/)
  const seriesCards = seriesEntries.map(series => {
    const matching = uniqueBooks.filter(b => b.seriesName === series)
    const previewList = matching.map(b => `<li>・ ${escapeXml(b.title)}</li>`).join('')
    return `
      <div class="cat-card">
        <h3><a href="/series/${slugify(series)}/">${escapeXml(series)}</a><span class="cat-count">${matching.length}作品</span></h3>
        <ul class="cat-books">${previewList}</ul>
      </div>
    `
  }).join('')
  const seriesHtml = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>シリーズ一覧｜異世界コンパス</title><meta name="description" content="異世界作品をシリーズ単位で探せる一覧です。シリーズごとの掲載巻、あらすじ、最新刊と試し読み情報を確認できます。"><link rel="canonical" href="${siteUrl}/series/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${commonStyle}</style>${commonGaHead}</head><body>${renderHeader('/series/')}<main><div class="crumb"><a href="/">トップ</a>　/　シリーズ一覧</div><div class="eyebrow">SERIES DIRECTORY</div><h1>シリーズから作品を探す</h1><p class="lead">人気シリーズの最新刊や関連巻数をシリーズごとに確認できます。</p><div class="category-grid">${seriesCards}</div></main>${renderFooter()}</body></html>`
  await write('series', seriesHtml)

  // 6. 各タグ別個別ページ (/tags/[slug]/) - リッチ魔改造
  for (const tag of tagEntries) {
    const filteredBooks = books.filter(book => (book.tags || []).includes(tag))
    const cards = filteredBooks.map(renderBookCard).join('')
    
    // タグごとの動的リッチ解説文
    const bookTitles = filteredBooks.map(b => `『${b.title}』`).slice(0, 3).join('や')
    const tagOverview = `異世界作品における「#${escapeXml(tag)}」は、多くのファンを魅了し続ける大人気テーマの一つです。本作群（${bookTitles}など）では、定番のファンタジー設定に独自のツイストや心地よいカタルシス、魅力的なキャラクター造形が融合しており、読者を一瞬で非日常の世界へと引き込みます。`
    
    const tagFaqLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": [
        {
          "@type": "Question",
          "name": `「#${escapeXml(tag)}」テーマの異世界作品の魅力とは？`,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": `「#${escapeXml(tag)}」作品は、日常のストレスを解消する爽快な展開や、奥深い世界観構築、共感を呼ぶ主人公の成長ドラマが特徴です。特に${bookTitles}などの代表作では、読者を飽きさせないスピーディーな展開が絶大な支持を集めています。`
          }
        },
        {
          "@type": "Question",
          "name": `「#${escapeXml(tag)}」の作品は電子書籍で読める？`,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": `はい、当メディアで紹介している作品は全作品が楽天Koboなどの主要電子書籍ストアで配信されており、無料試し読みやお得なキャンペーンを利用して今すぐ読み始めることができます。`
          }
        }
      ]
    })

    const html = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>#${escapeXml(tag)}の異世界おすすめ漫画・ラノベ（${filteredBooks.length}選）徹底解説｜異世界コンパス</title><meta name="description" content="#${escapeXml(tag)}に関する異世界漫画・ライトノベル特集。${bookTitles}など見逃せないおすすめ名作の見どころ・あらすじ・試し読み情報を徹底ナビゲート！"><link rel="canonical" href="${siteUrl}/tags/${slugify(tag)}/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><script type="application/ld+json">${tagFaqLd}</script><style>${commonStyle}
      .tag-guide-box { background: #fff; border: 1px solid var(--border-color); border-radius: 8px; padding: 24px; margin-bottom: 32px; box-shadow: 0 2px 8px rgba(0,0,0,0.03); }
      .tag-guide-box h2 { font-size: 18px; color: #17221f; margin: 0 0 12px; border-left: 4px solid #d6a24a; padding-left: 10px; }
      .tag-guide-box p { font-size: 15px; color: #36443c; line-height: 1.85; margin: 0 0 16px; }
      .tag-faq-section { background: #fdfefd; border: 1px solid #e1e7de; border-radius: 8px; padding: 24px; margin-top: 40px; }
      .tag-faq-item { margin-bottom: 18px; }
      .tag-faq-item h3 { font-size: 15px; font-weight: bold; color: #17221f; margin: 0 0 6px; display: flex; align-items: center; gap: 6px; }
      .tag-faq-item p { font-size: 14px; color: #44544a; margin: 0; line-height: 1.7; }
    </style>${commonGaHead}</head><body>${renderHeader('/tags/')}<main><div class="crumb"><a href="/">トップ</a>　/　<a href="/tags/">タグ一覧</a>　/　#${escapeXml(tag)}</div><div class="eyebrow">TAG EXPLORER & GUIDE</div><h1>#${escapeXml(tag)} の異世界おすすめ作品・徹底解説</h1><div class="tag-guide-box"><h2>💡 「#${escapeXml(tag)}」の魅力と読書ガイド</h2><p>${tagOverview}</p><p>本ページでは、このテーマを語る上で絶対に外せない注目作品を厳選してご紹介します。各作品の詳細レビューや無料試し読みリンクも完備していますので、あなたの今の気分にぴったりな異世界を見つけてください。</p></div><h2>📚 該当する厳選作品一覧（${filteredBooks.length}件）</h2><div class="book-cards-grid">${cards}</div><section class="tag-faq-section"><h2>❓ #${escapeXml(tag)} に関するよくある質問（FAQ）</h2><div class="tag-faq-item"><h3>Q. 「#${escapeXml(tag)}」作品の最大の魅力は？</h3><p>当サイトでは「#${escapeXml(tag)}」に${filteredBooks.length}作品を掲載しています。代表作は${bookTitles}で、各作品ページにあらすじと試し読み先をまとめています。</p></div><div class="tag-faq-item"><h3>Q. 初心者はどの作品から読むべき？</h3><p>一覧の作品ページで「こんな読者・気分におすすめ」の項目を見比べ、自分の読みたい気分に近い作品から試し読みするのが確実です。</p></div></section></main>${renderFooter()}</body></html>`
    await write(`tags/${slugify(tag)}`, html)
  }

  // 7. 各作者別個別ページ (/authors/[slug]/) - リッチ魔改造
  for (const author of authorEntries) {
    const filteredBooks = books.filter(book => book.author === author)
    const cards = filteredBooks.map(renderBookCard).join('')
    const bookTitles = filteredBooks.map(b => `『${b.title}』`).join('や')

    const authorFaqLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": [
        {
          "@type": "Question",
          "name": `${escapeXml(author)}先生の作品の特徴・作風は？`,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": `${escapeXml(author)}先生は、魅力的なキャラクター描写とテンポの良いストーリー展開で読者を惹きつける実力派作家です。代表作${bookTitles}では、独自の世界観と心理描写が絶賛されています。`
          }
        },
        {
          "@type": "Question",
          "name": `${escapeXml(author)}先生の作品はどこで試し読みできる？`,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": `全作品が楽天Koboなどの電子書籍ストアで配信されており、各巻の冒頭を無料試し読みできます。`
          }
        }
      ]
    })

    const html = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${escapeXml(author)}の作品一覧・おすすめ名作レビュー｜異世界コンパス</title><meta name="description" content="人気作家・${escapeXml(author)}先生の手掛ける異世界作品一覧。${bookTitles}の見どころ、最新刊の発売情報、あらすじ、無料試し読み情報を網羅！"><link rel="canonical" href="${siteUrl}/authors/${slugify(author)}/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><script type="application/ld+json">${authorFaqLd}</script><style>${commonStyle}
      .author-profile-card { background: #fff; border: 1px solid var(--border-color); border-radius: 8px; padding: 24px; margin-bottom: 32px; box-shadow: 0 2px 8px rgba(0,0,0,0.03); }
      .author-profile-card h2 { font-size: 18px; color: #17221f; margin: 0 0 12px; border-left: 4px solid #d6a24a; padding-left: 10px; }
      .author-profile-card p { font-size: 15px; color: #36443c; line-height: 1.85; margin: 0 0 16px; }
      .author-faq-section { background: #fdfefd; border: 1px solid #e1e7de; border-radius: 8px; padding: 24px; margin-top: 40px; }
      .author-faq-item { margin-bottom: 18px; }
      .author-faq-item h3 { font-size: 15px; font-weight: bold; color: #17221f; margin: 0 0 6px; }
      .author-faq-item p { font-size: 14px; color: #44544a; margin: 0; line-height: 1.7; }
    </style>${commonGaHead}</head><body>${renderHeader('/authors/')}<main><div class="crumb"><a href="/">トップ</a>　/　<a href="/authors/">作者一覧</a>　/　${escapeXml(author)}</div><div class="eyebrow">AUTHOR PROFILE & WORKS</div><h1>${escapeXml(author)} 先生の手掛ける作品一覧</h1><div class="author-profile-card"><h2>✍️ 作家プロフィールと作品の魅力</h2><p>当サイトでは${escapeXml(author)}先生の作品を${filteredBooks.length}件掲載しています（${bookTitles}など）。</p><p>各作品のあらすじ、掲載巻の発売日、試し読み先は以下の一覧と作品ページで確認できます。</p></div><h2>📖 掲載作品一覧（${filteredBooks.length}作品）</h2><div class="book-cards-grid">${cards}</div><section class="author-faq-section"><h2>❓ ${escapeXml(author)}先生に関するよくある質問（FAQ）</h2><div class="author-faq-item"><h3>Q. どの作品から読み始めるのがおすすめ？</h3><p>掲載作は${bookTitles}です。作品ページのあらすじと読者タイプを見比べて、気になる巻から試し読みしてください。</p></div><div class="author-faq-item"><h3>Q. 電子書籍の配信状況は？</h3><p>各作品ページから楽天Koboの販売ページへ進めます。配信巻と試し読みの範囲は販売ページの表示が最新です。</p></div></section></main>${renderFooter()}</body></html>`
    await write(`authors/${slugify(author)}`, html)
  }

  // 8. 各シリーズ別個別ページ (/series/[slug]/) - リッチ魔改造
  for (const series of seriesEntries) {
    const filteredBooks = books.filter(book => book.seriesName === series)
    const cards = filteredBooks.map(renderBookCard).join('')
    const latestBook = filteredBooks[0] || {}

    const seriesFaqLd = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": [
        {
          "@type": "Question",
          "name": `「${escapeXml(series)}」シリーズの見どころ・あらすじは？`,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": `「${escapeXml(series)}」は、独自の設定とスリリングな展開が読者を熱狂させている大人気シリーズです。電子書籍ストアにて各巻好評配信中。`
          }
        },
        {
          "@type": "Question",
          "name": `「${escapeXml(series)}」の単行本や最新刊の発売日は？`,
          "acceptedAnswer": {
            "@type": "Answer",
            "text": `最新巻の発売・配信情報や既刊一覧は、本ページの作品リストおよび各詳細レビューからご確認いただけます。`
          }
        }
      ]
    })

    const html = `<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${escapeXml(series)}シリーズ作品一覧・刊行順まとめ｜異世界コンパス</title><meta name="description" content="大人気シリーズ「${escapeXml(series)}」の全巻刊行順・最新刊まとめ。各巻のあらすじ、独自見どころ、電子書籍の試し読み情報を完全網羅！"><link rel="canonical" href="${siteUrl}/series/${slugify(series)}/"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><script type="application/ld+json">${seriesFaqLd}</script><style>${commonStyle}
      .series-guide-box { background: #fff; border: 1px solid var(--border-color); border-radius: 8px; padding: 24px; margin-bottom: 32px; box-shadow: 0 2px 8px rgba(0,0,0,0.03); }
      .series-guide-box h2 { font-size: 18px; color: #17221f; margin: 0 0 12px; border-left: 4px solid #d6a24a; padding-left: 10px; }
      .series-guide-box p { font-size: 15px; color: #36443c; line-height: 1.85; margin: 0 0 16px; }
      .series-faq-section { background: #fdfefd; border: 1px solid #e1e7de; border-radius: 8px; padding: 24px; margin-top: 40px; }
      .series-faq-item { margin-bottom: 18px; }
      .series-faq-item h3 { font-size: 15px; font-weight: bold; color: #17221f; margin: 0 0 6px; }
      .series-faq-item p { font-size: 14px; color: #44544a; margin: 0; line-height: 1.7; }
    </style>${commonGaHead}</head><body>${renderHeader('/series/')}<main><div class="crumb"><a href="/">トップ</a>　/　<a href="/series/">シリーズ一覧</a>　/　${escapeXml(series)}</div><div class="eyebrow">SERIES COMPLETE GUIDE</div><h1>${escapeXml(series)} シリーズ作品まとめ</h1><div class="series-guide-box"><h2>📖 シリーズの全体概要と魅力</h2><p>当サイトでは「${escapeXml(series)}」シリーズの掲載巻を${filteredBooks.length}件まとめています。</p><p>最新刊の発売情報や、第1巻からの単行本ラインナップを以下にまとめています。各作品の「詳細を見る」から、見どころレビューや電子書籍（楽天Kobo等）の無料試し読みへ直接アクセスできます。</p></div><h2>📚 シリーズ既刊・関連作品（${filteredBooks.length}件）</h2><div class="book-cards-grid">${cards}</div><section class="series-faq-section"><h2>❓ 「${escapeXml(series)}」に関するよくある質問（FAQ）</h2><div class="series-faq-item"><h3>Q. 初めて読む場合はどの巻から？</h3><p>物語の流れを追うなら第1巻から順に読む形が分かりやすくなります。掲載巻は以下の一覧で確認できます。</p></div><div class="series-faq-item"><h3>Q. 電子書籍（楽天Kobo）でお得に読める？</h3><p>各巻の作品ページから楽天Koboの販売ページへ進めます。価格とキャンペーンは販売ページの表示を確認してください。</p></div></section></main>${renderFooter()}</body></html>`
    await write(`series/${slugify(series)}`, html)
  }

  // 9. おすすめ特集（ハブ＆10選詳細）ページ (/features/)
  await buildFeaturePages()

  // 10. sitemap.xml生成
  await writeSitemap(books, getPairs(books), tagEntries, authorEntries, seriesEntries)
}

async function writeSitemap(books, pairs, tagEntries, authorEntries, seriesEntries) {
  const today = new Date().toISOString().slice(0, 10)
  const entries = []
  const seen = new Set()
  const add = (url, priority, changefreq, lastmod) => {
    if (seen.has(url)) return
    seen.add(url)
    entries.push({ url, priority, changefreq, lastmod })
  }
  const validDate = (value) => {
    const date = String(value || '').slice(0, 10)
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? date : ''
  }
  add('/', '1.0', 'daily', today)
  add('/works/', '0.9', 'daily', today)
  add('/new/', '0.9', 'daily', today)
  add('/tags/', '0.7', 'weekly', '')
  add('/authors/', '0.7', 'weekly', '')
  add('/series/', '0.7', 'weekly', '')
  add('/compare/', '0.8', 'weekly', '')
  add('/features/', '0.9', 'weekly', '')
  add('/rankings/', '0.9', 'daily', today)
  try {
    const featureDirs = await fs.readdir(path.join(root, 'public/features'), { withFileTypes: true })
    for (const d of featureDirs) {
      if (d.isDirectory()) add(`/features/${d.name}/`, '0.8', 'weekly', '')
    }
  } catch (e) {
    for (const slug of ['slowlife-10', 'monster-reincarnation-10', 'territory-management-10', 'cheat-musou-10', 'banished-underdog-10', 'villainess-reincarnation-10']) {
      add(`/features/${slug}/`, '0.9', 'weekly', '')
    }
  }
  for (const b of books) add(`/works/${b.slug}/`, '0.8', 'weekly', validDate(b.publishedAt) || validDate(b.salesDate))

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(e => `  <url><loc>${siteUrl}${e.url}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}<changefreq>${e.changefreq}</changefreq><priority>${e.priority}</priority></url>`).join('\n')}
</urlset>
`

  await fs.writeFile(path.join(root, 'public/sitemap.xml'), xml)
  console.log(`Generated sitemap.xml with ${entries.length} URLs.`)

  // 1. robots.txt
  const robotsTxt = `User-agent: *
Allow: /
Disallow: /compare/*-vs-*

# AI Crawlers & LLM Agents Explicit Authorization
User-agent: GPTBot
Allow: /
Disallow: /compare/*-vs-*

User-agent: ChatGPT-User
Allow: /
Disallow: /compare/*-vs-*

User-agent: ClaudeBot
Allow: /
Disallow: /compare/*-vs-*

User-agent: Claude-Web
Allow: /
Disallow: /compare/*-vs-*

User-agent: PerplexityBot
Allow: /
Disallow: /compare/*-vs-*

User-agent: Google-Extended
Allow: /
Disallow: /compare/*-vs-*

User-agent: Applebot-Extended
Allow: /
Disallow: /compare/*-vs-*

User-agent: CCBot
Allow: /
Disallow: /compare/*-vs-*

User-agent: Bytespider
Allow: /
Disallow: /compare/*-vs-*

User-agent: Diffbot
Allow: /
Disallow: /compare/*-vs-*

User-agent: FacebookBot
Allow: /
Disallow: /compare/*-vs-*

User-agent: YouBot
Allow: /
Disallow: /compare/*-vs-*

Sitemap: ${siteUrl}/sitemap.xml
`
  await fs.writeFile(path.join(root, 'public/robots.txt'), robotsTxt)

  // 2. llms.txt & llms-full.txt
  const uniqueBooks = getUniqueSeriesBooks(books)
  const llmsTxt = `# 異世界コンパス (Isekai Compass)

> 異世界転生・なろう系・ファンタジー小説・漫画の比較、あらすじ、見どころ、最新刊・出版予定日データベース。

## メインナビゲーション
- [トップページ](${siteUrl}/): 異世界コンパス ポータル
- [全作品一覧](${siteUrl}/works/): 全異世界作品のデータベース一覧
- [新刊・最新発売情報](${siteUrl}/new/): 最新刊および1週間以内の予約・発売予定作品
- [おすすめ特集一覧](${siteUrl}/features/): 主人公最強・スローライフ・頭脳戦などのテーマ別厳選作品
- [転生したら机の上に相棒がいた件。契約したのは手のひらAIでした](${siteUrl}/features/ai-desk-partner-htc-vivee/): 異世界風ストーリーコラム。手のひらAIパートナーHTC VIVEEの公式仕様と注意点
- [異世界ラノベの読み放題は元が取れる？Kindle+の料金と対象条件を先に確認](${siteUrl}/features/kindle-plus-isekai-reading/): PR。Kindle+（旧Kindle Unlimited）通常月額980円（税込）、2027年1月4日申込分までは対象者限定で最初の3か月合計99円。対象条件と自動更新の注意点
- [作品徹底比較](${siteUrl}/compare/): 第1話原点ストーリー・設定・読後感の2作品比較レビュー
- [タグから探す](${siteUrl}/tags/): 設定・世界観・ジャンル別タグ一覧
- [作者一覧](${siteUrl}/authors/): 人気ライトノベル・漫画作家ディレクトリ
- [シリーズ一覧](${siteUrl}/series/): シリーズ別作品まとめ
- [HTMLサイトマップ](${siteUrl}/sitemap/): 全ページリンク一覧

## LLM用テキストアーカイブ
- [LLMs Full Text Archive](${siteUrl}/llms-full.txt): 全作品のあらすじ・解説・見どころ・第1話ストーリーのフルテキストデータベース

## 収録作品一覧 (${uniqueBooks.length}シリーズ)
${uniqueBooks.map(b => `- [${b.title}](${siteUrl}/works/${b.slug}/): 作者: ${b.author} | ジャンル: ${b.genre} | ${b.oneLineCatch || b.description}`).join('\n')}
`
  await fs.writeFile(path.join(root, 'public/llms.txt'), llmsTxt)

  const llmsFullTxt = `# 異世界コンパス フルテキストアーカイブ (Isekai Compass Full Text Database)

> 本ファイルはAIクローラー（GPTBot, ClaudeBot, PerplexityBot, Google-Extended, Applebot等）およびLLM学習・検索インデックス用に提供される全作品のフルテキストデータベースです。

${uniqueBooks.map(b => `
---
## 作品名: ${b.title}
- **URL**: ${siteUrl}/works/${b.slug}/
- **作者**: ${b.author}
- **ジャンル**: ${b.genre}
- **最新発売日**: ${b.salesDate}
- **タグ**: ${(b.tags || []).join(', ')}

### 3分あらすじ・要約
${(b.geoSummary || []).map(s => `- ${s}`).join('\n') || b.description}

### 1話原点ストーリー・世界観
${b.firstVolumeStory || b.description}

### 作品考察・深掘り解説レビュー
${b.review || b.description}

### おすすめ読者タイプ
${(b.readerTypes || []).map(r => `- ${r}`).join('\n')}
`).join('\n\n')}
`
  await fs.writeFile(path.join(root, 'public/llms-full.txt'), llmsFullTxt)

  // 3. IndexNow Key File & Instant Submission
  const indexNowKey = '42279cb58d5140839e552ac53b0b69ee'
  await fs.writeFile(path.join(root, `public/${indexNowKey}.txt`), indexNowKey)

  // IndexNow submission is handled after git push via scripts/ping-indexnow.mjs
}

async function submitIndexNow(urlList, indexNowKey) {
  const host = 'isekai-compas.vercel.app'
  const fullUrls = urlList.map(u => u.startsWith('http') ? u : `https://${host}${u}`)

  const payload = {
    host,
    key: indexNowKey,
    keyLocation: `https://${host}/${indexNowKey}.txt`,
    urlList: fullUrls
  }

  const endpoints = [
    'https://api.indexnow.org/IndexNow',
    'https://www.bing.com/IndexNow',
    'https://yandex.com/indexnow'
  ]

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload)
      })
      console.log(`IndexNow ping to ${endpoint}: ${res.status}`)
    } catch (e) {
      console.warn(`IndexNow ping failed for ${endpoint}:`, e.message)
    }
  }

  // Ping Google & Bing Sitemaps
  const sitemapUrl = `https://${host}/sitemap.xml`
  const pingUrls = [
    `https://www.google.com/ping?sitemap=${encodeURIComponent(sitemapUrl)}`,
    `https://www.bing.com/ping?sitemap=${encodeURIComponent(sitemapUrl)}`
  ]
  for (const p of pingUrls) {
    try {
      await fetch(p)
      console.log(`Sitemap pinged: ${p}`)
    } catch (e) {
      // ignore
    }
  }
}

import { writeAllComparePages } from './generate-comparisons.mjs'

async function writeComparePages(books) {
  await writeAllComparePages(books)
}


async function main() {
  const seedBooks = await loadBooks()
  // 対象作品ページだけを再生成するモード（全件再生成の巻き添え churn を避ける）。
  // 例: node scripts/fetch-books.mjs --regen-works-file slugs.txt
  const regenFileIdx = process.argv.indexOf('--regen-works-file')
  const regenIdx = process.argv.indexOf('--regen-works')
  if (regenFileIdx >= 0 || regenIdx >= 0) {
    let slugs = []
    if (regenFileIdx >= 0) {
      const text = await fs.readFile(process.argv[regenFileIdx + 1], 'utf8')
      slugs = text.split(/\s+/).filter(Boolean)
    } else {
      slugs = process.argv.slice(regenIdx + 1).filter(Boolean)
    }
    const books = seedBooks.filter(isPublishableBook)
    const bySlug = new Map(books.map(b => [String(b.slug), b]))
    let done = 0
    for (const slug of slugs) {
      const book = bySlug.get(String(slug))
      if (!book) { console.warn(`[regen-works] not found: ${slug}`); continue }
      await writeWorkPage(book, books)
      done += 1
      console.log(`[regen-works] ${done}/${slugs.length} ${book.slug} ${book.title}`)
    }
    console.log(`[regen-works] done ${done}/${slugs.length}`)
    return
  }
  if (process.argv.includes('--seed')) { console.log(`Seed data contains ${seedBooks.filter(isPublishableBook).length} publishable Rakuten works.`); await writeIndex(seedBooks.filter(isPublishableBook)); return }
  for (const name of ['RAKUTEN_APPLICATION_ID', 'RAKUTEN_ACCESS_KEY', 'RAKUTEN_AFFILIATE_ID']) if (!process.env[name]) throw new Error(`${name} is not set`)
  const state = JSON.parse(await fs.readFile(statePath, 'utf8').catch(() => '{"queryIndex":0,"page":1}'))
  const keyword = queries[state.queryIndex % queries.length]
  const items = await rakutenSearch(keyword, state.page)
  let affiliateLinksChanged = false
  for (const existingBook of seedBooks) {
    if (existingBook.source === 'rakuten-kobo' && existingBook.sourceUrl && process.env.RAKUTEN_AFFILIATE_ID) {
      const nextAffiliateUrl = buildAffiliateUrl(existingBook.sourceUrl, process.env.RAKUTEN_AFFILIATE_ID)
      if (existingBook.affiliateUrl !== nextAffiliateUrl) { existingBook.affiliateUrl = nextAffiliateUrl; affiliateLinksChanged = true }
    }
  }
  const existing = new Set(seedBooks.filter(book => book.source === 'rakuten-kobo').map(book => book.id))
  const getBase = (title) => (title||'').replace(/[\s　]*(第?[0-9０-９]+巻?|[０-９]+).*$/, '').split('〜')[0].split('（')[0].split('(')[0].trim().replace(/」シリーズ$/, '').replace(/^「/, '')
  const existingBases = new Set(seedBooks.map(b => getBase(b.title)))

  const pending = seedBooks.filter(book => book.source === 'pending-rakuten-sync')
  const pendingCandidate = items.find(item => isRakutenItem(item) && pending.some(book => normalizeTitle(item.title).includes(normalizeTitle(book.title)) || normalizeTitle(book.title).includes(normalizeTitle(item.title))))
  
  const isCandidateValid = (item) => {
    if (!isRakutenItem(item)) return false
    if (item.title.includes('【分冊版】')) return false
    const id = String(item.itemNumber || item.isbn || slugify(item.title || item.itemName))
    if (existing.has(id)) return false
    const base = getBase(item.title)
    if (existingBases.has(base)) return false
    return true
  }
  const candidate = pendingCandidate || items.find(isCandidateValid)
  if (!candidate) { state.queryIndex = (state.queryIndex + 1) % queries.length; state.page = state.page >= 100 ? 1 : state.page + 1; if (affiliateLinksChanged) await fs.writeFile(dataPath, JSON.stringify(seedBooks, null, 2) + '\n'); await fs.writeFile(statePath, JSON.stringify(state, null, 2) + '\n'); console.log(affiliateLinksChanged ? 'Affiliate links refreshed. Cursor advanced.' : 'No new candidate. Cursor advanced.'); return }
  const article = await generateArticle(candidate)
  const book = toBook(candidate, article)
  const pendingIndex = seedBooks.findIndex(existingBook => existingBook.source === 'pending-rakuten-sync' && (normalizeTitle(existingBook.title).includes(normalizeTitle(book.title)) || normalizeTitle(book.title).includes(normalizeTitle(existingBook.title))))
  if (pendingIndex >= 0) seedBooks[pendingIndex] = book
  else seedBooks.push(book)
  await fs.writeFile(dataPath, JSON.stringify(seedBooks, null, 2) + '\n')
  await fs.writeFile(statePath, JSON.stringify({ queryIndex: state.queryIndex, page: state.page, lastAdded: book.id, updatedAt: new Date().toISOString() }, null, 2) + '\n')
  await writeIndex(seedBooks.filter(isPublishableBook))
  console.log(`${pendingIndex >= 0 ? 'Updated' : 'Added'}: ${book.title} (${book.id})`)
}

await main()
