"""Model catalogue: documentation, assumptions, maths and validated parameter specs.

Served by GET /api/models and used by the engine to validate parameters, so the
documentation shown in the UI can never drift from what the backend accepts.
"""

def _p(name, type_, default, desc, **kw):
    return {"name": name, "type": type_, "default": default, "description": desc, **kw}

CATALOG: dict[str, dict] = {
    "linear-regression": dict(
        name="Linear Regression", kind="regression", needs_target=True, target_type="numeric",
        min_features=1, max_features=50,
        summary="Fits a straight line (or hyperplane) minimising the sum of squared residuals.",
        assumptions=["Linear relationship between features and target",
                     "Independent residuals with constant variance (homoscedasticity)",
                     "No severe multicollinearity between features",
                     "Residuals roughly normal (matters for inference, not for fitting)"],
        math=[r"y = mx + c",
              r"\hat{\beta}=\arg\min_{\beta}\sum_{i=1}^{n}\left(y_i-\beta_0-\mathbf{x}_i^{\top}\beta\right)^2",
              r"\hat{\beta}=(X^{\top}X)^{-1}X^{\top}y"],
        params=[]),
    "polynomial-regression": dict(
        name="Polynomial Regression", kind="regression", needs_target=True, target_type="numeric",
        min_features=1, max_features=1,
        summary="Linear regression on powers of a single predictor, capturing curved relationships.",
        assumptions=["One predictor with a smooth polynomial relationship to the target",
                     "High degrees overfit and extrapolate badly; compare train vs test error",
                     "Residuals independent with constant variance"],
        math=[r"y=\beta_0+\beta_1x+\beta_2x^2+\dots+\beta_nx^n",
              r"\hat{\beta}=(\Phi^{\top}\Phi)^{-1}\Phi^{\top}y,\quad \Phi_{ij}=x_i^{\,j}"],
        params=[_p("degree", "int", 2, "Polynomial degree n", min=1, max=8)]),
    "logistic-regression": dict(
        name="Logistic Regression", kind="classification", needs_target=True, target_type="categorical",
        min_features=1, max_features=50,
        summary="Models the probability of class membership with a sigmoid of a linear score (L2-regularised).",
        assumptions=["Log-odds are linear in the features",
                     "Observations independent; limited multicollinearity",
                     "Enough examples of every class (stratified split is used when possible)",
                     "Features are standardised by default so regularisation treats them equally"],
        math=[r"P(y=1\mid x)=\frac{1}{1+e^{-z}}",
              r"z=\beta_0+\beta_1x_1+\dots+\beta_px_p",
              r"\min_{\beta}\ \tfrac12\lVert\beta\rVert^2+C\sum_i\log\!\left(1+e^{-y_iz_i}\right)"],
        params=[_p("C", "float", 1.0, "Inverse regularisation strength", min=0.001, max=1000),
                _p("max_iter", "int", 1000, "Maximum solver iterations", min=50, max=5000)]),
    "decision-tree": dict(
        name="Decision Tree Regression", kind="regression", needs_target=True, target_type="numeric",
        min_features=1, max_features=50,
        summary="Recursively splits feature space; each leaf predicts the mean target of its samples.",
        assumptions=["No distributional assumptions; invariant to feature scaling",
                     "Piecewise-constant predictions: cannot extrapolate beyond the training range",
                     "Unconstrained trees overfit; limit depth / leaf size"],
        math=[r"\min_{j,s}\Big[\sum_{x_i\in R_1(j,s)}(y_i-\bar y_{R_1})^2+\sum_{x_i\in R_2(j,s)}(y_i-\bar y_{R_2})^2\Big]"],
        params=[_p("max_depth", "int_or_none", None, "Maximum depth (empty = unlimited)", min=1, max=30),
                _p("min_samples_split", "int", 2, "Minimum samples to split a node", min=2, max=100),
                _p("min_samples_leaf", "int", 1, "Minimum samples per leaf", min=1, max=100)]),
    "random-forest": dict(
        name="Random Forest Regression", kind="regression", needs_target=True, target_type="numeric",
        min_features=1, max_features=50,
        summary="Averages many decorrelated trees trained on bootstrap samples to reduce variance.",
        assumptions=["No distributional assumptions; invariant to feature scaling",
                     "Cannot extrapolate beyond the training range",
                     "Feature importances are impurity-based and can favour high-variance features"],
        math=[r"\hat{y}(x)=\frac{1}{B}\sum_{b=1}^{B}T_b(x)"],
        params=[_p("n_estimators", "int", 100, "Number of trees B", min=10, max=300),
                _p("max_depth", "int_or_none", None, "Maximum tree depth (empty = unlimited)", min=1, max=30),
                _p("min_samples_leaf", "int", 1, "Minimum samples per leaf", min=1, max=100)]),
    "kmeans": dict(
        name="K-Means Clustering", kind="clustering", needs_target=False, target_type=None,
        min_features=2, max_features=50, unsupervised=True,
        summary="Partitions observations into K clusters by minimising within-cluster squared distances.",
        assumptions=["Clusters are roughly spherical and similar in size",
                     "K must be chosen in advance (see the elbow chart)",
                     "Distance-based: features are standardised by default",
                     "Result depends on initialisation; random_state makes it reproducible"],
        math=[r"\min_{C}\sum_{k=1}^{K}\sum_{x_i\in C_k}\lVert x_i-\mu_k\rVert^2",
              r"\text{Minimise the within-cluster sum of squared distances.}"],
        params=[_p("n_clusters", "int", 3, "Number of clusters K", min=2, max=10),
                _p("n_init", "int", 10, "Number of random initialisations", min=1, max=50),
                _p("max_iter", "int", 300, "Maximum iterations per run", min=10, max=1000)]),
    "svr": dict(
        name="Support Vector Regression", kind="regression", needs_target=True, target_type="numeric",
        min_features=1, max_features=50,
        summary="Fits a function within an ε-tube of the data, penalising points outside it; kernels allow non-linearity.",
        assumptions=["Features and target are standardised internally (required for sensible kernels)",
                     "Sensitive to C, ε and kernel parameters",
                     "Training cost grows quickly with the number of rows"],
        math=[r"\min_{w,b,\xi,\xi^*}\ \tfrac12\lVert w\rVert^2+C\sum_i(\xi_i+\xi_i^*)",
              r"|y_i-f(x_i)|\le\varepsilon+\xi_i",
              r"K(x,x')=\exp\!\left(-\gamma\lVert x-x'\rVert^2\right)"],
        params=[_p("kernel", "choice", "rbf", "Kernel function", options=["rbf", "linear", "poly", "sigmoid"]),
                _p("C", "float", 1.0, "Regularisation parameter", min=0.01, max=1000),
                _p("epsilon", "float", 0.1, "ε-tube width (in standardised target units)", min=0.0, max=10),
                _p("gamma", "gamma", "scale", "Kernel coefficient: 'scale', 'auto' or a positive number"),
                _p("degree", "int", 3, "Degree (poly kernel only)", min=2, max=5)]),
    "pca": dict(
        name="Principal Component Analysis", kind="dimensionality", needs_target=False, target_type=None,
        min_features=2, max_features=50, unsupervised=True,
        summary="Projects data onto orthogonal directions of maximal variance. An optional label column only colours the plot.",
        assumptions=["Linear structure: components are linear combinations of features",
                     "Variance is treated as information; standardise when units differ",
                     "Components are not guaranteed to be interpretable"],
        math=[r"\Sigma v_j=\lambda_jv_j",
              r"\text{explained ratio}_j=\lambda_j/\sum_k\lambda_k",
              r"z=W^{\top}(x-\mu)"],
        params=[_p("n_components", "int", 2, "Number of components kept", min=1, max=50)]),
}
for _slug, _spec in CATALOG.items():
    _spec["slug"] = _slug
    _spec.setdefault("unsupervised", False)
