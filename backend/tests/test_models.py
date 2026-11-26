import numpy as np
import pytest
from sklearn.metrics import r2_score
from sqlalchemy import select

from app.core.seed import seed_defaults
from app.models import ModelExecution, PricingPlan
from tests.conftest import make_client, register


@pytest.fixture
def user(client):
    register(client)
    return client


def run(c, slug, data, features, target=None, **extra):
    body = {"data": {k: list(map(float, v)) if not isinstance(v[0], str) else v for k, v in data.items()},
            "feature_columns": features, **extra}
    if target:
        body["target_column"] = target
    return c.post(f"/api/models/{slug}", json=body)


def line_data(n=50, seed=0):
    rng = np.random.default_rng(seed)
    x = np.arange(n, dtype=float)
    return {"x": x, "y": 2 * x + 1 + rng.normal(0, 0.5, n)}


def test_catalog_is_public_and_documented(client):
    r = client.get("/api/models")
    assert r.status_code == 200
    models = r.json()["models"]
    assert len(models) == 8
    for m in models:
        assert m["assumptions"] and m["math"] and m["summary"]


def test_running_requires_auth(client):
    assert client.post("/api/models/linear-regression", json={}).status_code == 401
    assert client.get("/api/models/history").status_code == 401


def test_linear_regression_recovers_line_and_metrics_are_real(user):
    d = line_data()
    r = run(user, "linear-regression", d, ["x"], "y")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["details"]["coefficients"]["x"] == pytest.approx(2, abs=0.05)
    assert j["metrics"]["test"]["r2"] > 0.99
    assert j["split"]["train_size"] + j["split"]["test_size"] == 50 == j["n_rows_used"]
    # metrics must equal an independent recomputation from the returned predictions
    tp = j["test_predictions"]
    assert j["metrics"]["test"]["r2"] == pytest.approx(r2_score([t["actual"] for t in tp], [t["predicted"] for t in tp]))
    assert j["visualization"]["kind"] == "regression_curve" and len(j["visualization"]["curve"]) == 100
    assert j["equation_latex"][0].startswith("y = ")


def test_reproducible_with_random_state_and_varies_without(user):
    d = line_data()
    a = run(user, "linear-regression", d, ["x"], "y", random_state=1).json()
    b = run(user, "linear-regression", d, ["x"], "y", random_state=1).json()
    c = run(user, "linear-regression", d, ["x"], "y", random_state=2).json()
    assert a["metrics"] == b["metrics"] and a["test_predictions"] == b["test_predictions"]
    assert a["test_predictions"] != c["test_predictions"]


def test_multifeature_linear_and_prediction_rows(user):
    rng = np.random.default_rng(1)
    a, b = rng.normal(size=60), rng.normal(size=60)
    d = {"a": a, "b": b, "y": 3 * a - 2 * b + 5}
    j = run(user, "linear-regression", d, ["a", "b"], "y", predict_rows=[[1, 1], [0, 0]]).json()
    assert j["details"]["intercept"] == pytest.approx(5, abs=1e-6)
    assert [p["prediction"] for p in j["predictions"]] == pytest.approx([6, 5], abs=1e-6)
    assert j["visualization"]["kind"] == "actual_vs_predicted"


def test_polynomial_recovers_quadratic(user):
    x = np.linspace(-5, 5, 100)
    j = run(user, "polynomial-regression", {"x": x, "y": 1 + 2 * x - 0.5 * x**2}, ["x"], "y",
            params={"degree": 2}).json()
    c = j["details"]["coefficients"]
    assert j["details"]["intercept"] == pytest.approx(1, abs=1e-6)
    assert c["x^1"] == pytest.approx(2, abs=1e-6) and c["x^2"] == pytest.approx(-0.5, abs=1e-6)
    assert j["metrics"]["test"]["r2"] > 0.9999


def test_polynomial_rejects_multiple_features(user):
    d = {"a": np.arange(20.0), "b": np.arange(20.0), "y": np.arange(20.0)}
    assert run(user, "polynomial-regression", d, ["a", "b"], "y").status_code == 422


def test_logistic_regression_binary(user):
    rng = np.random.default_rng(0)
    x = np.vstack([rng.normal(0, 1, (100, 2)), rng.normal(4, 1, (100, 2))])
    y = ["a"] * 100 + ["b"] * 100
    d = {"f1": x[:, 0], "f2": x[:, 1], "cls": y}
    j = run(user, "logistic-regression", d, ["f1", "f2"], "cls", predict_rows=[[0, 0], [4, 4]]).json()
    t = j["metrics"]["test"]
    assert t["accuracy"] > 0.9 and t["roc_auc"] > 0.95
    cm = np.array(j["details"]["confusion_matrix"]["matrix"])
    assert cm.sum() == j["split"]["test_size"]
    assert j["split"]["stratified"] is True
    assert [p["prediction"] for p in j["predictions"]] == ["a", "b"]
    assert sum(j["predictions"][0]["probabilities"].values()) == pytest.approx(1)
    assert j["equation_latex"][0].startswith("z = ")


