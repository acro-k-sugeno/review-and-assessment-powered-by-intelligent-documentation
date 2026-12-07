/** Select answer text without assuming it precedes reasoning/tool blocks. */
export const getBedrockResponseText = (
  content: readonly { text?: string }[] | undefined
): string => (content ?? []).map((block) => block.text ?? "").join("");
