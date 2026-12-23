# Litcius Data Analysis user guide

[한국어](data-analysis.ko.md) · [Litcius TeX user guide](README.md)

Litcius Data Analysis takes a measurement file to the numbers, tables and figures
your manuscript includes, and records how each one was made. It works without a
network or an account. It is a separate program from Litcius TeX. The interface is
in English or Korean.

## Contents

1. [Install](#1-install)
2. [The screen](#2-the-screen)
3. [A first analysis: from CSV to figure](#3-a-first-analysis-from-csv-to-figure)
4. [Importing data](#4-importing-data)
5. [Working on data with pipelines](#5-working-on-data-with-pipelines)
6. [Statistics, tests and fits](#6-statistics-tests-and-fits)
7. [Figures](#7-figures)
8. [Putting results in a manuscript](#8-putting-results-in-a-manuscript)
9. [When the data change](#9-when-the-data-change)
10. [Before submitting: snapshots and checks](#10-before-submitting-snapshots-and-checks)
11. [Where files are kept](#11-where-files-are-kept)
12. [Troubleshooting](#12-troubleshooting)
13. [Known limits](#13-known-limits)

## 1. Install

For installation, the unsigned-installer warning and the files of each release,
see the [installation guide](install.md). Python is included.

## 2. The screen

At the start, choose **New workspace** or **Open a workspace**. A workspace is an
ordinary folder. **Theme** and **Language** are on the start screen.

In an open workspace you see:

- **The toolbar**: the button back to the start screen, **Regenerate all**,
  **Impact**, **Before submitting**, **Check for changes** (look at the files in
  the folder again) and the log panel button.
- **The list on the left**: **Import data**, **New pipeline** and **New figure**,
  then **Datasets**, **Pipelines**, **Figures** and **Results**.
- **The middle**: what you chose. A dataset has the tabs **Data**, **Columns and
  units** and **Analysis**.

Items in the list show a state.

| State | Meaning |
| --- | --- |
| Current | Matches the present inputs and settings. |
| Stale | An input changed after it was made. |
| Failed | The last run failed. The earlier files are kept. |
| Missing | The file is not there. |
| Conflict | A published file was edited outside the application. |

## 3. A first analysis: from CSV to figure

Hot water cools in a room at 22 °C. You wrote down the temperature every two
minutes, with a thermometer good to about 0.1 °C. Save this as `cooling.csv`. The
second line holds the units.

```
time,temperature,temperature_err
min,degC,degC
0,80.11,0.1
2,73.76,0.1
4,68.52,0.1
6,63.51,0.1
8,59.25,0.1
10,55.39,0.1
12,51.64,0.1
14,48.73,0.1
16,45.79,0.1
18,43.40,0.1
20,41.20,0.1
22,38.95,0.1
24,37.37,0.1
26,35.63,0.1
28,34.30,0.1
30,33.06,0.1
```

### 3.1 Make a workspace and import

1. Choose **New workspace**, give the **Workspace folder** and choose **Create**.
2. Choose **Import data** and give the file under **Data file (CSV, text, XLSX or
   JSON)**.
3. Check the proposals under **How the file is read** and the **Preview**. The
   second row should be read as units.
4. Under **Standard uncertainty** of `temperature`, choose **From a column** and
   `temperature_err`.
5. Choose **Import**.

![The import window](images/da-import-en.png)

### 3.2 Prepare the data

1. Choose **New pipeline** and set **Name of the pipeline (identifier)** to
   `seconds`.
2. Under **Operation** choose **Convert unit**, then **Add step**: column `time`,
   **To unit** `s`.
3. Add a **Derive a column** step: **New column** `excess`, **Expression**
   `temperature - 22`, **Unit** `degC`.
4. Choose **Save pipeline**.
5. Set **Name of the processed dataset** to `cooling-s` and choose **Run
   pipeline**.

The room temperature 22 is typed into the step. Its uncertainty is not carried
into the result, and neither is that of `temperature` into `excess`.

### 3.3 Fit a curve

1. Open `cooling-s`, go to **Analysis** and choose **Curve fit**.
2. **Model** **Exponential**, **Response (y)** `excess`, **Predictor (x)** `time`.
3. **Weights** **Standard deviation from a column**, **Weight column**
   `temperature_err`.
4. Choose **Compute**.

![The fit result](images/da-fit-en.png)

Before using the numbers, read **Convergence**, n, the **Assumptions** and the
residual plot. A fit that converged can still be the wrong model. The fit is
`excess = a · exp(b · time)`, so `b` is negative, in 1/s. The application does not
compute a time constant `-1/b` for you.

### 3.4 Publish a value

1. Choose **Publish…** above the result.
2. Under **Values to publish**, tick `coefficient:b` and set **Macro name** to
   `coolingRate`.
3. Check **Files that will be written** and choose **Publish**.

`results/values/cooling-s-fit.tex` now defines `\coolingRate`,
`\coolingRateUnit` and `\coolingRateUncertainty`.

### 3.5 Make the figure

1. Choose **New figure**.
2. **Add a series**: **Kind** **Points with error bars**, **Data** `cooling-s`,
   **x column** `time`, **y column** `excess`, **y error column**
   `temperature_err`.
3. Add another series: **Kind** **Fitted curve**, model **Exponential**.
4. Set **Width (mm)** to your journal's column width.
5. Set **Name of the figure (identifier)** to `cooling-curve` and choose
   **Publish**.

![Designing the figure](images/da-figure-en.png)

The PDF, its settings and the plotted data are saved in `results/figures/`. To use
them in a manuscript, see [section 8](#8-putting-results-in-a-manuscript).

## 4. Importing data

CSV/text, XLSX and JSON files are read, up to 256 MiB a file. The file you choose
is only read, never changed. A copy goes to `data/raw/`. If the file is already
inside the workspace, you may tick **Use the file where it is instead of copying
it**.

### How the file is read

Fields marked **(proposed)** are filled in for you. Change what is wrong.

- **Sheet** (XLSX), **Encoding**, **Delimiter**, **Decimal mark**
- **First row is a header**, **Second row holds units**
- **Lines to skip at the start**, **Comment prefix**

If the file can be read in more than one way, you tick that you have checked the
proposals and the preview. Also read **What was noticed in the file**.

### Types, units and uncertainty

In **Columns, units and uncertainty**, set for each column the **Type** (number,
integer, true/false, text), **Unit**, **Standard uncertainty** (none, from a
column, same for every row) and **Description**. After import you can edit these
for a raw dataset in **Columns and units**, then **Save metadata**.

### Missing and bad values

- Empty fields and `NA`, `N/A`, `NaN`, `nan`, `NULL`, `null` are read as missing.
  Change the list in **Tokens read as missing (comma separated)**.
- Values that may stand for missing, such as `-999`, `-9999`, `--`, `?` and `.`,
  are only pointed out.
- **Rows with a wrong number of fields** and **Values that do not fit the column
  type** default to **Stop**. You can instead leave them out, or read them as
  missing, and have them listed.

### Large tables

Above 1,000,000 rows or 2,000,000 cells you are told the size and the memory
needed, and asked **Open the large table?** Choose **Open the large table** to go
on. A table above 10,000,000 cells cannot be opened.

## 5. Working on data with pipelines

A pipeline records steps in order. The input stays as it is and a processed
dataset is made. In **New pipeline**, choose the **Input dataset**, then an
**Operation** and **Add step**. Steps can be moved, deleted or switched off with
**Enabled**. **Save pipeline**, then **Run pipeline**. Each step shows how many
rows went in and out, and you can compare **Before** and **After**.

| Operation | What it does |
| --- | --- |
| Filter rows | Keeps the rows where **Keep rows where** is true. |
| Sort | Sorts by column values. |
| Select columns, Rename columns | Picks or renames columns. |
| Derive a column | Makes a column from an **Expression**. |
| Missing values | Drops rows, fills with a value, mean or median, fills forward, or interpolates. |
| Duplicate rows | Flags or removes duplicates. |
| Convert unit | Changes the unit of a column. |
| Normalize | Changes the range or scale of a column. |
| Aggregate | Count, sum, mean, median, minimum, maximum, standard deviation and variance by group. |
| Merge datasets | Matches another dataset onto this one. |
| Resample | Gives values at chosen positions or on a regular grid. |
| Flag outliers | Adds a flag column. No row is removed. |

Expressions may use `and`, `or`, `not` and comparisons. Comparisons cannot be
chained as in `a < b < c`.

## 6. Statistics, tests and fits

In the **Analysis** tab of a dataset, choose the **Method**, set it up and choose
**Compute**.

| Method | What there is |
| --- | --- |
| Describe | Summary statistics of the chosen columns. |
| Correlation | Pearson or Spearman **Coefficient**. |
| Regression | **Straight line**, **Several predictors**, **Polynomial**. |
| Curve fit | **Exponential**, **Power law**, **Logarithm**, **Own expression**. |
| Test | One-sample, two-sample and paired t test, one-way analysis of variance, Mann–Whitney U, Wilcoxon signed rank, Kruskal–Wallis, chi-square goodness of fit and independence, normality (Shapiro–Wilk, D'Agostino–Pearson). |

The settings mean:

- **Parameters**: start values and bounds, like `a=1, b=0.5[0;2]`. May be empty.
- **Weights**: none, a standard deviation from a column, one standard deviation
  for all rows, the uncertainty recorded for y, or a relative weight from a column.
  **The standard deviations are** **Absolute** or **Relative**.
- **Rows with missing values**: **Stop**, or **Leave out and list them**.
- **Confidence level**: 0.9, 0.95 or 0.99.
- A two-sample t test offers **Assume equal variances (otherwise Welch)**.

### Reading the result

- **Convergence**: for a fit, whether the computation finished and from which
  start values. It does not promise that this is the best minimum.
- **n**, **Degrees of freedom**, **R²**, **Residual std. deviation**, **Residual
  sum of squares**, **Reduced chi-squared**, **Condition number**: shown where the
  method has them.
- **Assumptions**: what the result rests on. Whether your data meet them is your
  judgement.
- The coefficient table: **Estimate**, **Std. error**, interval, statistic, p and
  **Unit**.
- The residual plot and a table of its values.
- Tests: **Observations**, assumptions, **Effect sizes**, **Test statistic** and p.
  p is how often data at least this extreme would occur if the null hypothesis and
  the assumptions held. It does not say how large or important an effect is.

The application does not call a result significant or not.

## 7. Figures

In **New figure** set **Size and text** (**Width (mm)**, **Height (mm)**, **DPI**,
text size, **Font (default if empty)**), **Subplots (rows × columns)** and the
series. Change **Panel being edited** to add series to each panel. Title, legend,
axes and annotations can be set too.

The **Kind** of a series: points, line, points with error bars, fitted curve,
residuals of a fit, bars, histogram, box plot, heat map, contours, density of
points.

The preview is drawn by the same program that writes the published file. The table
under it counts, for each series, the points drawn and left out. **Printed size**
shows the figure at the size it prints.

**Density of points** is for very many points: it counts them in bins and shows
the counts as colour. Choose the bins along x and y (10 to 500, 200 if empty),
the **Count scale** (log or linear) and the **Colour map** (viridis or cividis).
It has no log axes and no pgfplots output. A series with too many points offers
**Show as point density**.

A PDF is always written. **Also write (besides PDF)** adds svg, png or pgfplots.

## 8. Putting results in a manuscript

### Publishing values, tables and figures

- **Values**: **Publish…** on an analysis result. Set **Name of the result
  (identifier)**, the values, **Macro name** (letters only, not starting with
  `end`) and **Significant digits**.
- **Tables**: **Publish as table…** on a dataset or analysis result. Set **Name of
  the table (identifier)**, **Rules** (booktabs or plain), **Align numbers with
  siunitx**, significant digits, caption and LaTeX label. With booktabs or siunitx
  your manuscript has to load the package.
- **Figures**: **Publish** in the figure designer ([3.5](#35-make-the-figure)).

Published items appear under **Results** and **Figures**. **Open in its form** on a
result brings back the settings it was made with.

### Using them in Litcius TeX

Keep the manuscript in the `manuscript` folder of the workspace. The check before
submitting looks there.

1. In Litcius TeX, **Open folder** and choose `manuscript`.
2. In the **Research artifacts** panel choose **Review access…**, then **Allow
   access**.
3. Choose **Insert** on an artifact. For macros you pick the value; for a figure
   you get a figure environment.

Litcius TeX copies the files into `manuscript/linked/` and updates the copies
before a build. Write the sentence yourself.

```latex
The excess temperature decays with $b = \coolingRate$~\coolingRateUnit{}.
```

## 9. When the data change

Say the temperature at 10 minutes was 55.00, not 55.39.

1. Make the corrected file.
2. Open `cooling` and choose **Import new version…**.
3. What was made from it becomes **Stale**.
4. Choose **Regenerate all**. To redo one item only, choose **Regenerate** on it.
5. Choose **Impact** to see **Previous**, **Current**, **Difference** and the
   places in the manuscript that use each result.

![The impact view](images/da-impact-en.png)

Read your sentences again. The application changes numbers in the files it
publishes, never your text. A number you typed by hand is not found.

## 10. Before submitting: snapshots and checks

### Make a snapshot

Snapshots are made in Litcius TeX. Open the manuscript folder, allow access, then
choose **Publication snapshots…** in the **Research artifacts** panel, or run the
same command from the command palette (Ctrl+Shift+P). Give the **Name of the
snapshot** and choose **Make snapshot**. If the data may not be copied, choose
**Keep datasets by hash only**. Re-running then needs the original files.

### Check readiness

In Data Analysis, open **Before submitting** and choose **Check readiness**. It
lists missing or out-of-date results, broken references and citations, missing
units and more, errors first. It changes nothing. Open a place in the manuscript
in Litcius TeX. Finding no error does not mean the work is ready or right.

### Re-run the analyses

Under **Reproducibility check** choose the **Snapshot** and **Run the check**. The
recorded analyses are run again in a temporary folder and each output is compared.
The results in the workspace are not touched. **Relative tolerance** and
**Absolute tolerance** can be changed. Progress and **Cancel** are in the bar at
the bottom.

![Before submitting](images/da-check-en.png)

| Result | What it says |
| --- | --- |
| Every output came out the same, byte for byte | Everything was run again and each file is identical. |
| Every output agreed within the tolerance | Everything was run again; some files differ only in numbers, within the tolerance. |
| Everything ran; only part could be compared | Some files, such as images that differ, are not verified. |
| Only partly checked | Something did not run or data was missing. |
| The check failed | An output differs, an analysis stopped, or the snapshot does not verify. |
| Nothing was run | Nothing is known about the outputs. |

Each output has its own line with the reason and any libraries that differ from
the recorded ones. Compiling the manuscript, recreating old software versions,
your own scripts and whether the science is right are not checked.

## 11. Where files are kept

Everything is inside the workspace folder.

| Folder | Holds |
| --- | --- |
| `data/raw` | Copies of the imported files |
| `data/processed` | Data made by pipelines |
| `data/metadata` | Columns, units and uncertainty |
| `analysis/pipelines`, `analysis/models` | Pipelines and fitted models |
| `results/figures`, `results/tables`, `results/values` | Published figures, tables and values |
| `results/manifests` | Records of how results were made |
| `manuscript` | Your manuscript |
| `snapshots` | Snapshots |
| `.litcius` | The application's own records. Do not edit. |

The application does not change the file you chose, nor the copy in `data/raw`.
New data come in through **Import new version…**. A workspace is an ordinary
folder, so back it up by copying all of it.

## 12. Troubleshooting

| What you see | What to try |
| --- | --- |
| "The Python runtime is not available, so data cannot be read or computed." | **Check again**. If that fails, reinstall, or use **Choose the Python interpreter**. |
| The units row is read as data | Set **Second row holds units** to **Yes**. |
| Korean text is garbled | Try **Encoding** `cp949`. |
| Everything is in one column | Change the **Delimiter**. |
| The import stops | Look at the rows named. Leave them out or read them as missing if that is right. |
| A fit fails or looks wrong | Give start values in **Parameters**, and check the model and columns. |
| A file changed outside is not shown | **Check for changes**. |
| "An earlier publication was interrupted." | **Recover**. |
| "The output was edited" | **Replace** discards your hand edits. Copy them first if you need them. |
| **Read only** | The workspace may have been made by a newer version. Update the application. |
| Readiness says a `linked/…` file is missing | **Insert** it in Litcius TeX so the copy is made. |

For other errors, open the **Log** with the log panel button.

## 13. Known limits

- **Not a sandbox.** Expressions in filters, derived columns and fits are read by
  a small language of the application and are not run as Python. But the
  calculation program runs as you. Open data files from others with care, and if
  you choose your own Python interpreter, choose one you trust.
- **Hangul in figures** needs a TrueType font with Hangul on the computer, such as
  NanumGothic, Malgun Gothic (Windows) or AppleGothic (macOS). Without one the
  application says which characters it cannot draw. A font file cannot be named.
  pgfplots output with Hangul needs XeLaTeX or LuaLaTeX with `kotex`.
- **Unit conversion** covers only a fixed set of units of length, mass, time,
  temperature, pressure, force, energy, speed, angle and frequency.
- A figure holds at most 200,000 points. For more, use **Density of points**.
- **Previous values** come from one kept generation on this computer. They are not
  in Git. Without them no difference is shown.
- The **Impact** view finds only what the manuscript includes and cites.
