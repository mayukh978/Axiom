"""Scikit-learn modelling engine. Pure functions: no web or database code.

Every number returned is computed from the supplied data: nothing is estimated,
cached or fabricated. Supervised models are evaluated on a held-out test split
(and reported next to training metrics so over-fitting is visible).
"""
import csv
import io
import math
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from sklearn.compose import TransformedTargetRegressor
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import (accuracy_score, confusion_matrix, f1_score, mean_absolute_error,
                             mean_squared_error, precision_score, r2_score, recall_score,
                             roc_auc_score, silhouette_score)
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import PolynomialFeatures, StandardScaler
from sklearn.svm import SVR
from sklearn.tree import DecisionTreeRegressor

from app.ml.catalog import CATALOG

MAX_ROWS = 5000
MAX_COLS = 50
MIN_SUPERVISED_ROWS = 10


class ModelInputError(ValueError):
    """The request (data or parameters) is invalid; message is safe to show users."""


@dataclass
class RunConfig:
    features: list[str]
    target: str | None = None
    params: dict = field(default_factory=dict)
    test_size: float = 0.2
    random_state: int = 42
    standardize: bool = True
    missing: str = "drop"
    predict_rows: list[list[float]] | None = None


# ----------------------------------------------------------------- helpers
def clean(o):
    """Make a structure JSON-safe (numpy -> python, NaN/inf -> None)."""
    if isinstance(o, dict):
        return {str(k): clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, np.ndarray):
        return clean(o.tolist())
    if isinstance(o, np.bool_):
        return bool(o)
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, (float, np.floating)):
        f = float(o)
        return f if math.isfinite(f) else None
    return o


def _num(v: float) -> str:
    s = f"{v:.4g}"
    if "e" in s:
        mant, exp = s.split("e")
        s = f"{mant}\\times10^{{{int(exp)}}}"
    return s


def _linear_latex(lhs, intercept, coefs, var):
    s = f"{lhs} = {_num(intercept)}"
    for i, c in enumerate(coefs):
        s += f" {'+' if c >= 0 else '-'} {_num(abs(c))}{var(i)}"
    return s


# ------------------------------------------------------------ data loading
def load_dataframe(csv_text: str | None, data: dict | None) -> pd.DataFrame:
    if (csv_text is None) == (data is None):
        raise ModelInputError("Provide exactly one of 'csv_text' or 'data'")
    if csv_text is not None:
        text = csv_text.strip()
        if not text:
            raise ModelInputError("The CSV is empty")
        try:
            sep = csv.Sniffer().sniff(text[:4096], delimiters=",;\t").delimiter
        except csv.Error:
            sep = ","
        try:
            df = pd.read_csv(io.StringIO(text), sep=sep, nrows=MAX_ROWS + 1)
        except Exception as e:  # pandas raises many parser error types
            raise ModelInputError("Could not parse the CSV. Check delimiters and quoting.") from e
    else:
        if not data or len({len(v) for v in data.values()}) != 1:
            raise ModelInputError("All data columns must have the same, non-zero length")
        df = pd.DataFrame(data)
    df.columns = [str(c).strip() for c in df.columns]
    if df.empty:
        raise ModelInputError("The dataset has no rows")
    if len(df) > MAX_ROWS:
        raise ModelInputError(f"Datasets are limited to {MAX_ROWS} rows")
    if df.shape[1] > MAX_COLS:
        raise ModelInputError(f"Datasets are limited to {MAX_COLS} columns")
    return df


def describe_csv(csv_text: str) -> dict:
    df = load_dataframe(csv_text, None)
    cols = []
    for c in df.columns:
        num = pd.to_numeric(df[c], errors="coerce")
        numeric = bool((num.notna() | df[c].isna()).all()) and num.notna().any()
        cols.append({"name": c, "type": "numeric" if numeric else "text",
                     "n_missing": int(df[c].isna().sum()), "n_unique": int(df[c].nunique())})
    return clean({"n_rows": len(df), "columns": cols, "preview": df.head(5).astype(object).where(df.head(5).notna(), None).values.tolist()})


