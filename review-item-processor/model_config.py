"""
Model configuration and capabilities.

This module centralizes all model-specific settings including:
- Pricing information
- Feature support (document block, citations, caching)
- Model metadata
"""

from __future__ import annotations
from dataclasses import dataclass, replace
from typing import Optional
import logging

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ModelConfig:
    """Model configuration and capabilities"""
    
    model_id: str
    display_name: str
    input_per_1k: float
    output_per_1k: float
    supports_document_block: bool
    supports_citation: bool
    supports_caching: bool
    notes: Optional[str] = None
    supports_sampling: bool = True
    requires_preserved_thinking: bool = False
    long_context_threshold: Optional[int] = None
    long_context_input_per_1k: Optional[float] = None
    long_context_output_per_1k: Optional[float] = None

    def estimate_cost(self, usage: dict) -> tuple[float, float]:
        """Estimate uncached token cost for one model call (USD).

        Haiku 5.5's long-context rate applies to the whole call, not just
        the tokens above the threshold. Cache tokens count toward that tier.
        This is a token-rate estimate, not a reconciliation of the AWS bill.
        """
        input_tokens = usage.get("inputTokens", 0)
        output_tokens = usage.get("outputTokens", 0)
        prompt_tokens = (
            input_tokens
            + usage.get("cacheReadInputTokens", 0)
            + usage.get("cacheWriteInputTokens", 0)
        )
        input_rate, output_rate = self.input_per_1k, self.output_per_1k
        if self.long_context_threshold and prompt_tokens > self.long_context_threshold:
            input_rate = self.long_context_input_per_1k
            output_rate = self.long_context_output_per_1k
        return input_tokens / 1000 * input_rate, output_tokens / 1000 * output_rate
    
    @property
    def base_model_id(self) -> str:
        """Get base model ID without region prefix"""
        if "." in self.model_id:
            return self.model_id.split(".", 1)[-1]
        return self.model_id
    
    @staticmethod
    def create(model_id: str) -> ModelConfig:
        """
        Factory method to create ModelConfig.
        
        Handles cross-region inference profiles (us.xxx, eu.xxx, etc.)
        
        Args:
            model_id: Bedrock model ID
            
        Returns:
            ModelConfig instance
        """
        # Direct match
        if model_id in _MODEL_REGISTRY:
            return _MODEL_REGISTRY[model_id]
        
        # Try base model ID (cross-region inference)
        if "." in model_id:
            base_model_id = model_id.split(".", 1)[-1]
            if base_model_id in _MODEL_REGISTRY:
                return replace(_MODEL_REGISTRY[base_model_id], model_id=model_id)
        
        # Fallback
        logger.warning(f"Model config not found for {model_id}, using defaults")
        return _DEFAULT_CONFIG


# ========================================
# Model Registry
# ========================================

