import type { Locale } from '../i18n/messages';

/** サンプルデモ入力プリセット（全年齢楽曲のみ収録） */
export interface SamplePreset {
  /** 一意なプリセット ID */
  id: string;
  /** ボタン表示ラベル（JA / EN） */
  label: Record<Locale, string>;
  /** 入力欄へ流し込むサンプルテキスト（R-18 楽曲は一切含めない） */
  text: string;
}

/**
 * 初見ユーザーがワンタップで動作を試せる全年齢向けサンプルデモ一覧。
 * Review Focus #4: 含まれる楽曲はすべて `tieUp?.isR18 !== true` の全年齢曲に限定する。
 */
export const SAMPLE_PRESETS: readonly SamplePreset[] = [
  {
    id: 'ja-messy-post',
    label: {
      ja: 'Xの雑ポスト（日本語6曲）',
      en: 'Messy JP X Post (6 tracks)',
    },
    text: [
      "I'veサウンドとKOTOKOの名曲まとめ！初心者におすすめ🔥 #IveSound",
      '・リサブリ（イントロで鳥肌）',
      '- Shooting Star ← おねてぃOP',
      '① 緋色の空 / 川田まみ',
      '♪ Red fraction',
      '・覚えてていいよ（ライブで泣く）',
      '・Light My Fire',
    ].join('\n'),
  },
  {
    id: 'ja-inline-prose',
    label: {
      ja: '1行感想文ミックス（5曲）',
      en: 'Inline JP Prose (5 tracks)',
    },
    text: '作業用に「Re-sublimity」「agony」「Hishoku no Sora」あと川田まみのSEEDとKOTOKOの羽をリピート中🎧',
  },
  {
    id: 'en-anime-list',
    label: {
      ja: '英語おすすめリスト（5曲）',
      en: 'EN Anime Classics (5 tracks)',
    },
    text: [
      "My top 5 I've Sound & KOTOKO anime tracks! 🎧 #IveSound",
      '1. Re-sublimity (Kannazuki no Miko OP)',
      '2. Shooting Star - KOTOKO',
      '3. Hishoku no Sora / Mami Kawada',
      '4. Red fraction - MELL',
      '5. Light My Fire',
    ].join('\n'),
  },
];