def _to_numeric(series: pd.Series, name: str) -> pd.Series:
    num = pd.to_numeric(series, errors="coerce")
    bad = num.isna() & series.notna()
    if bad.any():
        raise ModelInputError(f"Column '{name}' contains non-numeric values (e.g. {str(series[bad].iloc[0])[:30]!r})")
    if np.isinf(num.astype(float)).any():
        raise ModelInputError(f"Column '{name}' contains infinite values")
    return num.astype(float)


def prepare(df, features, target, missing, target_kind):
    if not features:
        raise ModelInputError("Select at least one feature column")
    if len(set(features)) != len(features):
        raise ModelInputError("Feature columns must be unique")
    for c in list(features) + ([target] if target else []):
        if c not in df.columns:
            raise ModelInputError(f"Column '{c}' was not found. Available columns: {', '.join(map(str, df.columns))}")
    if target and target in features:
        raise ModelInputError("The target column cannot also be a feature")
    sub = df[list(features) + ([target] if target else [])].copy()
    for c in features:
        sub[c] = _to_numeric(sub[c], c)
    if target_kind == "numeric":
        sub[target] = _to_numeric(sub[target], target)
    n0 = len(sub)
    mask = sub.isna().any(axis=1)
    if mask.any():
        if missing == "error":
            raise ModelInputError(f"{int(mask.sum())} row(s) contain missing values")
        sub = sub[~mask]
    sub = sub.reset_index(drop=True)
    y = None
    if target and target_kind == "label":
        s = sub[target]
        if pd.api.types.is_numeric_dtype(s) and (s == s.round()).all():
            s = s.astype(int)
        y = s.astype(str).str.strip()
    elif target:
        y = sub[target]
    return sub[list(features)].astype(float), y, n0 - len(sub)


def validate_params(spec: dict, params: dict) -> dict:
    known = {p["name"]: p for p in spec["params"]}
    unknown = set(params) - set(known)
    if unknown:
        raise ModelInputError(f"Unknown parameter(s) for {spec['name']}: {', '.join(sorted(unknown))}")
    out = {}
    for name, p in known.items():
        v = params.get(name, p["default"])
        t = p["type"]
        isnum = isinstance(v, (int, float)) and not isinstance(v, bool)
        if t == "int_or_none" and v is None:
            out[name] = None
            continue
        if t == "choice":
            if v not in p["options"]:
                raise ModelInputError(f"'{name}' must be one of {p['options']}")
        elif t == "gamma":
            if not (v in ("scale", "auto") or (isnum and math.isfinite(v) and v > 0)):
                raise ModelInputError("'gamma' must be 'scale', 'auto' or a positive number")
        elif t in ("int", "int_or_none"):
            if not (isnum and float(v).is_integer()) or not (p["min"] <= v <= p["max"]):
                raise ModelInputError(f"'{name}' must be an integer between {p['min']} and {p['max']}")
            v = int(v)
        elif t == "float":
            if not isnum or not math.isfinite(v) or not (p["min"] <= v <= p["max"]):
                raise ModelInputError(f"'{name}' must be a number between {p['min']} and {p['max']}")
            v = float(v)
        out[name] = v
    return out


def _predict_matrix(cfg: RunConfig, n_features: int):
    if not cfg.predict_rows:
        return None
    try:
        arr = np.array(cfg.predict_rows, dtype=float)
    except ValueError:
        raise ModelInputError("predict_rows must be a rectangular list of numbers")
    if arr.ndim != 2 or arr.shape[1] != n_features:
        raise ModelInputError(f"Each predict_rows entry needs exactly {n_features} value(s)")
    if not np.isfinite(arr).all():
        raise ModelInputError("predict_rows must contain finite numbers only")
    return arr


