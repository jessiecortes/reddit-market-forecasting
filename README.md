# Reddit Market Forecasting

A FastAPI and browser dashboard for exploring changes in discussion volume, engagement, sentiment, and keyword prevalence across subreddits. The original project combined Reddit ingestion and DistilBERT scoring with a keyword radar, hourly alerts, and a post feed.

## Run the portfolio demo

From this directory in a Python 3.11 virtual environment:

```sh
python -m pip install -r requirements.txt
python -m uvicorn market_intel_web:app --host 127.0.0.1 --port 8020
```

Open [the local dashboard](http://127.0.0.1:8020), then run a snapshot. The demo generates clearly labeled examples for the entered terms and runs them through the aggregation pipeline. Example scores are preset. It requires no accounts, API keys, Reddit connection, or model downloads for the dashboard.

- `POST /api/snapshot` returns the same signals used by the dashboard.
- [market_intel_engine.py](market_intel_engine.py) handles collection, keyword scoring, volume alerts, and community summaries.
- [market_intel_web.py](market_intel_web.py) contains the FastAPI routes and optional live integrations.

## Optional live mode

Install `praw`, `transformers`, and the appropriate PyTorch distribution. Set `MARKET_INTEL_MODE=live` with `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, and `REDDIT_USER_AGENT` in your environment. DistilBERT downloads weights on its first live use. Live collection retains posts only when the title or body contains a requested term or phrase. Sparse results can produce an empty evidence panel. Live integrations were excluded from the demo verification.

Keyword scores and volume alerts are exploratory measures. Synthetic scores demonstrate the pipeline and provide no evidence of sentiment accuracy or real market demand.

The demo smoke test verified 64 fictional posts across two communities, including the hourly signal series, keyword ranking, and dashboard route.

## Local Qwen

Chat, chart explanations, and the topic planner use Ollama on port 11434. The default model runs on CPU and is `qwen2.5:1.5b`. Set `OLLAMA_MODEL` to select another installed model. When Ollama is unavailable, the planner and chart explanations use rule-based results.

To use a separate local Ollama server, set `MARKET_INTEL_OLLAMA_PORT` and `OLLAMA_MODEL` before starting the dashboard. The installed SSD test model is `qwen2.5:0.5b` in `E:/Ollama/models`, served on port 11435. Set `MARKET_INTEL_OLLAMA_GPU=auto` to let Ollama use the GPU. On this machine, the GPU-backed 0.5B planner completed the sample teacher-research brief in 13.3 seconds.

## Research brief

[Dashboard design and peer-reviewed sources](DESIGN.md).

### Codex

The live dashboard uses Fieldnote's automatic tagging and concordance engine in the browser. It indexes each retained post title and up to 8,000 characters of body text. The index shows tag assignments and lets you open matching passages. Copilot receives up to six excerpts from posts in the current sample plus aggregate metrics. The full Codex corpus stays out of the prompt.

### Google Trends forecast

Pick a Codex tag or type a term under Google Trends forecast. The server uses the original notebook's pytrends connector, five years of weekly history, and NeuralProphet with 8-, 13-, or 26-week horizons and at least 14 lags. It holds out the same number of complete weeks as the chosen forecast length, compares mean absolute error against a flat forecast, then trains again on all complete weeks. Google scores are relative search interest, not search counts. The live Python environment needs pytrends and neuralprophet.
The forecast card compares the next four projected weeks with the last four observed weeks and flags weak signals. The flat comparison is shown only in the forecast test details. Live alerts check the active Reddit search every two minutes while the tab is visible. Use Check now for an immediate check, or turn automatic checks off in the alert panel.

### Bring your own API keys

Open Connections to connect OpenAI, Claude, OpenRouter, Grok, or Gemini. Use Find models to choose a chat model, then save and test it. Choose Local Qwen to disconnect cloud AI. Reddit accepts a read-only app client ID and secret plus an optional user agent. Personal Reddit credentials override the server default only for the browser session. The server keeps keys in memory for up to eight hours and uses an HTTP-only session cookie. Cloud AI processes your question, search metrics, and selected excerpts and may incur provider charges.
