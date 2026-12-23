"""Every English sentence a result carries, under a stable code for translation.

Placeholders name the fields that hold the values: in the warning itself, or in
the parameters documented beside the code. Codes are part of the protocol: add
new ones, never change the meaning of an existing one. The list is repeated in
docs/architecture/worker-protocol.md and a test keeps the two equal.
"""

TEXTS = {
    # Assumptions
    "assume.mean_interval": "The confidence interval assumes independent observations and an approximately "
                            "normal sampling distribution of the mean.",
    "assume.correlation_kinds": "Pearson measures linear association; Spearman measures monotonic association.",
    "assume.correlation_not_causation": "Correlation does not establish causation.",
    "assume.linear_form": "The model is linear in its parameters and its form is adequate.",
    "assume.errors_independent_exact_x": "Errors are independent with zero mean; predictors are known exactly.",
    "assume.equal_error_variance": "All responses have the same error variance.",
    "assume.error_variance_weights": "Error variances follow the stated weights.",
    "assume.normal_errors": "Intervals and p-values further assume normally distributed errors.",
    "assume.p_not_importance": "A p-value or interval says nothing about the practical or scientific "
                               "importance of an effect.",
    "assume.no_extrapolation": "A polynomial must not be extrapolated beyond the data.",
    "assume.fit_form_exact_x": "The model form is adequate and predictors are known exactly.",
    "assume.fit_errors_weights": "Errors are independent with zero mean and follow the stated weights.",
    "assume.fit_linear_intervals": "Intervals use a linear approximation and can be poor for strongly "
                                   "nonlinear models.",
    "assume.fit_local_minimum": "Only a local minimum is found; other starting values may give another one.",
    "assume.independent_observations": "Independent observations.",
    "assume.mean_normal": "The mean is approximately normally distributed.",
    "assume.independent_pairs": "Pairs are independent of each other.",
    "assume.mean_difference_normal": "The mean difference is approximately normally distributed.",
    "assume.independent_samples": "Independent observations in independent samples.",
    "assume.sample_means_normal": "Each sample mean is approximately normally distributed.",
    "assume.equal_variances_two": "Both populations have the same variance.",
    "assume.normal_within_groups": "Approximately normal errors within each group.",
    "assume.equal_variances_groups": "Equal variances in all groups.",
    "assume.independent_categories": "Independent observations, each in one category.",
    "assume.expected_counts": "Expected counts are large enough (at least about 5) for the approximation.",
    "assume.normality_not_proven": "A large p-value does not show that the data are normal; small samples "
                                   "cannot reveal much, and very large ones reveal trivial departures.",
    "assume.ranks_compare_distributions": "It compares distributions; it is a test of medians only if their "
                                          "shapes are equal.",
    "assume.pairs": "Pairs are independent.",
    "assume.symmetric_differences": "Differences are symmetric about their median.",
    # Methods and definitions
    "quantile.type7": "linear interpolation of order statistics (type 7)",
    "interval.student_t_sample": "Student t, n-1 degrees of freedom, from the sample standard deviation (ddof 1)",
    "weights.relative_weight": "relative weights; the residual variance is estimated from the data",
    "weights.sigma_absolute": "weight = 1/sigma^2; sigma is the known standard deviation of each response, "
                              "so it alone sets the parameter uncertainties",
    "weights.sigma_relative": "weight = 1/sigma^2; sigma is known only up to a common factor estimated from "
                              "the data",
    "confidence.normal_known_sigma": "normal quantile (known sigma)",
    "confidence.student_t": "Student t with {degreesOfFreedom} degrees of freedom",
    "confidence.normal_known_sigma_linearised": "normal quantile (known sigma); linear approximation at the "
                                                "solution",
    "confidence.student_t_linearised": "Student t with {degreesOfFreedom} degrees of freedom; linear "
                                       "approximation at the solution",
    "r_squared.centred": "1 - RSS/TSS about the (weighted) mean",
    "r_squared.uncentred": "uncentred: 1 - RSS/sum(w*y^2), because there is no intercept",
    "r_squared.nonlinear": "1 - RSS/TSS about the (weighted) mean; descriptive only for a nonlinear model",
    "condition.scaled_columns": "2-norm of the weighted design matrix; 'conditionNumber' after scaling each "
                                "column to unit length",
    "solver.cholesky_decimal": "normal equations, Cholesky, 60-digit decimal",
    "solver.least_squares": "SciPy least_squares ({solverMethod}), analytic derivatives",
    # Curve fit convergence: SciPy's termination messages
    "convergence.max_evaluations": "The maximum number of function evaluations is exceeded.",
    "convergence.gtol": "`gtol` termination condition is satisfied.",
    "convergence.ftol": "`ftol` termination condition is satisfied.",
    "convergence.xtol": "`xtol` termination condition is satisfied.",
    "convergence.ftol_xtol": "Both `ftol` and `xtol` termination conditions are satisfied.",
    "starting.given": "given",
    "starting.log_linear": "derived from a linear fit on transformed values",
    "not_converged.not_finite": "the model is not finite at the last values",
    "not_converged.evaluation_limit": "the evaluation limit was reached",
    "not_converged.not_minimum": "the solver stopped away from a minimum",
    # Tests
    "effect.cohen_d": "Cohen d",
    "effect.cohen_d_paired": "Cohen d_z",
    "effect.cohen_d_pooled": "Cohen d (pooled)",
    "effect.hedges_g": "Hedges g",
    "effect.eta_squared": "eta squared",
    "effect.omega_squared": "omega squared",
    "effect.cohen_w": "Cohen w",
    "effect.cramer_v": "Cramer V",
    "effect.skewness": "skewness",
    "effect.excess_kurtosis": "excess kurtosis",
    "effect.rank_biserial": "rank-biserial correlation",
    "effect.rank_biserial_paired": "matched-pairs rank-biserial correlation",
    "effect.epsilon_squared": "epsilon squared",
    "effect_method.noncentral_t": "noncentral t interval",
    "effect_method.small_sample_correction": "d with small-sample correction",
    "effect_method.noncentral_f": "noncentral F interval",
    "effect_method.less_biased": "less biased; floored at 0",
    "effect_method.noncentral_chi_square": "noncentral chi-square interval",
    "effect_method.fisher_z": "approximate Fisher z interval",
    "effect_method.no_interval": "no interval is provided",
    "test_method.exact": "exact",
    "test_method.exact_permutation": "exact permutation (tied ranks)",
    "test_method.normal_approximation_ties_continuity": "normal approximation with tie and continuity "
                                                        "corrections",
    "test_method.normal_approximation_ties": "normal approximation with tie correction",
    "variant.student": "Student (equal variances)",
    "variant.welch": "Welch",
    "estimate.mean_minus_mu": "mean - mu",
    "estimate.mean_of_differences": "mean of {first} - {second}",
    "estimate.difference_of_means": "mean of {first} - mean of {second}",
    "estimate.hodges_lehmann": "Hodges-Lehmann shift, {first} - {second}",
    "estimate.median_of_differences": "median of {first} - {second}",
    "zero_handling.removed": "zero differences are removed (Wilcoxon)",
    "interpretation.p_value": "A p-value measures how compatible the data are with the null hypothesis under "
                              "the stated assumptions. It does not measure the size or importance of an effect.",
    # Warnings of describe (columns[].warningCodes)
    "describe.no_finite_values": "No finite values.",
    "describe.too_few_values": "At least two values are needed for spread and intervals.",
    # Warnings: the key is the warning's messageCode, or its code if it has none
    "analysis.zero_variance_response": "The response is constant; R squared is undefined.",
    "analysis.exact_fit": "The fit is exact; estimated uncertainties are zero.",
    "analysis.ill_conditioned": "The predictors are nearly collinear; small changes in the data can change "
                                "coefficients greatly.",
    "fit.ill_conditioned": "Parameters are strongly correlated; their values are poorly determined.",
    "fit.at_bound": "{parameters} ended on a bound; the covariance and intervals are not valid for it.",
    "analysis.few_degrees_of_freedom": "Only {degreesOfFreedom} residual degrees of freedom.",
    "analysis.rows_excluded": "{count} rows with missing or non-finite values were excluded.",
    "analysis.predictor_uncertainty_ignored": "Predictor uncertainties are not used; predictors are treated "
                                              "as exact.",
    "analysis.response_uncertainty_unused": "The response has an uncertainty that this unweighted fit does "
                                            "not use.",
    "test_note.shapiro_approximate": "Above 5000 values the Shapiro-Wilk p-value is approximate.",
    "test_note.dagostino_rough": "The D'Agostino-Pearson approximation is rough below 20 values.",
    "test_note.kruskal_small_groups": "Some groups have fewer than 5 values; the chi-square approximation is "
                                      "rough.",
    "analysis.small_expected_counts": "{count} expected counts are below 5.",
    "pipeline.kept_undefined": "{count} rows with an undefined condition were kept.",
    "expression.row_error": "{error} in {count} rows: their result is missing.",
    "pipeline.uncertainty_not_propagated": "No uncertainty is propagated to '{column}'.",
    "pipeline.still_missing": "'{column}': {count} values stay missing.",
    "pipeline.normalised": "'{column}' = (value - {shift}) / {scale}.",
    "pipeline.missing_skipped": "'{column}' ignores {count} missing or non-finite values.",
    "pipeline.rows_renumbered.groups": "Rows are now groups in order of first appearance; members are listed "
                                       "in 'groups'.",
    "pipeline.rows_renumbered.resample": "Rows are now the resampling points (linear interpolation).",
    "pipeline.unused_right_rows": "{count} rows of '{input}' were not used.",
    "pipeline.multiple_matches": "Some rows match several rows and are repeated.",
    "pipeline.no_extrapolation": "'{column}': {count} points outside the data are missing.",
    "pipeline.outlier_bounds": "Values outside [{low}, {high}] are flagged, not removed.",
    "pipeline.uncertainty_dropped": "'{column}' no longer has its uncertainty column '{uncertaintyColumn}'.",
    "import.encoding_guess.no_bom": "No byte order mark; {encoding} is a guess.",
    "import.encoding_guess.cp949": "Not valid UTF-8; CP949 decodes the file.",
    "import.delimiter_uncertain": "No delimiter splits the rows consistently.",
    "import.delimiter_ambiguous": "Several delimiters fit this file.",
    "import.decimal_mixed": "Both decimal points and decimal commas occur.",
    "import.decimal_or_thousands": "Commas may be thousands separators; they are read as decimal commas.",
    "import.units_row": "The second row looks like a row of units.",
    "import.header_uncertain": "All columns are text; the first row may or may not be a header.",
    "import.column_renamed": "Column {position} is named '{column}'.",
    "import.leading_zero": "'{column}' has leading zeros and is kept as text.",
    "import.mostly_numeric": "'{column}' is mostly numeric; {count} values are not numbers.",
    "import.values_set_missing": "'{column}': {count} values that are not {type} were read as missing.",
    "import.possible_missing_token": "'{column}' contains values that often mean missing.",
    "import.rows_excluded": "{count} rows with a wrong field count were excluded.",
    "import.empty_rows": "Empty sheet rows were not imported.",
    "import.blank_lines": "{count} blank lines contain no record.",
    "import.comments": "{count} leading lines start with '{prefix}'.",
    "import.quoted_comma": "Quoted values contain commas between digits.",
    "import.decimal_or_delimiter": "These may be two integer columns or one column with decimal commas.",
    "import.formula_without_value": "Some formulas have no saved result and are read as missing.",
    "import.cell_errors": "Some cells hold spreadsheet errors.",
    "import.sheet": "The workbook has several sheets.",
    "plot.error_bar_cut": "{count} error bars reach zero or below and are cut off by the log {axis} axis.",
    "plot.empty_cells": "{count} grid points have no value and stay blank.",
    "plot.no_contours": "No contour level lies within the data.",
    "plot.band_cut": "Part of the band reaches zero or below and is not drawn there.",
    "plot.out_of_range": "{count} values of series {series} in panel {panel} lie outside the axis limits and "
                         "are not visible.",
    "plot.pgfplots_unicode": "The labels need XeLaTeX or LuaLaTeX with a suitable font (for Hangul, kotex).",
    # Errors inside derive and filter expressions (errorCode of expression.row_error)
    "expression_error.division_by_zero": "division by zero",
    "expression_error.domain": "domain error",
    "expression_error.overflow": "overflow",
    "expression_error.underflow": "underflow",
    "expression_error.not_finite_argument": "non-finite argument",
    "expression_error.log_non_positive": "logarithm of a non-positive number",
    "expression_error.not_a_number": "result is not a number",
    "expression_error.invalid_digits": "invalid number of digits",
    "expression_error.range": "math range error",
    "expression_error.infinity_to_integer": "cannot convert float infinity to integer",
    # Any other error: the English text is in the warning's 'error'.
    "expression_error.other": "{error}",
}

_BY_TEXT = {text: code for code, text in TEXTS.items()}


def render(code, fields=None):
    """The English sentence of a code."""
    values = {k: ", ".join(map(str, v)) if isinstance(v, list) else v for k, v in (fields or {}).items()}
    return TEXTS[code].format(**values)


def listed(*codes):
    """(sentences, codes), for the parallel lists of a result."""
    return [TEXTS[c] for c in codes], list(codes)


def coded(key, code, fields=None):
    """{key: sentence, keyCode: code}."""
    return {key: render(code, fields), f"{key}Code": code}


def warning(code, message_code=None, **fields):
    """A warning; message_code tells apart the sentences that share one code."""
    out = {"code": code, "message": render(message_code or code, fields), **fields}
    if message_code:
        out["messageCode"] = message_code
    return out


def expression_error(message):
    code = _BY_TEXT.get(message, "")
    return code if code.startswith("expression_error.") else "expression_error.other"