def _split(X, y, cfg, stratify=False):
    n = len(X)
    n_test = max(2, math.ceil(n * cfg.test_size))
    if n < MIN_SUPERVISED_ROWS or n - n_test < 3:
        raise ModelInputError(f"At least {MIN_SUPERVISED_ROWS} usable rows are required (found {n})")
    strat = None
    if stratify:
        counts = y.value_counts()
        if len(counts) < 2:
            raise ModelInputError("The target column must contain at least two distinct classes")
        if counts.min() >= 2 and n_test >= len(counts) and n - n_test >= len(counts):
            strat = y.values
    Xtr, Xte, ytr, yte = train_test_split(X.values, y.values, test_size=n_test,
                                          random_state=cfg.random_state, stratify=strat)
    split = {"train_size": len(Xtr), "test_size": len(Xte), "random_state": cfg.random_state,
             "stratified": strat is not None}
    return Xtr, Xte, ytr, yte, split


def _reg_metrics(y, p):
    mse = mean_squared_error(y, p)
    return {"r2": r2_score(y, p) if len(y) >= 2 and np.var(y) > 0 else None,
            "mae": mean_absolute_error(y, p), "rmse": math.sqrt(mse), "mse": mse, "n": len(y)}


# -------------------------------------------------------------- regression
def _regression(cfg, params, X, y, est, details_fn, preprocessing, equation_fn=None):
    Xtr, Xte, ytr, yte, split = _split(X, y, cfg)
    if "degree" in params and len(Xtr) <= params["degree"]:
        raise ModelInputError("Not enough training rows for this polynomial degree")
    est.fit(Xtr, ytr)
    ptr, pte = est.predict(Xtr), est.predict(Xte)
    nf = X.shape[1]
    if nf == 1:
        grid = np.linspace(X.values.min(), X.values.max(), 100).reshape(-1, 1)
        viz = {"kind": "regression_curve", "x_label": cfg.features[0], "y_label": cfg.target,
               "train": [{"x": a, "y": b} for a, b in zip(Xtr[:, 0], ytr)],
               "test": [{"x": a, "y": b} for a, b in zip(Xte[:, 0], yte)],
               "curve": [{"x": a, "y": b} for a, b in zip(grid[:, 0], est.predict(grid))]}
    else:
        viz = {"kind": "actual_vs_predicted", "x_label": f"Actual {cfg.target}", "y_label": f"Predicted {cfg.target}",
               "points": [{"x": a, "y": b} for a, b in zip(yte, pte)]}
    out = {"split": split, "preprocessing": preprocessing,
           "metrics": {"train": _reg_metrics(ytr, ptr), "test": _reg_metrics(yte, pte)},
           "details": details_fn(est), "visualization": viz,
           "test_predictions": [{"actual": a, "predicted": b, "residual": a - b} for a, b in zip(yte, pte)]}
    if equation_fn:
        out["equation_latex"] = equation_fn(est)
    new = _predict_matrix(cfg, nf)
    if new is not None:
        out["predictions"] = [{"input": r.tolist(), "prediction": v} for r, v in zip(new, est.predict(new))]
    return out


def _linear(cfg, params, X, y):
    def details(e):
        return {"intercept": e.intercept_, "coefficients": dict(zip(cfg.features, e.coef_))}

    def eq(e):
        if len(e.coef_) == 1:
            return [f"y = {_num(e.coef_[0])}x {'+' if e.intercept_ >= 0 else '-'} {_num(abs(e.intercept_))}"]
        return [_linear_latex("y", e.intercept_, e.coef_, lambda i: f"x_{{{i + 1}}}")]
    return _regression(cfg, params, X, y, LinearRegression(), details,
                       "None (ordinary least squares is scale-invariant)", eq)


def _polynomial(cfg, params, X, y):
    est = make_pipeline(PolynomialFeatures(params["degree"], include_bias=False), LinearRegression())

    def details(e):
        lr = e[-1]
        return {"intercept": lr.intercept_, "coefficients": {f"x^{i + 1}": c for i, c in enumerate(lr.coef_)}}

    def eq(e):
        lr = e[-1]
        v = lambda i: "x" if i == 0 else f"x^{{{i + 1}}}"
        return [_linear_latex("y", lr.intercept_, lr.coef_, v)]
    return _regression(cfg, params, X, y, est, details, "Polynomial expansion of the raw feature", eq)


