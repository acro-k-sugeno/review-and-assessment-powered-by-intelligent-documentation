import { describe, expect, it } from "vitest";
import { getBedrockResponseText } from "./bedrock-response";

describe("getBedrockResponseText", () => {
  it("keeps text after thinking and tool blocks without exposing reasoning", () => {
    const content = [
      { reasoningContent: { reasoningText: { signature: "test-signature" } } },
      { text: "- Clarify the " },
      { toolUse: { name: "lookup" } },
      { text: "deadline" },
    ];
    expect(getBedrockResponseText(content)).toBe("- Clarify the deadline");
  });
  it("handles absent content and legacy text-only output", () => {
    expect(getBedrockResponseText(undefined)).toBe("");
    expect(getBedrockResponseText([{ text: "NO_AMBIGUOUS" }])).toBe(
      "NO_AMBIGUOUS"
    );
  });
});
