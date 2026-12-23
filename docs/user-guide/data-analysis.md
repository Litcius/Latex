# Litcius Data Analysis user guide

[한국어](data-analysis.ko.md) · [Litcius TeX user guide](README.md)

Litcius Data Analysis is a second application, beside Litcius TeX. It takes a
measurement file to numbers, tables and figures that your manuscript includes,
and remembers how each one was made. It works without a network or an account.
The interface is in English or Korean.

## Install

Use the Data Analysis installer from the project's *Releases* page. If a release
there has no files attached yet, use a file the organiser gave you, or
[build from source](../../README.md#build-from-source). On Linux it is a `.deb` or an `.AppImage`.
It brings its own Python and libraries; you do not install Python for it.

The installers are **unsigned**, so your system warns you:

- Windows: SmartScreen shows "Windows protected your PC". Choose **More info**,
  then **Run anyway**.
- macOS: the first start is refused. Open **System Settings > Privacy & Security**
  and choose **Open Anyway**.

Do this only for a file you got from the project yourself.

## One experiment, start to finish

A cup of hot water cools in a room at 22 °C. You wrote down the temperature every
two minutes, with a thermometer good to about 0.1 °C. Save this as `cooling.csv`
and continue to 30 minutes:

```
time,temperature,temperature_err
min,degC,degC
0,80.11,0.1
2,73.76,0.1
4,68.52,0.1
6,63.51,0.1
```

### 1. Make a workspace and import

Choose **New workspace** and a folder. A workspace is an ordinary folder.

Choose **Import data** and give the file. Check how it was read and the preview.
The second row is taken as units. Under *Standard uncertainty* of `temperature`,
choose **From a column** and `temperature_err`. Choose **Import**.

Your file is only read. A copy goes to `data/raw/`, and nothing in the
application changes it.

### 2. Prepare the data

Choose **New pipeline**, name it `seconds`, and add two steps:

1. **Convert unit**: column `time`, to unit `s`.
2. **Derive a column**: new column `excess`, expression `temperature - 22`,
   unit `degC`.

**Save pipeline**, name the processed dataset `cooling-s`, and **Run pipeline**.
Each step reports how many rows went in and out.

The room temperature 22 is your measurement, typed into the step. Its
uncertainty is not carried into the result, and neither is that of `temperature`
into `excess`.

### 3. Fit

Open `cooling-s`, then **Analysis > Curve fit**: model **Exponential**, response
`excess`, predictor `time`, weights **Standard deviation from a column**, column
`temperature_err`. Choose **Compute**.

Before using the numbers, read the **Convergence** section, the number of points,
the assumptions and the residual plot. A fit that converged can still be the
wrong model.

The fit is `excess = a · exp(b · time)`, so `b` is negative, in 1/s. The
application publishes the quantities it computed; it does not compute a time
constant `-1/b` for you.

### 4. Publish the value

Choose **Publish…**, tick `coefficient:b` and name its macro `coolingRate`
(letters only). The window shows the files exactly as they will be written.
Choose **Publish**.

`results/values/cooling-s-fit.tex` now defines `\coolingRate`,
`\coolingRateUnit` and `\coolingRateUncertainty`.

### 5. Make the figure

Choose **New figure** and **Add a series**: kind **Points with error bars**, data
`cooling-s`, x `time`, y `excess`, y error `temperature_err`. Add a second
series: **Fitted curve**, model **Exponential**.

The preview is drawn by the same program that writes the published file. Under it
is how many points of each series were drawn and how many were left out, and why.
Set the width of your journal's column in millimetres, name the figure
`cooling-curve`, and **Publish**. You get a PDF, its settings and the plotted data.

### 6. Use them in the manuscript

Keep the manuscript in a folder `paper` inside the workspace. In Litcius TeX,
**Open folder** and choose `paper`. In the **Research artifacts** panel choose
**Review access…** and allow it. Then use **Insert**:

- on `cooling-s-fit-macros`, choose `\coolingRate`;
- on `cooling-curve`, to get a figure environment.

Litcius TeX copies the files into `paper/linked/` and updates the copies before a
build. Write the sentence yourself, for example:

```latex
The excess temperature decays with $b = \coolingRate$~\coolingRateUnit{}.
```

### 7. When the data change

You find a typing error. Open `cooling` and choose **Import new version…**. What
was computed from it is now marked *Stale*, and the impact view lists those
results and the places in the manuscript that use them. Choose **Regenerate
all**: the view then shows previous and current values. Read your sentences
again; the application changes numbers in the files it publishes, never your text.

**Impact** in the toolbar opens this view at any time. **Open in its form**, on a
published result, brings back the settings it was made with.

## Before submitting

**Before submitting** in the toolbar has two checks.

**Check readiness** lists what can be seen in the files and records: missing or
out-of-date results, broken references and citations, missing units and more,
errors first. Choose an artifact's name to open it; a place in the manuscript is
opened in Litcius TeX. Finding no error does not mean the work is ready or right.

**Run the check** runs the recorded analyses of a snapshot again, in a temporary
folder, and compares each output. Make the snapshot first, in Litcius TeX, with
the command **Publication snapshots…**. You may keep the tolerance or change it.
Progress and **Cancel** are in the bar at the bottom.

| Result | What it says |
| --- | --- |
| Every output came out the same, byte for byte | Everything was run again and each file is identical. |
| Every output agreed within the tolerance | Everything was run again; some files differ only in numbers, within the tolerance. |
| Everything ran; only part could be compared | Some files, such as images that differ, are not compared and are not verified. |
| Only partly checked | Something did not run or data was missing. |
| The check failed | An output differs, an analysis stopped, or the snapshot does not verify. |
| Nothing was run | Nothing is known about the outputs. |

Each output has its own line with the reason and any libraries that differ from
the recorded ones. No result covers compiling the manuscript, recreating the old
software versions, your own scripts, or whether the science is right.

## Limits

- **Not a sandbox.** Expressions in filters, derived columns and fits are read by
  a small language of the application and are not run as Python. But the
  calculation program runs as you, with access to your files. Open data files
  from others with the care you give any file, and if you choose your own Python
  interpreter, choose one you trust.
- **Hangul in figures** needs a TrueType font with Hangul on this computer, such
  as NanumGothic, Malgun Gothic (Windows) or AppleGothic (macOS). Without one the
  application says which characters it cannot draw. A font file cannot be named.
  pgfplots output with Hangul needs XeLaTeX or LuaLaTeX with `kotex`.
- **Units**: only a fixed set is converted (length, mass, time, temperature,
  pressure, force, energy, speed, angle, frequency). If a units row is not
  recognised, set **Second row holds units** to *Yes*.
- **Size**: above 1,000,000 rows or 2,000,000 cells you are told the size and the
  memory it needs, and asked before the file is opened. Above 10,000,000 cells it
  cannot be opened. A figure holds at most 200,000 points;
  for more scatter points choose **Density of points**, which counts them in bins.
- **Previous values** come from one kept generation on this computer. They are not
  in Git. When they are gone, the application says so and shows no difference.
- The impact view finds what the manuscript includes and cites. A number you typed
  by hand is not found.
