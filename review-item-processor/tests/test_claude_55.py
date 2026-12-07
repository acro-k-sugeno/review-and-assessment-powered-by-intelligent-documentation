"""Offline Claude 5.5 registry, pricing, SDK and agent routing regressions."""

import os
import sys
from pathlib import Path
from types import SimpleNamespace

os.environ.setdefault("AWS_EC2_METADATA_DISABLED", "true")
os.environ.setdefault("AWS_DEFAULT_REGION", "us-west-2")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest
import agent
from model_config import ModelConfig
from strands.models import BedrockModel
from strands.agent.conversation_manager import NullConversationManager

FAMILIES = ("haiku", "sonnet", "opus")


@pytest.mark.parametrize("family", FAMILIES)
@pytest.mark.parametrize("prefix", ("", "global.", "us.", "eu.", "jp."))
def test_capabilities_and_profile_identity(family, prefix):
    model_id = f"{prefix}anthropic.claude-{family}-5-5"
    cfg = ModelConfig.create(model_id)
    assert cfg.model_id == model_id
    assert (
        cfg.supports_document_block and cfg.supports_citation and cfg.supports_caching
    )
    assert not cfg.supports_sampling
    assert cfg.input_per_1k > 0 and cfg.output_per_1k > 0


@pytest.mark.parametrize("family", FAMILIES)
def test_sdk_request_omits_sampling_and_preserves_reasoning(family):
    model_id = f"global.anthropic.claude-{family}-5-5"
    cfg = agent._build_bedrock_config(model_id, 0.0)
    assert "temperature" not in cfg and "top_p" not in cfg
    assert cfg["streaming"] is True
    assert cfg["max_tokens"] == 16384
    assert isinstance(
        agent._conversation_config(model_id)["conversation_manager"],
        NullConversationManager,
    )
    model = BedrockModel(**cfg)
    request = model.format_request(
        messages=[{"role": "user", "content": [{"text": "Review"}]}],
        tool_specs=None,
        system_prompt_content=None,
    )
    assert "temperature" not in request["inferenceConfig"]
    assert "topP" not in request["inferenceConfig"]
    reasoning = {"reasoningContent": {"reasoningText": {"signature": "test-signature"}}}
    assert model._format_request_message_content(reasoning) == reasoning
    assert agent._should_use_document_block(["review.pdf"], model_id, False)
    assert not agent._should_use_document_block(["review.png"], model_id, True)


def test_existing_models_keep_sampling_and_non_streaming():
    cfg = agent._build_bedrock_config("global.anthropic.claude-sonnet-4-6", 0.0)
    assert cfg["temperature"] == 0.0
    assert cfg["streaming"] is False
    assert agent._conversation_config("global.anthropic.claude-sonnet-4-6") == {}


def test_haiku_long_context_threshold():
    cfg = ModelConfig.create("global.anthropic.claude-haiku-5-5")
    assert cfg.estimate_cost(
        {"inputTokens": 100000, "outputTokens": 1000}
    ) == pytest.approx((0.01, 0.0005))
    assert cfg.estimate_cost(
        {"inputTokens": 100001, "outputTokens": 1000}
    ) == pytest.approx((0.0500005, 0.0025))
    assert cfg.estimate_cost(
        {"inputTokens": 1000, "cacheReadInputTokens": 100000, "outputTokens": 1000}
    ) == pytest.approx((0.0005, 0.0025))


def test_pricing_threshold_applies_per_tool_cycle():
    usage = {"inputTokens": 60000, "outputTokens": 1000}
    metrics = SimpleNamespace(
        accumulated_usage={"inputTokens": 120000, "outputTokens": 2000},
        agent_invocations=[
            SimpleNamespace(
                cycles=[SimpleNamespace(usage=usage), SimpleNamespace(usage=usage)]
            )
        ],
    )
    meta = agent.ReviewMetaTracker("global.anthropic.claude-haiku-5-5").get_review_meta(
        SimpleNamespace(metrics=metrics)
    )
    assert meta["model_id"] == "global.anthropic.claude-haiku-5-5"
    assert meta["total_cost"] == pytest.approx(0.013)


