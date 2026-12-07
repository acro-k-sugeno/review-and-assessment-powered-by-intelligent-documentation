import { beforeEach, describe, expect, it, vi } from "vitest";
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/client-bedrock-runtime", () => ({
  BedrockRuntimeClient: class {
    send = send;
  },
  ConverseCommand: class {
    constructor(public input: unknown) {}
  },
}));
vi.mock("../../../user-preference/domain/repository", () => ({
  makePrismaUserPreferenceRepository: async () => ({
    getUserPreference: async () => ({ language: "en" }),
  }),
}));
import { detectAmbiguity } from "./ambiguity-detector";

describe("detectAmbiguity with thinking responses", () => {
  beforeEach(() => send.mockReset());
  it("finds suggestions after reasoning and across text blocks", async () => {
    send.mockResolvedValue({
      output: {
        message: {
          content: [
            {
              reasoningContent: {
                reasoningText: { signature: "test-signature" },
              },
            },
            { text: "- Specify the deadline\n" },
            { text: "- Define eligible applicants" },
          ],
        },
      },
    });
    const result = await detectAmbiguity({
      description: "Check eligibility",
      userId: "test-user",
      checklistContext: [],
    });
    expect(result?.suggestions).toEqual([
      "Specify the deadline",
      "Define eligible applicants",
    ]);
  });
  it("recognizes NO_AMBIGUOUS after reasoning", async () => {
    send.mockResolvedValue({
      output: {
        message: {
          content: [
            {
              reasoningContent: {
                reasoningText: { signature: "test-signature" },
              },
            },
            { text: "NO_AMBIGUOUS" },
          ],
        },
      },
    });
    expect(
      await detectAmbiguity({
        description: "Clear rule",
        userId: "test-user",
        checklistContext: [],
      })
    ).toBeNull();
  });
});