def test_logistic_regression_multiclass_and_numeric_labels(user):
    rng = np.random.default_rng(0)
    centers = [(0, 0), (6, 0), (0, 6)]
    x = np.vstack([rng.normal(c, 0.8, (40, 2)) for c in centers])
    y = [0] * 40 + [1] * 40 + [2] * 40
    j = run(user, "logistic-regression", {"f1": x[:, 0], "f2": x[:, 1], "cls": y}, ["f1", "f2"], "cls").json()
    assert j["details"]["classes"] == ["0", "1", "2"] and j["metrics"]["test"]["accuracy"] > 0.9
    assert j["metrics"]["test"]["roc_auc"] is None and j["metrics"]["test"]["average"] == "weighted"


@pytest.mark.parametrize("slug,params", [("decision-tree", {"max_depth": 8}),
                                          ("random-forest", {"n_estimators": 50}),
                                          ("svr", {"C": 10})])
def test_nonlinear_regressors_fit_quadratic(user, slug, params):
    x = np.linspace(-3, 3, 200)
    j = run(user, slug, {"x": x, "y": x**2}, ["x"], "y", params=params).json()
    assert j["metrics"]["test"]["r2"] > 0.9
    if slug == "random-forest":
        assert sum(j["details"]["feature_importances"].values()) == pytest.approx(1)
    if slug == "svr":
        assert j["details"]["n_support_vectors"] > 0


def test_kmeans_finds_blobs(user):
    rng = np.random.default_rng(0)
    pts = np.vstack([rng.normal(c, 0.5, (40, 2)) for c in [(0, 0), (10, 10), (0, 10)]])
    d = {"a": pts[:, 0], "b": pts[:, 1]}
    j = run(user, "kmeans", d, ["a", "b"], params={"n_clusters": 3}, predict_rows=[[10, 10]]).json()
    assert j["metrics"]["silhouette"] > 0.7
    assert sorted(j["details"]["cluster_sizes"]) == [40, 40, 40]
    assert j["split"] is None and len(j["visualization"]["elbow"]) >= 5
    assert j["visualization"]["projection"] == "raw" and len(j["predictions"]) == 1
    again = run(user, "kmeans", d, ["a", "b"], params={"n_clusters": 3}).json()
    assert again["labels"] == j["labels"]


def test_kmeans_with_many_features_uses_pca_projection(user):
    rng = np.random.default_rng(0)
    x = rng.normal(size=(60, 4))
    d = {f"f{i}": x[:, i] for i in range(4)}
    j = run(user, "kmeans", d, list(d), params={"n_clusters": 2}).json()
    assert j["visualization"]["projection"] == "pca" and j["visualization"]["x_label"].startswith("PC1")


def test_pca_variance_accounting(user):
    rng = np.random.default_rng(0)
    f1 = rng.normal(size=100)
    d = {"f1": f1, "f2": 2 * f1 + rng.normal(0, 0.05, 100), "f3": rng.normal(size=100)}
    j = run(user, "pca", d, ["f1", "f2", "f3"], params={"n_components": 2}).json()
    evr = j["details"]["explained_variance_ratio"]
    assert evr[0] > 0.5 and sum(evr) <= 1 + 1e-9
    assert j["details"]["cumulative_explained_variance"][-1] == pytest.approx(sum(evr))
    assert j["metrics"]["explained_variance_ratio_kept"] == pytest.approx(sum(evr))
    assert sum(s["variance_ratio"] for s in j["visualization"]["scree"]) == pytest.approx(1)
    assert len(j["visualization"]["points"]) == 100


def test_pca_with_all_components_reconstructs_exactly(user):
    rng = np.random.default_rng(0)
    d = {f"f{i}": rng.normal(size=30) for i in range(3)}
    j = run(user, "pca", d, list(d), params={"n_components": 3}).json()
    assert j["metrics"]["reconstruction_mse"] == pytest.approx(0, abs=1e-12)


