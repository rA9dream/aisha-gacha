// サイト全体の設定。公開時にここだけ書き換えればよいようにしてある。
window.CARGACHA_CONFIG = {
  // 車種の追加リクエスト・情報提供を受け付けるフォームのURL（Googleフォームなど）。
  // {kind} は「車種の追加リクエスト」か「車の情報・間違いの報告」、{name} は車名、{id} はカードのIDに置き換わる。
  // 例: "https://docs.google.com/forms/d/e/XXXX/viewform?usp=pp_url&entry.111={kind}&entry.222={name}"　空なら「準備中」と表示
  feedbackUrl: "",
  // 公開したサイトのURL（例: "https://ユーザー名.github.io/aisha-gacha/"）。シェア画像とシェア文に入る。空ならそのページのURLを使う
  siteUrl: "https://ra9dream.github.io/aisha-gacha/",
  // テスト用：true にすると、愛車を登録したあと最初のガチャで必ず愛車が出る（本番では false のまま）
  testMyCarFirst: false,
  // シェアするときのハッシュタグ
  hashtag: "愛車ガチャ",
  // 楽天アフィリエイトID（例: "1234abcd.5678efgh.1234abcd.5678efgh"）。
  // 楽天アフィリエイトの「アフィリエイトID」を "" の間に貼るだけで、カードの「ミニカーを探す」リンクから報酬が入るようになります。
  // 空のままでも、リンクはふつうの楽天の検索ページとして動きます。
  rakutenAffiliateId: ""
};
