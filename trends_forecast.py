from __future__ import annotations

from functools import lru_cache
from threading import Lock
from time import time

import numpy as np
import pandas as pd


DEFAULT_HORIZON = 8
LAGS = 14
_FORECAST_LOCK = Lock()


class ForecastUnavailable(Exception):
    pass


def _load_interest(term: str, region: str) -> pd.DataFrame:
    try:
        from pytrends.request import TrendReq
    except ImportError as exc:
        raise ForecastUnavailable("The Google Trends connector is missing from this Python environment.") from exc

    try:
        client = TrendReq(hl="en-US", tz=0, timeout=(5, 12))
        client.build_payload([term], timeframe="today 5-y", geo=region)
        data = client.interest_over_time()
    except Exception as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        detail = f" (HTTP {status})" if status else ""
        raise ForecastUnavailable(f"Google Trends did not return data{detail}. Try again in a few minutes.") from exc

    if data.empty or term not in data:
        raise ForecastUnavailable("Google Trends has no history for this term. Try a broader phrase.")
    if "isPartial" in data:
        data = data.loc[~data["isPartial"].eq(True)]
    observed = data[term].rename("y").rename_axis("ds").reset_index().sort_values("ds")
    if len(observed) < 80 or observed["y"].nunique() < 3 or observed["y"].gt(0).sum() < 20:
        raise ForecastUnavailable("Google Trends has too few usable readings. Try a broader term or region.")
    if not observed["ds"].diff().dropna().eq(pd.Timedelta(weeks=1)).all():
        raise ForecastUnavailable("Google returned a series with gaps or a non-weekly interval. Try the search again.")
    return observed


def _fit_and_predict(observed: pd.DataFrame, freq: str, horizon: int) -> pd.DataFrame:
    try:
        from neuralprophet import NeuralProphet, set_random_seed
    except ImportError as exc:
        raise ForecastUnavailable("NeuralProphet is missing from this Python environment.") from exc

    set_random_seed(42)
    model = NeuralProphet(
        n_lags=max(LAGS, horizon),
        n_forecasts=horizon,
        yearly_seasonality=len(observed) >= 104,
        weekly_seasonality=False,
        daily_seasonality=False,
        learning_rate=0.01,
        epochs=120,
        collect_metrics=False,
    )
    model.fit(observed, freq=freq, progress=None)
    future = model.make_future_dataframe(observed, periods=horizon)
    forecast = model.predict(future).loc[lambda frame: frame["ds"] > observed["ds"].max()]
    forecast = forecast.sort_values("ds").reset_index(drop=True)
    if len(forecast) != horizon:
        raise ForecastUnavailable(f"NeuralProphet did not return all {horizon} forecast weeks.")
    predictions = np.array([forecast.loc[i, f"yhat{i + 1}"] for i in range(horizon)], dtype=float)
    if not np.isfinite(predictions).all():
        raise ForecastUnavailable("NeuralProphet did not return usable forecasts for this term.")
    return pd.DataFrame({"ds": forecast["ds"], "y": predictions.clip(0, 100)})


def _points(frame: pd.DataFrame) -> list[dict]:
    return [{"date": row.ds.date().isoformat(), "value": round(float(row.y), 1)}
            for row in frame.itertuples(index=False)]


@lru_cache(maxsize=16)
def _forecast(term: str, region: str, horizon: int, cache_window: int) -> dict:
    observed = _load_interest(term, region)
    freq = pd.infer_freq(observed["ds"])
    train = observed.iloc[:-horizon]
    held_out = observed.iloc[-horizon:]
    validation = _fit_and_predict(train, freq, horizon)
    if list(validation["ds"]) != list(held_out["ds"]):
        raise ForecastUnavailable("The forecast and test dates did not line up.")
    expected = held_out["y"].to_numpy()
    model_error = float(np.mean(np.abs(validation["y"].to_numpy() - expected)))
    flat_error = float(np.mean(np.abs(train["y"].iloc[-1] - expected)))
    return {
        "term": term, "region": region, "history": _points(observed),
        "forecast": _points(_fit_and_predict(observed, freq, horizon)),
        "test_weeks": horizon, "model_error": round(model_error, 1), "flat_error": round(flat_error, 1),
        "beats_flat": model_error < flat_error,
    }


def forecast_search_interest(term: str, region: str, horizon: int = DEFAULT_HORIZON) -> dict:
    if not _FORECAST_LOCK.acquire(blocking=False):
        raise ForecastUnavailable("A forecast is already running. Try again when it finishes.")
    try:
        return _forecast(term, region, horizon, int(time()) // 3600)
    finally:
        _FORECAST_LOCK.release()