def _tree(cfg, params, X, y):
    est = DecisionTreeRegressor(**params, random_state=cfg.random_state)
    return _regression(cfg, params, X, y, est,
                       lambda e: {"feature_importances": dict(zip(cfg.features, e.feature_importances_)),
                                  "depth": e.get_depth(), "n_leaves": e.get_n_leaves()},
                       "None (trees are scale-invariant)")


def _forest(cfg, params, X, y):
    est = RandomForestRegressor(**params, random_state=cfg.random_state, n_jobs=1)
    return _regression(cfg, params, X, y, est,
                       lambda e: {"feature_importances": dict(zip(cfg.features, e.feature_importances_)),
                                  "n_estimators": e.n_estimators},
                       "None (trees are scale-invariant)")


def _svr(cfg, params, X, y):
    est = TransformedTargetRegressor(
        regressor=make_pipeline(StandardScaler(), SVR(**params)), transformer=StandardScaler())
    return _regression(cfg, params, X, y, est,
                       lambda e: {"n_support_vectors": int(e.regressor_.named_steps["svr"].support_.shape[0]),
                                  "kernel": params["kernel"]},
                       "Features and target standardised (fit on the training split only)")


# ---------------------------------------------------------- classification
def _logistic(cfg, params, X, y):
    Xtr, Xte, ytr, yte, split = _split(X, y, cfg, stratify=True)
    if len(set(ytr)) < 2:
        raise ModelInputError("The training split contains only one class; add more data or reduce test_size")
    lr = LogisticRegression(C=params["C"], max_iter=params["max_iter"], random_state=cfg.random_state)
    est = make_pipeline(StandardScaler(), lr) if cfg.standardize else lr
    est.fit(Xtr, ytr)
    classes = list(lr.classes_)
    binary = len(classes) == 2
    ptr, pte = est.predict(Xtr), est.predict(Xte)
    proba = est.predict_proba(Xte)

    avg = "binary" if binary else "weighted"
    kw = {"average": avg, "zero_division": 0, **({"pos_label": classes[1]} if binary else {})}
    test = {"accuracy": accuracy_score(yte, pte), "precision": precision_score(yte, pte, **kw),
            "recall": recall_score(yte, pte, **kw), "f1": f1_score(yte, pte, **kw),
            "average": avg, "n": len(yte),
            "roc_auc": roc_auc_score((yte == classes[1]).astype(int), proba[:, 1]) if binary and len(set(yte)) == 2 else None}
    metrics = {"train": {"accuracy": accuracy_score(ytr, ptr), "n": len(ytr)}, "test": test}

    coef, icpt = lr.coef_, lr.intercept_
    if cfg.standardize:  # convert back to original feature units
        sc = est[0]
        icpt = icpt - (coef * sc.mean_ / sc.scale_).sum(axis=1)
        coef = coef / sc.scale_
    labels = [classes[1]] if binary else classes
    per_class = [{"class": c, "intercept": icpt[i], "coefficients": dict(zip(cfg.features, coef[i]))}
                 for i, c in enumerate(labels)]
    cm = confusion_matrix(yte, pte, labels=classes)
    details = {"classes": classes, "positive_class": classes[1] if binary else None, "per_class": per_class,
               "confusion_matrix": {"labels": classes, "matrix": cm.tolist()}}

    nf = X.shape[1]
    if binary and nf == 1:
        grid = np.linspace(X.values.min(), X.values.max(), 100).reshape(-1, 1)
        viz = {"kind": "logistic_curve", "x_label": cfg.features[0], "y_label": f"P(y = {classes[1]})",
               "points": [{"x": a, "y": float(b == classes[1])} for a, b in zip(Xte[:, 0], yte)],
               "curve": [{"x": a, "y": b} for a, b in zip(grid[:, 0], est.predict_proba(grid)[:, 1])]}
    else:
        idx = {c: i for i, c in enumerate(classes)}
        viz = {"kind": "classification_scatter", "x_label": cfg.features[0],
               "y_label": cfg.features[1] if nf > 1 else "Class index",
               "note": "Only the first two features are plotted" if nf > 2 else None,
               "points": [{"x": r[0], "y": r[1] if nf > 1 else idx[a], "actual": a, "predicted": p}
                          for r, a, p in zip(Xte, yte, pte)]}
    out = {"split": split, "metrics": metrics, "details": details, "visualization": viz,
           "preprocessing": "Features standardised (fit on training split)" if cfg.standardize else "None",
           "test_predictions": [{"actual": a, "predicted": p, "probabilities": dict(zip(classes, map(float, pr)))}
                                for a, p, pr in zip(yte, pte, proba)]}
    if binary:
        out["equation_latex"] = [_linear_latex("z", icpt[0], coef[0], lambda i: f"x_{{{i + 1}}}"),
                                 r"P(y=1\mid x)=\frac{1}{1+e^{-z}}"]
    new = _predict_matrix(cfg, nf)
    if new is not None:
        out["predictions"] = [{"input": r.tolist(), "prediction": p, "probabilities": dict(zip(classes, map(float, pr)))}
                              for r, p, pr in zip(new, est.predict(new), est.predict_proba(new))]
    return out


