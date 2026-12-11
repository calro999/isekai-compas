import json, pathlib, shutil
root = pathlib.Path.home() / "Desktop/isekai-compas"
sp = root/"scripts/fetch-books.mjs"; src = sp.read_text()
shutil.copy(sp, "/tmp/fetch-books.mjs.bak-20261211-rankup3")
def rep(old,new,n=1):
    global src
    c=src.count(old); assert c==n,(old[:90],c); src=src.replace(old,new)

# 1. SEO overrides for residual query works (insert before closing of SEO_OVERRIDES)
anchor = """  '5190000879186': {
    title: '断罪の吸血姫4 あらすじ・試し読み・最新刊情報｜異世界コンパス',
    description: '『断罪の吸血姫4』のあらすじ・見どころ・楽天Koboでの試し読みや配信情報をまとめています。'
  }
}"""
assert src.count(anchor)==1
extra = """  '5190000879186': {
    title: '断罪の吸血姫4 あらすじ・試し読み・最新刊情報｜異世界コンパス',
    description: '『断罪の吸血姫4』のあらすじ・見どころ・楽天Koboでの試し読みや配信情報をまとめています。'
  },
  'mob-na-ore-no-gyakuten-jinsei': {
    title: 'モブな俺の逆転人生 あらすじ・作画・試し読み・最新刊｜異世界コンパス',
    description: '『モブな俺の逆転人生』は最弱モブ「カリックス・シェーキン」に転生した主人公がゲーム知識で成り上がる物語。作画・Webtoon形式、あらすじ、試し読みと最新刊情報をまとめています。'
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
    title: '無職転生 〜異世界行ったら本気だす〜 あらすじ・結末・試し読み｜異世界コンパス',
    description: 'ルーデウスの一生を描く『無職転生 〜異世界行ったら本気だす〜』のあらすじと見どころ。ハッピーエンドかどうか気になる読者向けに、結末に触れすぎない範囲で物語の方向性を紹介します。'
  },
  'konosuba-1': {
    title: 'この素晴らしい世界に祝福を！（このすば）あらすじ・試し読み・最新刊｜異世界コンパス',
    description: 'カズマと女神アクア、めぐみん、ダクネスによる爆笑異世界コメディ『この素晴らしい世界に祝福を！』のあらすじ、試し読み、最新刊情報をまとめています。'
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
    title: '現実主義勇者の王国再建記 あらすじ・試し読み・最新刊｜異世界コンパス',
    description: '内政と外交で王国を立て直す『現実主義勇者の王国再建記』のあらすじと見どころ。どぜう丸・冬ゆき・上田悟司によるシリーズの試し読み情報を掲載しています。'
  },
  '6671313919110': {
    title: '精魂貯蔵者（リビドータンカー）あらすじ・試し読み・最新刊｜異世界コンパス',
    description: '美少女幽霊たちと出会い「精魂」をエネルギーに変える『精魂貯蔵者（リビドータンカー）〜異世界の幽霊は可愛かった〜』のあらすじ、試し読み、最新刊情報です。'
  },
  'deathmarch-1': {
    title: 'デスマーチからはじまる異世界狂想曲 あらすじ・ネタバレなし見どころ・試し読み｜異世界コンパス',
    description: 'レベル310のサトゥーが異世界を旅する『デスマーチからはじまる異世界狂想曲』のあらすじ。ネタバレを避けた見どころと試し読み、最新刊情報をまとめています。'
  },
  '6671314160060': {
    title: '異世界から戻ってきたら、私を愛する貴公子様が闇堕ちしていました あらすじ・試し読み｜異世界コンパス',
    description: '『異世界から戻ってきたら、私を愛する貴公子様が闇堕ちしていました。〜前編:出会い編〜』のあらすじと配信情報。試し読み先とシリーズ情報を掲載しています。'
  }
}"""
src = src.replace(anchor, extra)