# Global Standard inference base token rates (USD / 1K tokens), checked 2026-12-07.
# https://platform.claude.com/docs/en/about-claude/pricing
# https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html
_MODEL_REGISTRY = {
    "anthropic.claude-haiku-5-5": ModelConfig(
        model_id="anthropic.claude-haiku-5-5",
        display_name="Claude Haiku 5.5",
        input_per_1k=0.0001,
        output_per_1k=0.0005,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
        supports_sampling=False,
        requires_preserved_thinking=True,
        long_context_threshold=100000,
        long_context_input_per_1k=0.0005,
        long_context_output_per_1k=0.0025,
    ),
    "anthropic.claude-sonnet-5-5": ModelConfig(
        model_id="anthropic.claude-sonnet-5-5",
        display_name="Claude Sonnet 5.5",
        input_per_1k=0.002,
        output_per_1k=0.01,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
        supports_sampling=False,
        requires_preserved_thinking=True,
    ),
    "anthropic.claude-opus-5-5": ModelConfig(
        model_id="anthropic.claude-opus-5-5",
        display_name="Claude Opus 5.5",
        input_per_1k=0.004,
        output_per_1k=0.02,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
        supports_sampling=False,
        requires_preserved_thinking=True,
    ),
    # Claude 3.7 Sonnet
    "us.anthropic.claude-3-7-sonnet-20250219-v1:0": ModelConfig(
        model_id="us.anthropic.claude-3-7-sonnet-20250219-v1:0",
        display_name="Claude 3.7 Sonnet (US)",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "anthropic.claude-3-7-sonnet-20250219-v1:0": ModelConfig(
        model_id="anthropic.claude-3-7-sonnet-20250219-v1:0",
        display_name="Claude 3.7 Sonnet",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    # Claude 4 Sonnet
    "global.anthropic.claude-sonnet-4-20250514-v1:0": ModelConfig(
        model_id="global.anthropic.claude-sonnet-4-20250514-v1:0",
        display_name="Claude 4 Sonnet (Global)",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "us.anthropic.claude-sonnet-4-20250514-v1:0": ModelConfig(
        model_id="us.anthropic.claude-sonnet-4-20250514-v1:0",
        display_name="Claude 4 Sonnet (US)",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "eu.anthropic.claude-sonnet-4-20250514-v1:0": ModelConfig(
        model_id="eu.anthropic.claude-sonnet-4-20250514-v1:0",
        display_name="Claude 4 Sonnet (EU)",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "apac.anthropic.claude-sonnet-4-20250514-v1:0": ModelConfig(
        model_id="apac.anthropic.claude-sonnet-4-20250514-v1:0",
        display_name="Claude 4 Sonnet (APAC)",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "anthropic.claude-sonnet-4-20250514-v1:0": ModelConfig(
        model_id="anthropic.claude-sonnet-4-20250514-v1:0",
        display_name="Claude 4 Sonnet",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    # Claude 4.5 Sonnet
    "global.anthropic.claude-sonnet-4-5-20250929-v1:0": ModelConfig(
        model_id="global.anthropic.claude-sonnet-4-5-20250929-v1:0",
        display_name="Claude 4.5 Sonnet (Global)",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "us.anthropic.claude-sonnet-4-5-20250929-v1:0": ModelConfig(
        model_id="us.anthropic.claude-sonnet-4-5-20250929-v1:0",
        display_name="Claude 4.5 Sonnet (US)",
        input_per_1k=0.0033,
        output_per_1k=0.0165,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "eu.anthropic.claude-sonnet-4-5-20250929-v1:0": ModelConfig(
        model_id="eu.anthropic.claude-sonnet-4-5-20250929-v1:0",
        display_name="Claude 4.5 Sonnet (EU)",
        input_per_1k=0.0033,
        output_per_1k=0.0165,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "jp.anthropic.claude-sonnet-4-5-20250929-v1:0": ModelConfig(
        model_id="jp.anthropic.claude-sonnet-4-5-20250929-v1:0",
        display_name="Claude 4.5 Sonnet (JP)",
        input_per_1k=0.0033,
        output_per_1k=0.0165,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "anthropic.claude-sonnet-4-5-20250929-v1:0": ModelConfig(
        model_id="anthropic.claude-sonnet-4-5-20250929-v1:0",
        display_name="Claude 4.5 Sonnet",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    # Claude 4.5 Opus
    "global.anthropic.claude-opus-4-5-20251101-v1:0": ModelConfig(
        model_id="global.anthropic.claude-opus-4-5-20251101-v1:0",
        display_name="Claude 4.5 Opus (Global)",
        input_per_1k=0.005,
        output_per_1k=0.025,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    # Claude Sonnet 4.6
    "global.anthropic.claude-sonnet-4-6": ModelConfig(
        model_id="global.anthropic.claude-sonnet-4-6",
        display_name="Claude Sonnet 4.6 (Global)",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    "us.anthropic.claude-sonnet-4-6": ModelConfig(
        model_id="us.anthropic.claude-sonnet-4-6",
        display_name="Claude Sonnet 4.6 (US)",
        input_per_1k=0.0033,
        output_per_1k=0.0165,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    "eu.anthropic.claude-sonnet-4-6": ModelConfig(
        model_id="eu.anthropic.claude-sonnet-4-6",
        display_name="Claude Sonnet 4.6 (EU)",
        input_per_1k=0.0033,
        output_per_1k=0.0165,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    "jp.anthropic.claude-sonnet-4-6": ModelConfig(
        model_id="jp.anthropic.claude-sonnet-4-6",
        display_name="Claude Sonnet 4.6 (JP)",
        input_per_1k=0.0033,
        output_per_1k=0.0165,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    "au.anthropic.claude-sonnet-4-6": ModelConfig(
        model_id="au.anthropic.claude-sonnet-4-6",
        display_name="Claude Sonnet 4.6 (AU)",
        input_per_1k=0.0033,
        output_per_1k=0.0165,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    "anthropic.claude-sonnet-4-6": ModelConfig(
        model_id="anthropic.claude-sonnet-4-6",
        display_name="Claude Sonnet 4.6",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    # Claude Opus 4.6
    "global.anthropic.claude-opus-4-6-v1": ModelConfig(
        model_id="global.anthropic.claude-opus-4-6-v1",
        display_name="Claude Opus 4.6 (Global)",
        input_per_1k=0.005,
        output_per_1k=0.025,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    # Claude 4 Opus
    "anthropic.claude-opus-4-20250514-v1:0": ModelConfig(
        model_id="anthropic.claude-opus-4-20250514-v1:0",
        display_name="Claude 4 Opus",
        input_per_1k=0.015,
        output_per_1k=0.075,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    # Claude 3.5 Sonnet
    "anthropic.claude-3-5-sonnet-20241022-v2:0": ModelConfig(
        model_id="anthropic.claude-3-5-sonnet-20241022-v2:0",
        display_name="Claude 3.5 Sonnet v2",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),
    
    "anthropic.claude-3-5-sonnet-20240620-v1:0": ModelConfig(
        model_id="anthropic.claude-3-5-sonnet-20240620-v1:0",
        display_name="Claude 3.5 Sonnet v1",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=False,
        supports_caching=True,
    ),
    
    # Claude Haiku 4.5 (also used by cross-region inference profiles)
    "anthropic.claude-haiku-4-5-20251001-v1:0": ModelConfig(
        model_id="anthropic.claude-haiku-4-5-20251001-v1:0",
        display_name="Claude Haiku 4.5",
        input_per_1k=0.001,
        output_per_1k=0.005,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=True,
    ),

    # Claude 3.5 Haiku
    "anthropic.claude-3-5-haiku-20241022-v1:0": ModelConfig(
        model_id="anthropic.claude-3-5-haiku-20241022-v1:0",
        display_name="Claude 3.5 Haiku",
        input_per_1k=0.001,
        output_per_1k=0.005,
        supports_document_block=True,
        supports_citation=False,
        supports_caching=True,
    ),
    
    # Claude 3 Opus
    "anthropic.claude-3-opus-20240229-v1:0": ModelConfig(
        model_id="anthropic.claude-3-opus-20240229-v1:0",
        display_name="Claude 3 Opus",
        input_per_1k=0.015,
        output_per_1k=0.075,
        supports_document_block=True,
        supports_citation=False,
        supports_caching=True,
    ),
    
    # Claude 3 Sonnet
    "anthropic.claude-3-sonnet-20240229-v1:0": ModelConfig(
        model_id="anthropic.claude-3-sonnet-20240229-v1:0",
        display_name="Claude 3 Sonnet",
        input_per_1k=0.003,
        output_per_1k=0.015,
        supports_document_block=True,
        supports_citation=False,
        supports_caching=True,
    ),
    
    # Claude 3 Haiku
    "anthropic.claude-3-haiku-20240307-v1:0": ModelConfig(
        model_id="anthropic.claude-3-haiku-20240307-v1:0",
        display_name="Claude 3 Haiku",
        input_per_1k=0.00025,
        output_per_1k=0.00125,
        supports_document_block=True,
        supports_citation=False,
        supports_caching=True,
    ),
    
    # Nova Premier
    "us.amazon.nova-premier-v1:0": ModelConfig(
        model_id="us.amazon.nova-premier-v1:0",
        display_name="Amazon Nova Premier",
        input_per_1k=0.0025,
        output_per_1k=0.0125,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=False,
    ),
    
    "amazon.nova-premier-v1:0": ModelConfig(
        model_id="amazon.nova-premier-v1:0",
        display_name="Amazon Nova Premier",
        input_per_1k=0.0025,
        output_per_1k=0.0125,
        supports_document_block=True,
        supports_citation=True,
        supports_caching=False,
    ),
    
    # Nova 2 Omni
    "us.amazon.nova-2-omni-v1:0": ModelConfig(
        model_id="us.amazon.nova-2-omni-v1:0",
        display_name="Amazon Nova 2 Omni",
        input_per_1k=0.0003,
        output_per_1k=0.0025,
        supports_document_block=True,
        supports_citation=False,
        supports_caching=False,
        notes="Supports document block but not citations (causes InternalServerException)",
    ),
    
    "amazon.nova-2-omni-v1:0": ModelConfig(
        model_id="amazon.nova-2-omni-v1:0",
        display_name="Amazon Nova 2 Omni",
        input_per_1k=0.0003,
        output_per_1k=0.0025,
        supports_document_block=True,
        supports_citation=False,
        supports_caching=False,
        notes="Supports document block but not citations (causes InternalServerException)",
    ),
}

_DEFAULT_CONFIG = ModelConfig(
    model_id="unknown",
    display_name="Unknown Model",
    input_per_1k=0.0,
    output_per_1k=0.0,
    supports_document_block=False,
    supports_citation=False,
    supports_caching=False,
)