@pytest.mark.parametrize("payload,fragment", [
    (dict(data={"x": ["a", "b"] * 10, "y": list(range(20))}, feature_columns=["x"], target_column="y"), "non-numeric"),
    (dict(data={"x": list(range(20)), "y": list(range(20))}, feature_columns=["nope"], target_column="y"), "not found"),
    (dict(data={"x": list(range(20)), "y": list(range(20))}, feature_columns=["x"], target_column="y", params={"bogus": 1}), "Unknown parameter"),
    (dict(data={"x": list(range(20)), "y": list(range(20))}, feature_columns=["x"], target_column="y", params={"degree": 99}), None),
    (dict(data={"x": list(range(20)), "y": list(range(20))}, feature_columns=["x"]), "target_column"),
    (dict(data={"x": list(range(5)), "y": list(range(5))}, feature_columns=["x"], target_column="y"), "usable rows"),
    (dict(data={"x": list(range(20))}, csv_text="x\n1", feature_columns=["x"], target_column="x"), "exactly one"),
    (dict(data={"x": list(range(20)), "y": list(range(20))}, feature_columns=["x"], target_column="x"), "cannot also be a feature"),
])
def test_input_validation_returns_422_with_clear_message(user, payload, fragment):
    slug = "polynomial-regression" if payload.get("params", {}).get("degree") else "linear-regression"
    r = user.post(f"/api/models/{slug}", json=payload)
    assert r.status_code == 422, r.text
    if fragment:
        assert fragment in r.json()["error"]["message"]


def test_param_range_enforced(user):
    d = line_data()
    r = run(user, "polynomial-regression", d, ["x"], "y", params={"degree": 99})
    assert r.status_code == 422 and "between 1 and 8" in r.json()["error"]["message"]
    assert run(user, "svr", d, ["x"], "y", params={"kernel": "evil"}).status_code == 422


def test_logistic_needs_two_classes(user):
    d = {"x": np.arange(20.0), "c": ["a"] * 20}
    r = run(user, "logistic-regression", d, ["x"], "c")
    assert r.status_code == 422 and "two distinct classes" in r.json()["error"]["message"]


def test_missing_values_dropped_or_rejected(user):
    x = list(range(30)); y = [2.0 * v for v in x]
    x[3] = None; y[10] = None
    body = {"data": {"x": x, "y": y}, "feature_columns": ["x"], "target_column": "y"}
    r = user.post("/api/models/linear-regression", json=body).json()
    assert r["n_rows_dropped"] == 2 and r["n_rows_used"] == 28
    assert user.post("/api/models/linear-regression", json={**body, "missing": "error"}).status_code == 422


def test_csv_text_upload_path_and_parse_csv(user):
    csv = "x,y\n" + "\n".join(f"{i},{3 * i + 1}" for i in range(30))
    p = user.post("/api/models/parse-csv", json={"csv_text": csv}).json()
    assert p["n_rows"] == 30 and [c["type"] for c in p["columns"]] == ["numeric", "numeric"]
    r = user.post("/api/models/linear-regression", json={"csv_text": csv, "feature_columns": ["x"], "target_column": "y"})
    assert r.status_code == 200 and r.json()["details"]["coefficients"]["x"] == pytest.approx(3)
    semi = csv.replace(",", ";")
    assert user.post("/api/models/linear-regression", json={"csv_text": semi, "feature_columns": ["x"], "target_column": "y"}).status_code == 200


def test_history_records_runs_and_failures_for_owner_only(user):
    run(user, "linear-regression", line_data(), ["x"], "y")
    run(user, "linear-regression", {"x": [1.0] * 3, "y": [1.0] * 3}, ["x"], "y")  # fails: too few rows
    h = user.get("/api/models/history").json()
    assert h["total"] == 2 and h["runs_today"] == 2
    assert [i["status"] for i in h["items"]] == ["error", "success"]  # newest first
    assert h["items"][1]["metrics"]["test"]["r2"] > 0.99 and "data" not in str(h["items"][1]["parameters"])
    other = make_client()
    register(other, email="bob@mathmail.org", name="Bob")
    assert other.get("/api/models/history").json()["total"] == 0


def test_daily_quota_enforced_from_plan_limits(user, db):
    seed_defaults(db)
    db.scalar(select(PricingPlan).where(PricingPlan.slug == "free")).limits = {"model_runs_per_day": 2}
    db.commit()
    d = line_data()
    assert run(user, "linear-regression", d, ["x"], "y").status_code == 200
    assert run(user, "linear-regression", d, ["x"], "y").status_code == 200
    r = run(user, "linear-regression", d, ["x"], "y")
    assert r.status_code == 429 and "limit" in r.json()["error"]["message"]
    assert db.query(ModelExecution).count() == 2


def test_plan_can_gate_models(user, db):
    seed_defaults(db)
    db.scalar(select(PricingPlan).where(PricingPlan.slug == "free")).limits = {"allowed_models": ["linear-regression"]}
    db.commit()
    assert run(user, "svr", line_data(), ["x"], "y").status_code == 403


def test_oversized_body_rejected(user):
    r = user.post("/api/models/parse-csv", json={"csv_text": "a\n" + "1\n" * 1_500_000})
    assert r.status_code == 413