# 2. specific FAQs for residual intents (insert before common FAQ)
rep("  // 共通の基本FAQ", """  if (title.includes('薬屋のひとりごと')) {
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
  if (title.includes('無職転生')) {
    faqs.push({
      q: '『無職転生』はハッピーエンドですか。',
      a: '34歳無職だった男がルーデウスとして転生し「今度こそ本気で生きる」と誓って生涯を駆け抜ける大河ファンタジーです。結末の受け取り方は読者によって分かれるため、詳細は伏せますが、人生をやり直す物語として一つの区切りまで描かれる構成です。'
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

  // 共通の基本FAQ""")

# 3. common FAQ: data-specific, correct grammar, author FAQ
rep("""  faqs.push({
    q: `『${book.title}』は無料で読む・試し読みすることができますか？`,
    a: `はい、楽天Koboなどの電子書籍ストアにて第1巻や各巻の冒頭を無料で試し読みが可能です。`
  })
  faqs.push({
    q: `『${book.title}』の単行本・最新刊の巻数や発売日は？`,
    a: `最新巻は ${book.salesDate || '現在配信中'} です。本ページの全巻コレクションより最新刊を含む全巻リストをご確認いただけます。`
  })""",
"""  faqs.push({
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
  })""")

# 4. title/description template: no fabricated anime/guide claims, sentence-boundary description
rep("""  const title = seo ? seo.title : `【全巻無料試し読み】${book.title} 1巻〜最新刊・外伝・アニメ化完全ガイド｜おすすめ異世界漫画・なろう系小説`
  const metaDescription = seo ? seo.description : `${book.description} 第1巻から最新刊までの全巻表紙一覧、アニメ・OVA・外伝、最新刊の出版予定日まとめ。無料で試し読みも可能です。`""",
"""  const title = seo ? seo.title : `${book.title} あらすじ・試し読み・最新刊情報｜異世界コンパス`
  const descBody = String(book.description || '')
  const descCut = descBody.length > 105 ? (descBody.slice(0, 105).split('。').slice(0, -1).join('。') + '。') : descBody
  const metaDescription = seo ? seo.description : `${descCut} ${book.author}『${book.title}』の試し読みと最新刊（${book.salesDate || '配信中'}）の情報をまとめています。`""")

# 5. pub-status + anime box fabrication removal
rep("<p>最新巻：絶賛配信中！ / 次巻（続巻）：<b>2026年秋頃出版予定（公式発表待ち）</b></p>",
    "<p>掲載巻の発売日：<b>${escapeXml(book.salesDate || '配信中')}</b> / 続刊予定は販売ページの最新情報を確認してください</p>")
rep("""<h2>📺 アニメ化・OVA・メディア化展開データ</h2><div style="background:#fff;padding:20px;border-radius:8px;border:1px solid #d9ddd3;margin:16px 0;"><p style="margin:0;font-size:14px;line-height:1.8;">・<b>TVアニメ化展開</b>：${escapeXml(book.animeAdaptation || 'アニメ化作品・特大ヒット放送')}<br>・<b>メディアミックス</b>：コミカライズ（漫画版）、CDドラマ、公式外伝SS短編集 展開中<br>・<b>イラスト美術</b>：${escapeXml(book.illustStyle || '美麗画集・挿絵')}</p></div>""",
"""${book.animeAdaptation ? `<h2>📺 アニメ化・メディア化展開データ</h2><div style="background:#fff;padding:20px;border-radius:8px;border:1px solid #d9ddd3;margin:16px 0;"><p style="margin:0;font-size:14px;line-height:1.8;">・<b>メディア化</b>：${escapeXml(book.animeAdaptation)}${book.illustStyle ? `<br>・<b>イラスト</b>：${escapeXml(book.illustStyle)}` : ''}</p></div>` : `<h2>📚 書誌情報</h2><div style="background:#fff;padding:20px;border-radius:8px;border:1px solid #d9ddd3;margin:16px 0;"><p style="margin:0;font-size:14px;line-height:1.8;">・<b>作者</b>：${escapeXml(book.author)}<br>・<b>ジャンル</b>：${escapeXml(book.genre || '異世界・ファンタジー')}<br>・<b>掲載巻の発売日</b>：${escapeXml(book.salesDate || '配信中')}</p></div>`}""")