# ------------------------------------------------------------- unsupervised
def _kmeans(cfg, params, X, y):
    n, k = len(X), params["n_clusters"]
    if n < max(5, k + 1):
        raise ModelInputError(f"At least {max(5, k + 1)} usable rows are needed for {k} clusters")
    scaler = StandardScaler().fit(X.values) if cfg.standardize else None
    Z = scaler.transform(X.values) if scaler else X.values
    km = KMeans(n_clusters=k, n_init=params["n_init"], max_iter=params["max_iter"],
                random_state=cfg.random_state).fit(Z)
    labels = km.labels_
    centers = scaler.inverse_transform(km.cluster_centers_) if scaler else km.cluster_centers_
    n_found = len(set(labels))
    sil = silhouette_score(Z, labels) if 2 <= n_found <= n - 1 else None
    elbow = [{"k": kk, "inertia": KMeans(n_clusters=kk, n_init=params["n_init"], max_iter=params["max_iter"],
                                          random_state=cfg.random_state).fit(Z).inertia_}
             for kk in range(2, min(10, n - 1) + 1)]
    nf = X.shape[1]
    if nf == 2:
        pts, cents, xl, yl, proj = X.values, centers, cfg.features[0], cfg.features[1], "raw"
    else:
        p2 = PCA(n_components=2, random_state=cfg.random_state).fit(Z)
        pts, cents = p2.transform(Z), p2.transform(km.cluster_centers_)
        proj = "pca"
        xl, yl = f"PC1 ({p2.explained_variance_ratio_[0] * 100:.1f}%)", f"PC2 ({p2.explained_variance_ratio_[1] * 100:.1f}%)"
    sizes = np.bincount(labels, minlength=k)
    out = {"split": None, "preprocessing": "Features standardised" if scaler else "None",
           "metrics": {"inertia": km.inertia_, "inertia_space": "standardised" if scaler else "original",
                       "silhouette": sil, "n_iter": km.n_iter_, "n": n},
           "details": {"cluster_sizes": sizes.tolist(),
                       "centroids": [{"cluster": i, "size": int(sizes[i]), "center": dict(zip(cfg.features, centers[i]))}
                                     for i in range(k)]},
           "visualization": {"kind": "clusters", "projection": proj, "x_label": xl, "y_label": yl,
                             "points": [{"x": a, "y": b, "cluster": int(c)} for (a, b), c in zip(pts, labels)],
                             "centroids": [{"x": a, "y": b, "cluster": i} for i, (a, b) in enumerate(cents)],
                             "elbow": elbow},
           "labels": labels.tolist()}
    new = _predict_matrix(cfg, nf)
    if new is not None:
        newz = scaler.transform(new) if scaler else new
        out["predictions"] = [{"input": r.tolist(), "cluster": int(c)} for r, c in zip(new, km.predict(newz))]
    return out