@pytest.mark.parametrize("family", FAMILIES)
@pytest.mark.parametrize("pdf", (False, True))
def test_review_paths_with_signature_only_thinking(monkeypatch, tmp_path, family, pdf):
    """Run the real Strands loop with a fake Bedrock stream, never AWS."""
    import copy
    from unittest.mock import Mock
    from strands import tool

    model_id = f"global.anthropic.claude-{family}-5-5"
    model = BedrockModel(**agent._build_bedrock_config(model_id, 0.0))
    requests = []
    tool_calls = []

    @tool
    def read_rule() -> str:
        """Read the test rule."""
        tool_calls.append(True)
        return "The document meets the rule."

    answer = '{"result":"pass","confidence":0.9,"explanation":"Verified","shortExplanation":"OK","pageNumber":1,"citations":[]}'

    def fake_stream(**request):
        requests.append(copy.deepcopy(request))
        events = [
            {"messageStart": {"role": "assistant"}},
            {"contentBlockStart": {"contentBlockIndex": 0, "start": {}}},
            {
                "contentBlockDelta": {
                    "contentBlockIndex": 0,
                    "delta": {"reasoningContent": {"signature": "test-signature"}},
                }
            },
            {"contentBlockStop": {"contentBlockIndex": 0}},
        ]
        use_tool = len(requests) == 1 and not pdf
        if use_tool:
            events.extend(
                [
                    {
                        "contentBlockStart": {
                            "contentBlockIndex": 1,
                            "start": {
                                "toolUse": {
                                    "toolUseId": "test-tool",
                                    "name": "read_rule",
                                }
                            },
                        }
                    },
                    {
                        "contentBlockDelta": {
                            "contentBlockIndex": 1,
                            "delta": {"toolUse": {"input": "{}"}},
                        }
                    },
                ]
            )
        else:
            events.extend(
                [
                    {"contentBlockStart": {"contentBlockIndex": 1, "start": {}}},
                    {
                        "contentBlockDelta": {
                            "contentBlockIndex": 1,
                            "delta": {"text": answer},
                        }
                    },
                ]
            )
        events.extend(
            [
                {"contentBlockStop": {"contentBlockIndex": 1}},
                {"messageStop": {"stopReason": "tool_use" if use_tool else "end_turn"}},
                {
                    "metadata": {
                        "usage": {
                            "inputTokens": 1000,
                            "outputTokens": 100,
                            "totalTokens": 1100,
                        },
                        "metrics": {"latencyMs": 1},
                    }
                },
            ]
        )
        return {"stream": iter(events)}

    monkeypatch.setattr(model.client, "converse_stream", fake_stream)
    converse = Mock(
        side_effect=AssertionError("5.5 must not use synthetic non-streaming")
    )
    monkeypatch.setattr(model.client, "converse", converse)
    monkeypatch.setattr(agent, "BedrockModel", lambda **kwargs: model)
    monkeypatch.setattr(agent, "create_custom_tools", lambda _: [])
    if pdf:
        path = tmp_path / "review.pdf"
        path.write_bytes(b"%PDF-1.4 test")
        result = agent._run_agent_with_document_block(
            "Review", [str(path)], model_id=model_id
        )
        document = requests[0]["messages"][0]["content"][0]["document"]
        assert document["citations"]["enabled"] is True
    else:
        result = agent._run_agent_with_file_read_tool(
            "Review", [], model_id=model_id, base_tools=[read_rule]
        )
        assert tool_calls == [True]
        assert requests[1]["messages"][0] == requests[0]["messages"][0]
        signature = requests[1]["messages"][1]["content"][0]["reasoningContent"][
            "reasoningText"
        ]["signature"]
        assert signature == "test-signature"
    assert result["result"] == "pass"
    assert result["totalCost"] > 0
    assert result["reviewMeta"]["model_id"] == model_id
    converse.assert_not_called()