# 6. rankings: priority slugs expand + FAQ + guide section
rep("const prioritySlugs = ['tensei-shita-aniue-30', 'shinitagari-no-oujo', '4988601550993', '8916131887423', 'seed-houro-meshi', '6474824019059', '5190000879186']",
    "const prioritySlugs = ['tensei-shita-aniue-30', 'shinitagari-no-oujo', '4988601550993', '8916131887423', 'seed-houro-meshi', '6474824019059', '5190000879186', 'mob-na-ore-no-gyakuten-jinsei', '4310000912968', '7275000946591', '6671313919110', '8910131458152', '8924000933991', 'konosuba-1', '4333912900320']")
rep("""<p style="margin-top:32px;"><a href="/works/">全作品一覧を見る</a>　<a href="/features/">おすすめ特集を見る</a></p></main>""",
"""<h2 style="margin-top:48px;">ランキングの見方と作品の選び方</h2><p style="line-height:1.9;">上段は最近追加された作品の新着順、下段は検索で多く読まれている注目作品です。気分で選ぶなら、悪役令嬢・ざまぁ系は<a href="/features/villainess-reincarnation-10/">悪役令嬢特集</a>、のんびり読みたい日は<a href="/features/slowlife-10/">スローライフ特集</a>、主人公の成り上がりを追いたい場合は<a href="/features/banished-underdog-10/">追放・成り上がり特集</a>から入ると外しにくくなります。</p><h2>よくある質問（FAQ）</h2><h3>Q. このランキングは何を基準にしていますか。</h3><p>新着順の注目30選と、検索で読まれている作品のピックアップで構成しています。売上ランキングではありません。</p><h3>Q. 試し読みはどこでできますか。</h3><p>各作品ページから楽天Koboの販売ページへ進めます。試し読みの対象巻と期間は販売ページの表示が最新です。</p><h3>Q. 最新刊の発売日はどこで確認できますか。</h3><p>作品ページの書誌情報に掲載巻の発売日を表示しています。続刊予定は出版社・販売ページの発表を確認してください。</p><p style="margin-top:32px;"><a href="/works/">全作品一覧を見る</a>　<a href="/features/">おすすめ特集を見る</a>　<a href="/new/">新刊一覧を見る</a></p></main>""")

# 7. index pages descriptions + FAQ blocks
rep('<meta name="description" content="異世界作品の作品詳細・作者・タグ・読者タイプを一覧で探せます。">',
    '<meta name="description" content="異世界漫画・なろう系ライトノベルの作品一覧。各作品のあらすじ、作者、タグ、試し読みと最新刊情報をまとめて探せます。">')
rep('<meta name="description" content="楽天Koboから取得した異世界作品の新刊・最新発売情報。">',
    '<meta name="description" content="異世界漫画・ライトノベルの新刊と最新発売作品の一覧。発売日順に並べ、各作品のあらすじと試し読み先へ案内します。">')
rep('<meta name="description" content="追放、悪役令嬢、スローライフ、転生などテーマ別タグ一覧。">',
    '<meta name="description" content="追放、悪役令嬢、スローライフ、転生、ざまぁなどテーマ別タグから異世界作品を探せる一覧です。気分に合う作品のあらすじと試し読みへ案内します。">')
rep('<meta name="description" content="異世界作品を手がける作者ごとの作品一覧。">',
    '<meta name="description" content="異世界漫画・ライトノベルの作者一覧。作者ごとに掲載作品、あらすじ、最新刊と試し読み情報をまとめて確認できます。">')
rep('<meta name="description" content="異世界作品をシリーズ単位で探せる一覧ページ。">',
    '<meta name="description" content="異世界作品をシリーズ単位で探せる一覧です。シリーズごとの掲載巻、あらすじ、最新刊と試し読み情報を確認できます。">')

# 8. tag/author/series FAQ data-specific, remove stock endings/fabrication
rep("<p>読者の期待を裏切らない爽快感と、緻密に練られたシチュエーション設定です。${bookTitles}など、どの作品も独自の強烈な個性を放っています。</p>",
    "<p>当サイトでは「#${escapeXml(tag)}」に${filteredBooks.length}作品を掲載しています。代表作は${bookTitles}で、各作品ページにあらすじと試し読み先をまとめています。</p>")
