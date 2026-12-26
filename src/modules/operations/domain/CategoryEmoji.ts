// The Unicode RGI set includes whole emoji sequences, such as flags and
// joined sequences with skin tones. Match the complete value as sent.
const emojiSequence = new RegExp("^\\p{RGI_Emoji}$", "v");

export const isCategoryEmoji = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 64 &&
  emojiSequence.exec(value)?.[0] === value;
