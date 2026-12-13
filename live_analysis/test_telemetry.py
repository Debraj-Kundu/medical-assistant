import os
import unittest
from unittest.mock import patch

from telemetry import _llm_cost_from_metrics


class LlmCostTest(unittest.TestCase):
    def test_gpt41_cost_uses_cached_input_rate_separately(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("OPENAI_GPT41_INPUT_PRICE_PER_1M", None)
            os.environ.pop("OPENAI_GPT41_CACHED_INPUT_PRICE_PER_1M", None)
            os.environ.pop("OPENAI_GPT41_OUTPUT_PRICE_PER_1M", None)
            result = _llm_cost_from_metrics({
                "metadata": {"model_provider": "openai", "model_name": "gpt-4.1"},
                "prompt_tokens": 1_000,
                "prompt_cached_tokens": 200,
                "completion_tokens": 100,
            })

        self.assertEqual(result["status"], "estimated")
        self.assertEqual(result["input_tokens"], 1_000)
        self.assertEqual(result["input_cached_tokens"], 200)
        self.assertEqual(result["output_tokens"], 100)
        self.assertEqual(result["cost_usd"], 0.0025)

    def test_invalid_price_override_falls_back_without_failing_telemetry(self):
        with patch.dict(os.environ, {
            "OPENAI_GPT41_INPUT_PRICE_PER_1M": "not-a-number",
            "OPENAI_GPT41_CACHED_INPUT_PRICE_PER_1M": "0.50",
            "OPENAI_GPT41_OUTPUT_PRICE_PER_1M": "8.00",
        }):
            result = _llm_cost_from_metrics({
                "metadata": {"model_provider": "openai", "model_name": "gpt-4.1"},
                "prompt_tokens": 1_000,
                "prompt_cached_tokens": 0,
                "completion_tokens": 0,
            })

        self.assertEqual(result["cost_usd"], 0.002)


if __name__ == "__main__":
    unittest.main()
