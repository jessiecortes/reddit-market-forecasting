from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import numpy as np
import pandas as pd
from dotenv import load_dotenv
from sklearn.feature_extraction.text import CountVectorizer


load_dotenv()


@dataclass
class MarketConfig:
    subreddits: list[str]
    keywords: list[str]
    posts_per_subreddit: int = 120
    timeframe_hours: int = 48


_SENTIMENT_PIPELINE = None


def _get_sentiment_pipeline():
    from transformers import pipeline

    global _SENTIMENT_PIPELINE
    if _SENTIMENT_PIPELINE is None:
        _SENTIMENT_PIPELINE = pipeline(
            "sentiment-analysis",
            model="distilbert/distilbert-base-uncased-finetuned-sst-2-english",
        )
    return _SENTIMENT_PIPELINE


def _create_reddit_client(credentials=None):
    import praw

    client_id = credentials.client_id if credentials else os.getenv("REDDIT_CLIENT_ID", "")
    client_secret = credentials.client_secret if credentials else os.getenv("REDDIT_CLIENT_SECRET", "")
    user_agent = credentials.user_agent if credentials else os.getenv("REDDIT_USER_AGENT", "reddit-market-intelligence/1.0")

    if not client_id or not client_secret:
        raise ValueError("Missing REDDIT_CLIENT_ID or REDDIT_CLIENT_SECRET in environment.")

    return praw.Reddit(
        client_id=client_id,
        client_secret=client_secret,
        user_agent=user_agent,
    )