rep("<p>まずは一覧上位の注目作や、詳細レビューで「こんな読者におすすめ」に自分が当てはまる作品から読み始めるのがおすすめです。</p>",
    "<p>一覧の作品ページで「こんな読者・気分におすすめ」の項目を見比べ、自分の読みたい気分に近い作品から試し読みするのが確実です。</p>")
rep("<p>${escapeXml(author)}先生が手掛ける異世界作品（${bookTitles}など）は、卓越した構成力と個性豊かな登場人物たちの掛け合いが読者から高く評価されています。</p><p>緻密な世界観設定と痛快なカタルシスが両立しており、一度読み始めるとページをめくる手が止まらなくなる没入感が大きな魅力です。各作品の単行本情報や無料試し読みは以下の一覧からご確認いただけます。</p>",
    "<p>当サイトでは${escapeXml(author)}先生の作品を${filteredBooks.length}件掲載しています（${bookTitles}など）。</p><p>各作品のあらすじ、掲載巻の発売日、試し読み先は以下の一覧と作品ページで確認できます。</p>")
rep("<p>まずは代表作である${bookTitles}の第1巻から手に取るのがおすすめです。世界観に一気に引き込まれます。</p>",
    "<p>掲載作は${bookTitles}です。作品ページのあらすじと読者タイプを見比べて、気になる巻から試し読みしてください。</p>")
rep("<p>全作品が楽天Kobo電子書籍ストアにて配信中です。最新巻や期間限定の試し読み増量キャンペーンなども頻繁に開催されています。</p>",
    "<p>各作品ページから楽天Koboの販売ページへ進めます。配信巻と試し読みの範囲は販売ページの表示が最新です。</p>")
rep("<p>「${escapeXml(series)}」は、綿密に構築された世界観と引き込まれるストーリー展開で高い評価を獲得しているシリーズ作品です。</p>",
    "<p>当サイトでは「${escapeXml(series)}」シリーズの掲載巻を${filteredBooks.length}件まとめています。</p>")
rep("<p>本シリーズを存分に楽しむためには、まず第1巻から順を追って読み進めるのが最適です。</p>",
    "<p>物語の流れを追うなら第1巻から順に読む形が分かりやすくなります。掲載巻は以下の一覧で確認できます。</p>")
rep("<p>楽天Koboではクーポンやポイント還元キャンペーンが随時開催されており、まとめ買いにも最適です。</p>",
    "<p>各巻の作品ページから楽天Koboの販売ページへ進めます。価格とキャンペーンは販売ページの表示を確認してください。</p>")

# 9. sitemap: include all feature pages actually generated
rep("""  for (const slug of ['slowlife-10', 'monster-reincarnation-10', 'territory-management-10', 'cheat-musou-10', 'banished-underdog-10', 'villainess-reincarnation-10']) {
    add(`/features/${slug}/`, '0.9', 'weekly', '')
  }""",
"""  try {
    const featureDirs = await fs.readdir(path.join(root, 'public/features'), { withFileTypes: true })
    for (const d of featureDirs) {
      if (d.isDirectory()) add(`/features/${d.name}/`, '0.8', 'weekly', '')
    }
  } catch (e) {
    for (const slug of ['slowlife-10', 'monster-reincarnation-10', 'territory-management-10', 'cheat-musou-10', 'banished-underdog-10', 'villainess-reincarnation-10']) {
      add(`/features/${slug}/`, '0.9', 'weekly', '')
    }
  }""")

sp.write_text(src)

# 10. vercel redirects for 3 missing works
vp=root/"vercel.json"; v=json.loads(vp.read_text())
have={r["source"] for r in v.get("redirects",[])}
for i in ["7275000946647","7275000946521","6671313919154"]:
    for suffix in ["/",""]:
        s=f"/works/{i}{suffix}"
        if s not in have:
            v["redirects"].append({"source":s,"destination":"/works/","permanent":True})
vp.write_text(json.dumps(v,ensure_ascii=False,indent=2)+"\n")
print("PATCH_OK redirects",len(v["redirects"]))
