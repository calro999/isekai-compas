// 特集ページ生成は generate-features.mjs に一本化（2026-12-14 ブラッシュアップ）。
// 旧テンプレート（synopsis/recommendReason前提で、hook/detailedReview等の
// データ項目と不一致のため undefined・空おすすめ理由・ガイド欠落を起こした）を廃止し、
// 現行の buildFeaturePages へ委譲する。単独実行しても旧形式へ巻き戻らない。
import { buildFeaturePages } from './generate-features.mjs'

await buildFeaturePages()