def _normalize_text(text: str) -> str:
    text = text or ""
    text = re.sub(r"http\S+|www\.\S+", " ", text)
    text = re.sub(r"[^a-zA-Z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip().lower()


def _signed_sentiment(text: str) -> float:
    if not text:
        return 0.0
    sentiment = _get_sentiment_pipeline()(text[:512], truncation=True)[0]
    score = float(sentiment["score"])
    return score if sentiment["label"].upper() == "POSITIVE" else -score


def term_pattern(term: str) -> str:
    return rf"\b{re.escape(term)}\b"


def collect_reddit_posts(config: MarketConfig, credentials=None) -> pd.DataFrame:
    reddit = _create_reddit_client(credentials)
    rows: list[dict[str, Any]] = []
    terms = list(dict.fromkeys(filter(None, map(_normalize_text, config.keywords))))
    if not terms:
        return pd.DataFrame()
    query = " OR ".join(f'"{term}"' for term in terms)
    patterns = [re.compile(term_pattern(term)) for term in terms]

    for subreddit_name in config.subreddits:
        subreddit = reddit.subreddit(subreddit_name)
        for post in subreddit.search(query, sort="new", limit=config.posts_per_subreddit, time_filter="month"):
            title = post.title or ""
            body = post.selftext or ""
            text = _normalize_text(f"{title} {body}")
            if not any(pattern.search(text) for pattern in patterns):
                continue

            rows.append({
                "subreddit": subreddit_name,
                "post_id": post.id,
                "created_utc": datetime.fromtimestamp(post.created_utc, tz=timezone.utc),
                "title": title,
                "selftext": body,
                "full_text": text,
                "engagement": int(post.score) + int(post.num_comments),
            })
            time.sleep(0.05)

    if not rows:
        return pd.DataFrame()

    df = pd.DataFrame(rows).drop_duplicates(subset="post_id").copy()
    df["sentiment"] = df["full_text"].map(_signed_sentiment)
    df["created_utc"] = pd.to_datetime(df["created_utc"], utc=True)
    return df


def extract_keyword_radar(df: pd.DataFrame, top_k: int = 20, *, fixture_terms: list[str] | None = None) -> pd.DataFrame:
    columns = ["keyword", "mentions", "sentiment_mean", "engagement_mean", "opportunity_score"]
    if df.empty:
        return pd.DataFrame(columns=columns)

    if fixture_terms is None:
        if len(df) < 3:
            return pd.DataFrame(columns=columns)
        vectorizer = CountVectorizer(stop_words="english", ngram_range=(1, 2), min_df=2, max_df=0.9, binary=True)
        try:
            matrix = vectorizer.fit_transform(df["full_text"].fillna(""))
        except ValueError as exc:
            if "empty vocabulary" not in str(exc) and "After pruning" not in str(exc):
                raise
            return pd.DataFrame(columns=columns)
        counts = np.asarray(matrix.sum(axis=0)).ravel()
        terms = pd.DataFrame({"keyword": vectorizer.get_feature_names_out(), "mentions": counts})
        candidates = terms.sort_values("mentions", ascending=False).head(top_k)["keyword"]
    else:
        candidates = list(dict.fromkeys(filter(None, map(_normalize_text, fixture_terms))))[:top_k]

    rows = []
    for keyword in candidates:
        matches = df.loc[df["full_text"].str.contains(term_pattern(keyword), na=False)]
        if matches.empty:
            continue
        sentiment = float(matches["sentiment"].mean())
        engagement = float(matches["engagement"].mean())
        rows.append((keyword, len(matches), sentiment, engagement,
                     len(matches) * (sentiment + 1) * np.log1p(max(engagement, 0))))
    return pd.DataFrame(rows, columns=columns).sort_values("opportunity_score", ascending=False).reset_index(drop=True)


def compute_market_signals(df: pd.DataFrame, radar: pd.DataFrame) -> dict[str, Any]:
    if df.empty:
        return {
            "kpis": {
                "posts": 0,
                "subreddits": 0,
                "avg_sentiment": 0.0,
                "avg_engagement": 0.0,
            },
            "alerts": [],
        }

    recent = df.sort_values("created_utc").copy()
    recent["hour"] = recent["created_utc"].dt.floor("h")
    hourly = recent.groupby("hour", as_index=False).agg(posts=("post_id", "count"), sentiment=("sentiment", "mean"))
    if len(hourly) > 1:
        hourly["post_delta"] = hourly["posts"].diff().fillna(0)
        post_z = (hourly["posts"] - hourly["posts"].mean()) / (hourly["posts"].std(ddof=0) + 1e-9)
        hourly["post_z"] = post_z
    else:
        hourly["post_delta"] = 0
        hourly["post_z"] = 0

    alerts: list[dict[str, Any]] = []
    for row in hourly.tail(8).itertuples(index=False):
        if row.post_z >= 2.0:
            alerts.append(
                {
                    "type": "Volume Spike",
                    "timestamp": row.hour.isoformat(),
                    "detail": f"{row.posts} matching posts in one hour, above the sample's usual hourly count.",
                }
            )

    if not radar.empty:
        top = radar.iloc[0]
        matching = df.loc[df["full_text"].str.contains(term_pattern(top.keyword), na=False)]
        alerts.append(
            {
                "type": "Opportunity Keyword",
                "timestamp": matching["created_utc"].max().isoformat(),
                "detail": f"{top.keyword} ranks first among sampled terms and appears in {top.mentions} matching posts.",
            }
        )

    return {
        "kpis": {
            "posts": int(len(df)),
            "subreddits": int(df["subreddit"].nunique()),
            "avg_sentiment": float(df["sentiment"].mean()),
            "avg_engagement": float(df["engagement"].mean()),
        },
        "hourly": hourly,
        "alerts": alerts,
    }



def demo_posts(config: MarketConfig) -> pd.DataFrame:
    """Build fictional, pre-scored posts so the analytics run without credentials."""
    rows = []
    start = pd.Timestamp("2026-01-09T09:00:00Z")
    for i, community in enumerate(config.subreddits):
        for j in range(min(config.posts_per_subreddit, 24 + i * 5 % 9)):
            theme = (i + j) % 3
            keyword = config.keywords[j % len(config.keywords)] if config.keywords else "research"
            title = f"Synthetic example {j + 1} for {keyword}"
            rows.append({
                "subreddit": community, "post_id": f"demo-{i}-{j}",
                "created_utc": start + pd.Timedelta(hours=(j + i) % 22),
                "title": title, "selftext": "", "full_text": _normalize_text(keyword),
                "engagement": 2 + (j * 7 + i) % 27,
                "sentiment": (0.75, -0.65, 0.1)[theme],
            })
    return pd.DataFrame(rows)


def build_market_snapshot(config: MarketConfig, *, demo=False, reddit_credentials=None) -> dict[str, Any]:
    df = demo_posts(config) if demo else collect_reddit_posts(config, reddit_credentials)
    radar = extract_keyword_radar(df, fixture_terms=config.keywords if demo else None)
    signals = compute_market_signals(df, radar)

    subreddit_summary = (
        df.groupby("subreddit", as_index=False)
        .agg(posts=("post_id", "count"), sentiment=("sentiment", "mean"), engagement=("engagement", "mean"))
        .sort_values("posts", ascending=False)
        if not df.empty
        else pd.DataFrame(columns=["subreddit", "posts", "sentiment", "engagement"])
    )

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "config": config,
        "posts": df,
        "keyword_radar": radar,
        "subreddit_summary": subreddit_summary,
        "signals": signals,
    }