def _pca(cfg, params, X, y):
    n, p = X.shape
    nc = params["n_components"]
    if n < 3 or nc > min(n, p):
        raise ModelInputError(f"n_components must not exceed min(rows, features) = {min(n, p)}")
    scaler = StandardScaler().fit(X.values) if cfg.standardize else None
    Z = scaler.transform(X.values) if scaler else X.values
    full = PCA(n_components=min(n, p)).fit(Z)
    W = full.components_[:nc]
    scores = (Z - full.mean_) @ W.T
    recon_mse = float(np.mean((Z - (scores @ W + full.mean_)) ** 2))
    evr = full.explained_variance_ratio_
    cum = np.cumsum(evr[:nc])
    groups = y.tolist() if y is not None else [None] * n
    xl = f"PC1 ({evr[0] * 100:.1f}%)"
    yl = f"PC2 ({evr[1] * 100:.1f}%)" if nc > 1 else "(single component)"
    out = {"split": None, "preprocessing": "Features standardised" if scaler else "Mean-centred only",
           "metrics": {"explained_variance_ratio_kept": float(cum[-1]), "reconstruction_mse": recon_mse,
                       "reconstruction_space": "standardised" if scaler else "original", "n": n},
           "details": {"explained_variance_ratio": evr[:nc], "cumulative_explained_variance": cum,
                       "explained_variance": full.explained_variance_[:nc],
                       "loadings": [{"component": f"PC{i + 1}", "loadings": dict(zip(cfg.features, W[i]))} for i in range(nc)]},
           "visualization": {"kind": "pca_scatter", "x_label": xl, "y_label": yl,
                             "points": [{"x": s[0], "y": s[1] if nc > 1 else 0.0, "group": g} for s, g in zip(scores, groups)],
                             "scree": [{"component": f"PC{i + 1}", "variance_ratio": v, "cumulative": c}
                                       for i, (v, c) in enumerate(zip(evr, np.cumsum(evr)))]}}
    new = _predict_matrix(cfg, p)
    if new is not None:
        nz = scaler.transform(new) if scaler else new
        out["predictions"] = [{"input": r.tolist(), "components": ((r2 - full.mean_) @ W.T).tolist()}
                              for r, r2 in zip(new, nz)]
    return out


HANDLERS = {"linear-regression": _linear, "polynomial-regression": _polynomial,
            "logistic-regression": _logistic, "decision-tree": _tree, "random-forest": _forest,
            "kmeans": _kmeans, "svr": _svr, "pca": _pca}


def execute(slug: str, df: pd.DataFrame, cfg: RunConfig) -> dict:
    spec = CATALOG.get(slug)
    if spec is None:
        raise ModelInputError("Unknown model")
    params = validate_params(spec, cfg.params)
    nf = len(cfg.features)
    if not spec["min_features"] <= nf <= spec["max_features"]:
        raise ModelInputError(f"{spec['name']} needs between {spec['min_features']} and "
                              f"{spec['max_features']} feature column(s)")
    if spec["needs_target"] and not cfg.target:
        raise ModelInputError("'target_column' is required for this model")
    if cfg.target and slug == "kmeans":
        raise ModelInputError("K-Means is unsupervised and does not use a target column")
    kind = {"regression": "numeric", "classification": "label"}.get(spec["kind"], "label" if cfg.target else None)
    X, y, dropped = prepare(df, cfg.features, cfg.target, cfg.missing, kind)
    res = HANDLERS[slug](cfg, params, X, y)
    return clean({"model": slug, "name": spec["name"], "kind": spec["kind"],
                  "feature_columns": cfg.features, "target_column": cfg.target,
                  "n_rows_used": len(X), "n_rows_dropped": dropped, "random_state": cfg.random_state,
                  "parameters": params, **res})
