# Litcius Research Ecosystem — Unified Master Development Specification

1. Project Vision

Develop the Litcius Research Ecosystem, an open-source, offline-first scientific research and publication environment under the Litcius Foundation.

The ecosystem must integrate scientific data processing, statistical analysis, numerical computation, visualization, academic writing, research provenance, and reproducible publication.

The objective is not merely to build alternatives to existing LaTeX editors or scientific data analysis applications, but to establish a continuous research lifecycle:

Research Data
      ↓
Data Processing
      ↓
Scientific Analysis
      ↓
Research Artifacts
      ↓
Academic Publication
      ↓
Reproducibility and Verification

Researchers must be able to trace published figures, tables, equations, and numerical claims back to their original datasets and analysis configurations.

Changes in research data must propagate through dependent analysis results and publications in a controlled, transparent, and reproducible manner.

2. Development Instructions

Act as the principal software architect and implementation engineer.

Before implementing:

* Inspect existing Litcius repositories and application implementations.
* Inspect the current state of litcius/latex.
* Review existing architecture, dependencies, conventions, and documentation.
* Identify completed, incomplete, and missing functionality.
* Preserve existing working implementations.
* Do not unnecessarily rebuild existing components.
* Define a milestone-based implementation strategy.
* Maintain persistent architectural and development documentation.

Implement the project incrementally.

For each milestone:

1. Define the implementation scope.
2. Establish acceptance criteria.
3. Implement the required functionality.
4. Write and execute tests.
5. Identify regressions and limitations.
6. Update documentation and the development roadmap.
7. Commit validated changes according to existing repository conventions.

Do not treat this specification as a request to implement everything in one session.

Use it as the authoritative long-term product specification.

Do not claim implementation completion without corresponding test evidence.

Production deployment, DNS, product websites, GitHub Actions, CI/CD, release automation, and server infrastructure are managed separately and are outside the scope of this specification.

3. Product Architecture

The initial ecosystem consists of three components.

3.1 Litcius TeX

Repository: litcius/latex

An offline-first scientific document editing and publication application.

Responsibilities:

* LaTeX source editing.
* Visual document editing.
* Local compilation.
* PDF preview.
* Scientific writing tools.
* Bibliography management.
* Research artifact integration.
* Research provenance inspection.
* Publication validation.
* Supporting Information generation.

3.2 Litcius Data Analysis

Proposed repository: litcius/data-analysis

An offline-first scientific data analysis and visualization application.

Responsibilities:

* Research data management.
* Data preprocessing.
* Statistical analysis.
* Numerical computation.
* Scientific visualization.
* Reproducible analysis pipelines.
* Research artifact generation.
* Analysis provenance.
* Scientific result validation.

3.3 Litcius Workspace Protocol

Proposed repository: litcius/workspace

An open, versioned interoperability specification shared across Litcius applications.

Responsibilities:

* Workspace structure.
* Dataset metadata.
* Artifact definitions.
* Analysis configurations.
* Dependency graphs.
* Provenance records.
* Version management.
* Research snapshots.
* Cross-application interoperability.

Initially, implement the Workspace Protocol as shared specifications, schemas, libraries, and validation utilities rather than a mandatory standalone application.

All applications must remain independently usable.

4. Core Architectural Principles

* Offline-first.
* Local ownership of all research data.
* Open and portable file formats.
* Native LaTeX compatibility.
* Reproducible scientific workflows.
* Non-destructive data processing.
* Explicit dependency tracking.
* Transparent numerical methods.
* Modular architecture.
* Privacy by default.
* Optional remote synchronization.
* No mandatory central server.
* No mandatory AI dependency.

Users must retain access to their data, analysis configurations, and publications without requiring Litcius software.

5. Technology Architecture

Evaluate the following initial technology stack against the existing implementation.

Shared Desktop Architecture

* Tauri
* Rust
* React
* TypeScript
* Vite
* SQLite

Litcius TeX

* Monaco Editor
* ProseMirror or TipTap
* MathLive
* PDF.js
* Tree-sitter and a lossless LaTeX parsing layer

Litcius Data Analysis

* Managed Python scientific computing worker
* NumPy
* SciPy
* pandas or Polars
* statsmodels
* SymPy
* Matplotlib
* Suitable interactive plotting libraries

Use established libraries where appropriate.

Evaluate licensing, security, maintenance status, performance, offline operation, and cross-platform compatibility.

Preserve the existing technology stack where it is already working effectively.

Target platforms:

* Windows
* macOS
* Linux

6. Litcius Research Workspace

Define a configurable research workspace structure.

research-project/
├── data/
│   ├── raw/
│   ├── processed/
│   └── metadata/
├── analysis/
│   ├── pipelines/
│   ├── models/
│   ├── scripts/
│   └── notebooks/
├── results/
│   ├── figures/
│   ├── tables/
│   ├── values/
│   └── manifests/
├── manuscript/
│   ├── main.tex
│   ├── chapters/
│   └── references.bib
├── supplementary/
├── snapshots/
├── documentation/
└── .litcius/
    ├── workspace.json
    ├── dependencies.json
    └── settings.json

Requirements:

* Use the native filesystem as the primary storage mechanism.
* Support existing project directory structures.
* Use portable relative paths.
* Maintain versioned metadata schemas.
* Separate raw datasets from generated datasets.
* Separate temporary files from authoritative research artifacts.
* Support external file changes.
* Protect workspace-local credentials and sensitive settings.
* Remain compatible with external editors and scientific applications.

Do not require a proprietary project database to recover research files.

7. Litcius TeX — Core Application

7.1 Project Management

Support:

* Local project creation and opening.
* Existing LaTeX directory imports.
* Overleaf ZIP imports.
* Standard LaTeX project exports.
* Git repository imports.
* Multiple root documents.
* File and folder management.
* External file modification detection.
* Automatic saving.
* Crash recovery.
* Local document snapshots.

7.2 Source Editor

Implement:

* LaTeX syntax highlighting.
* Context-aware autocomplete.
* Package and command suggestions.
* Bracket matching.
* Multiple cursors.
* Code folding.
* Project-wide search and replace.
* Snippets.
* Command documentation.
* Jump to definition.
* Label and reference navigation.
* Diagnostics.
* Formatting.
* Undo and redo.
* Configurable keyboard shortcuts.

Evaluate suitable LaTeX language server integrations.

7.3 Hybrid Visual Editor

Recognize and visually represent:

* Sections and subsections.
* Paragraphs.
* Lists.
* Mathematics.
* Tables.
* Figures.
* Captions.
* Citations.
* Code listings.
* Supported custom environments.

Support:

* Block insertion.
* Drag-and-drop reordering.
* Block duplication.
* Inline editing.
* Collapsible sections.
* Context-sensitive property inspectors.
* Switching individual blocks to source editing.

Provide three editing configurations:

* Source Mode.
* Visual Mode.
* Split Mode with PDF preview.

Visual editing must preserve LaTeX document semantics.

Do not imply that LaTeX floats can always be positioned at arbitrary PDF coordinates.

7.4 Lossless Parsing

Native LaTeX source files must remain authoritative.

Implement a lossless or source-preserving parsing architecture.

Requirements:

* Preserve source ranges.
* Preserve comments.
* Preserve custom macros.
* Preserve unsupported environments.
* Preserve formatting where possible.
* Apply localized source modifications.
* Support incremental parsing.
* Maintain source and visual editor synchronization.

Unsupported constructs must remain accessible as raw source blocks.

Never silently discard unsupported LaTeX content.

Implement round-trip regression tests.

8. Litcius TeX — Visual Authoring Tools

8.1 Table Builder

Provide a spreadsheet-like visual editor supporting:

* Row and column insertion.
* Cell merging and splitting.
* Drag-and-drop reordering.
* Alignment.
* Column widths.
* Independent cell borders.
* Background colors.
* Multiline cells.
* Mathematical expressions.
* Captions and labels.
* Multipage tables.

Support importing:

* CSV
* TSV
* XLSX
* Clipboard spreadsheet content
* HTML tables
* Supported existing LaTeX tables

Generate compatible LaTeX using appropriate packages, including tabularx, booktabs, longtable, multirow, and siunitx.

8.2 Equation Builder

Support:

* Fractions.
* Exponents and subscripts.
* Integrals.
* Derivatives.
* Summations.
* Matrices and vectors.
* Piecewise functions.
* Greek letters.
* Aligned equation groups.
* Equation numbering.
* Labels and references.

Provide visual editing, direct LaTeX editing, reusable equations, and equation templates.

8.3 Figure Designer

Support:

* Image imports.
* Resizing.
* Aspect ratio preservation.
* Non-destructive cropping.
* Subfigure layouts.
* Captions.
* Labels.
* Spacing.
* Float placement preferences.

Generate portable LaTeX using standard packages.

8.4 Diagram Builder

Support visual construction of:

* Nodes and arrows.
* Flowcharts.
* Coordinate systems.
* Mathematical labels.
* Scientific diagrams.

Export supported diagrams to TikZ.

Unsupported TikZ content must remain editable in Source Mode.

9. Local Compilation and PDF Preview

Support configurable local compilation engines:

* pdfLaTeX
* XeLaTeX
* LuaLaTeX
* Tectonic
* latexmk
* BibTeX
* Biber

Implement:

* Compiler detection.
* Project-specific compiler selection.
* Manual compilation.
* Automatic compilation.
* Compilation cancellation.
* Build caching.
* Structured logs.
* Error and warning extraction.
* Source-linked diagnostics.
* Configurable output directories.

PDF viewer features:

* Continuous scrolling.
* Page navigation.
* Zoom.
* Text search.
* Outline navigation.
* Internal hyperlinks.
* SyncTeX navigation.
* Automatic refresh.
* Scroll position preservation.
* PDF export.
* Optional annotations.

Retain the last successful PDF when compilation fails.

External command execution and shell escape must be disabled or restricted by default.

Treat imported LaTeX projects as potentially untrusted.

10. Scientific Writing Tools

Implement:

* BibTeX and BibLaTeX management.
* DOI-based reference imports.
* Citation search.
* Citation key generation.
* Duplicate detection.
* Cross-reference navigation.
* Equation, table, and figure reference indexing.
* Nomenclature management.
* SI unit insertion.
* Symbol definitions.
* Glossaries and abbreviations.
* Document statistics.
* Academic document templates.
* Reusable snippets.
* Missing file and reference detection.

Plan optional integrations with Zotero, Crossref, arXiv, and OpenAlex.

Online metadata retrieval must remain optional.

11. Litcius Data Analysis — User Interface

Create a professional scientific analysis environment with an original Litcius visual identity.

Recommended layout:

* Project and dataset explorer.
* Spreadsheet-style data workspace.
* Analysis configuration panel.
* Scientific graph workspace.
* Results and artifact explorer.
* Properties inspector.
* Computation logs.
* Dependency and provenance explorer.

Support multiple datasets, analysis configurations, and graphs within one workspace.

Provide light and dark themes, keyboard shortcuts, accessible interfaces, and resizable panels.

12. Data Import and Dataset Management

Support:

* CSV
* TSV
* XLSX
* JSON
* MAT
* HDF5
* Parquet
* Scientific plain-text files

Implement:

* Drag-and-drop imports.
* Dataset previews.
* Configurable delimiters.
* Header detection.
* Column type detection.
* Missing value detection.
* Scientific notation.
* Dataset descriptions.
* Measurement units.
* Measurement uncertainty.
* Multiple datasets per experiment.

Preserve raw data without modification by default.

Record dataset versions and content hashes.

Derived datasets must retain their relationship to their original inputs.

13. Visual Data Processing Pipeline

Provide a non-destructive, reproducible transformation system.

Supported operations:

* Filtering.
* Sorting.
* Selecting columns.
* Renaming columns.
* Derived column calculations.
* Missing value handling.
* Duplicate detection.
* Dataset merging.
* Grouping and aggregation.
* Normalization.
* Unit conversion.
* Interpolation.
* Resampling.
* Outlier identification.

Record every operation as a serializable processing configuration.

Users must be able to:

* Inspect operations.
* Change parameters.
* Reorder processing steps.
* Disable individual steps.
* Re-execute pipelines.
* Compare original and processed data.

Never silently delete, exclude, or replace research data.

14. Scientific Analysis Engine

Design an extensible scientific computation engine.

14.1 Descriptive Statistics

* Mean.
* Median.
* Variance.
* Standard deviation.
* Standard error.
* Quantiles.
* Confidence intervals.
* Correlation analysis.

14.2 Regression and Curve Fitting

* Linear regression.
* Multiple linear regression.
* Polynomial regression.
* Exponential fitting.
* Logarithmic fitting.
* Power-law fitting.
* Nonlinear least-squares fitting.
* Weighted regression.
* User-defined model functions.

14.3 Statistical Testing

* t-tests.
* ANOVA.
* Chi-square tests.
* Normality tests.
* Appropriate nonparametric methods.

14.4 Numerical and Engineering Analysis

* Numerical differentiation.
* Numerical integration.
* Interpolation.
* Fourier transforms.
* Spectral analysis.
* Signal filtering.
* Signal smoothing.
* Parameter estimation.
* Residual analysis.
* Uncertainty propagation.
* Error analysis.

14.5 Parameter Sweeps

Support:

* Multiple parameter values.
* Parameter ranges.
* Multiple analysis configurations.
* Batch execution.
* Result comparison.
* Export of aggregated results.

All analysis methods must expose relevant assumptions, units, sample sizes, uncertainties, limitations, and model diagnostics.

Do not automatically interpret statistical significance as scientific significance.

Validate numerical implementations against established libraries and reference cases.

15. Scientific Plot Builder

Implement publication-quality scientific visualization.

Supported plots:

* Line plots.
* Scatter plots.
* Bar charts.
* Histograms.
* Box plots.
* Heatmaps.
* Contour plots.
* Error bars.
* Regression curves.
* Residual plots.
* Spectral plots.
* Multiple subplots.

Support configuration of:

* Data sources.
* Axis ranges.
* Scientific units.
* Logarithmic scales.
* Legends.
* Annotations.
* Grid lines.
* Line styles.
* Markers.
* Colors.
* Fonts.
* Figure dimensions.
* Publication DPI.

Support exports to:

* PDF
* SVG
* PNG
* PGF
* PGFPlots-compatible LaTeX
* CSV

Retain original data and plotting configuration references.

Plots must be regenerable without manual reconstruction.

16. Research Artifact Protocol

Define a versioned artifact specification.

Supported artifact types:

* Raw dataset.
* Processed dataset.
* Analysis configuration.
* Statistical model.
* Numerical result.
* Equation.
* Figure.
* Table.
* Spectrum.
* Supplementary material.
* Manuscript.
* Publication snapshot.

Each artifact must have:

* Stable artifact ID.
* Artifact type.
* Human-readable name.
* Schema version.
* Relative file path.
* Content hash.
* Creation and modification timestamps.
* Dependency references.
* Generation configuration.
* Generator version.
* Unit metadata where applicable.
* Validation status.
* Provenance references.

Example:

{
  "schemaVersion": "1.0",
  "artifactId": "lift-curve-figure",
  "type": "figure",
  "path": "results/figures/lift_curve.pdf",
  "dependencies": [
    "wind-tunnel-dataset",
    "lift-regression-analysis"
  ],
  "format": "pdf"
}

Use stable IDs rather than relying exclusively on filenames.

Provide schema validation and migration utilities.

Document interoperability requirements.

17. Research Dependency Graph

Implement a directed acyclic dependency graph.

Example:

Raw Experiment Data
        ↓
Processed Dataset
        ↓
Regression Model
        ↓
 ┌──────┼──────────┐
 ↓      ↓          ↓
Figure  Table    Variables
 └──────┼──────────┘
        ↓
Manuscript Sections
        ↓
Final Publication

Requirements:

* Track upstream dependencies.
* Track downstream consumers.
* Detect changed inputs.
* Detect missing dependencies.
* Identify stale artifacts.
* Determine valid regeneration order.
* Detect circular dependencies.
* Support incremental computation.
* Avoid unnecessary recomputation.
* Provide visual graph exploration.

Artifact states:

* Current.
* Stale.
* Processing.
* Failed.
* Missing.
* Conflict.
* Frozen.

Maintain the previous successful artifact generation when new computations fail.

18. Linked Research Artifacts in Litcius TeX

Extend Litcius TeX with a dedicated Research Artifacts panel.

Display available:

* Figures.
* Tables.
* Numerical results.
* Equations.
* Analysis configurations.
* Datasets.
* Statistical models.

Support drag-and-drop insertion into manuscript files.

All generated document integrations must remain compatible with standard LaTeX.

18.1 Linked Figures

Generate standard figure inclusion code pointing to generated scientific figure files.

Regenerated figures must update without requiring manual replacement.

18.2 Linked Tables

Generate standard LaTeX table files that can be referenced using \input.

18.3 Linked Numerical Results

Generate portable LaTeX macro files.

Example:

\newcommand{\LiftCurveSlope}{0.1035}
\newcommand{\LiftIntercept}{0.1921}
\newcommand{\LiftRegressionRSquared}{0.9982}
\newcommand{\ExperimentalSampleCount}{25}

Manuscript:

\input{results/values/aerodynamics.tex}
The lift curve slope was
\LiftCurveSlope{} per degree.

Requirements:

* Resolve paths relative to the actual compilation root.
* Validate generated macro names.
* Detect naming collisions.
* Preserve numerical precision.
* Support scientific notation.
* Validate units where metadata is available.
* Escape LaTeX content correctly.

Users must be able to use the exported LaTeX project without Litcius software.

19. Reverse Provenance Tracing

Implement bidirectional research provenance navigation.

A researcher must be able to select a figure, table, equation, or numerical result in Litcius TeX and inspect its origin.

For example:

Figure 3
   ↓
lift_curve.pdf
   ↓
Lift Regression Pipeline
   ↓
Processed Wind Tunnel Dataset
   ↓
Original Experimental Measurements

The provenance inspector must display:

* Original datasets.
* Dataset versions and hashes.
* Data preprocessing steps.
* Analysis methods.
* Model configurations.
* Analysis parameters.
* Statistical assumptions.
* Generation timestamps.
* Software and library versions.
* Plotting configuration.
* Source scripts where applicable.
* Measurement uncertainty.
* Current validation status.

Provide navigation actions:

* Open Source Dataset.
* Open Analysis Configuration.
* Open Figure Designer.
* View Processing Pipeline.
* Inspect Numerical Results.
* Regenerate Artifact.
* View Artifact History.

Support selection from the source editor, visual editor, document outline, and PDF preview where reliable mappings are available.

Use source labels, stable artifact identifiers, and SyncTeX mappings.

Do not claim reliable PDF-level provenance where a figure or source location cannot be confidently mapped.

20. Automatic Research Regeneration

Implement a controlled automatic regeneration workflow.

Source Data Changes
        ↓
Change Detection
        ↓
Impact Identification
        ↓
Recompute Dependent Analyses
        ↓
Regenerate Figures and Tables
        ↓
Update Numerical Results
        ↓
Validate Generated Artifacts
        ↓
Update Manuscript
        ↓
Recompile PDF

Support:

* Automatic regeneration.
* Manual regeneration.
* Regeneration on save.
* Selective regeneration.
* Full workspace regeneration.
* Batch regeneration.
* Cancellation.
* Progress reporting.
* Failure recovery.

Use content hashes and dependency relationships.

Do not rely exclusively on file modification timestamps.

Stage generated files and validate them before publication.

Ensure that all outputs belonging to one generation remain consistent.

The manuscript must never consume incomplete or mismatched analysis results.

Use debouncing and job coordination to prevent repeated recomputation and recompilation.

21. Change Impact Analysis

Implement a research-aware change impact analysis system.

When an input dataset, preprocessing configuration, analysis model, or parameter changes, identify all affected downstream artifacts and manuscript references.

Affected elements may include:

* Numerical values.
* Tables.
* Figures.
* Equations.
* Captions.
* Manuscript paragraphs.
* Results sections.
* Discussion sections.
* Conclusions.
* Supporting Information.

Generate an Impact Report.

Example:

Dataset: wind_tunnel.csv
Affected analysis:
- Lift Curve Regression
Affected artifacts:
- Figure 3
- Table 2
- LiftCurveSlope
- LiftRegressionRSquared
Affected manuscript sections:
- Section 3.2: Experimental Results
- Section 4.1: Aerodynamic Analysis
- Section 5: Conclusion

Display:

* Previous values.
* Current values.
* Absolute differences.
* Relative differences where meaningful.
* Changed uncertainty estimates.
* Changed statistical indicators.
* Changed plots.
* Affected document locations.

21.1 Explicit Claim-to-Evidence Linking

Allow researchers to associate manuscript claims with supporting evidence.

Support linking a paragraph or sentence to:

* A numerical result.
* A figure.
* A table.
* A dataset.
* A statistical test.
* An analysis model.

Use stable claim identifiers and source-preserving document anchors.

Preserve links when content is moved where possible.

When an anchor cannot be reliably resolved, mark the link for manual recovery.

21.2 Automatic Updates and Manual Review

Automatically update explicitly linked numerical values and generated artifacts when appropriate.

Do not automatically rewrite scientific interpretations or conclusions.

Flag affected manuscript claims for researcher review.

Review states:

* Unchanged.
* Automatically Updated.
* Review Required.
* Evidence Missing.
* Evidence Conflict.
* Reviewed.

Distinguish deterministic dependency tracking from heuristic identification of potentially affected text.

AI-assisted semantic impact detection may be introduced later, but must remain optional and clearly identified as a suggestion.

22. Supporting Information Manager

Implement a dedicated Supporting Information management system.

Allow researchers to select supplementary materials from workspace artifacts.

Supported materials:

* Raw experimental datasets.
* Processed datasets.
* Experimental conditions.
* Measurement equipment information.
* Analysis methods.
* Model parameters.
* Additional graphs.
* Additional tables.
* Spectra.
* Residual analysis.
* Uncertainty analysis.
* Simulation configurations.
* Numerical convergence results.
* Supporting calculations.
* Research scripts.

Generate a structured supplementary LaTeX document.

Example:

Supporting Information
S1. Experimental Configuration
S2. Dataset Description
S3. Data Processing Methods
S4. Statistical Analysis
S5. Additional Figures
S6. Additional Tables
S7. Uncertainty Analysis
S8. Reproducibility Information

Support:

* Visual reordering.
* Automatic section organization.
* Figure numbering.
* Table numbering.
* Cross-references.
* Separate bibliography configuration.
* Template customization.
* Standalone compilation.
* PDF export.

Maintain links between supplementary content and source research artifacts.

Automatically update generated supplementary materials when their dependencies change.

Preserve manually authored text during regeneration.

Never invent missing experimental procedures, equipment details, research conditions, or analytical parameters.

Identify missing information for researcher completion.

23. Publication Snapshots and Version Freezing

Implement a dedicated publication-level research snapshot system.

Introduce a Freeze for Publication action.

A publication snapshot must preserve the research state associated with a submitted or published manuscript.

Example:

publication-v1.0/
├── datasets/
├── analysis/
├── figures/
├── tables/
├── values/
├── manuscript/
├── supplementary/
├── provenance.json
├── environment.lock
├── checksums.sha256
└── paper.pdf

Capture:

* Selected source datasets or immutable content references.
* Dataset hashes.
* Processing configurations.
* Analysis configurations.
* Custom scripts.
* Analysis parameters.
* Random seeds.
* Scientific library versions.
* Runtime environment details.
* Generated results.
* LaTeX source files.
* Compilation configuration.
* Compiled PDF.
* Supporting Information.
* Dependency graph.

Snapshots must be logically immutable.

Continuing research in the active workspace must not modify existing publication snapshots.

Use content-addressed storage or deduplication where appropriate to avoid unnecessary duplication of large datasets.

Snapshot operations:

* Create Snapshot.
* Inspect Snapshot.
* Verify Snapshot.
* Compare Snapshots.
* Restore into a New Workspace.
* Export Snapshot.

Restoration must not overwrite an active workspace automatically.

Allow metadata-only snapshots for restricted datasets, but clearly report that full independent reproduction requires access to the original data.

24. Research Diff

Implement a scientific comparison tool for workspace versions and publication snapshots.

Compare:

* Dataset changes.
* Modified samples and columns where practical.
* Preprocessing changes.
* Analysis parameter changes.
* Model changes.
* Numerical result changes.
* Graph changes.
* Table changes.
* Manuscript changes.
* Supporting Information changes.
* Scientific environment changes.

Provide suitable visualizations:

* Dataset difference tables.
* Parameter comparison tables.
* Graph overlays.
* Numerical result comparisons.
* Source code differences.
* Dependency graph changes.

Distinguish changes in input data from changes in analysis methods.

Do not treat all numerical differences as scientific errors.

25. Reproducibility Verification

Implement a reproducibility verification engine.

Given a publication snapshot, determine whether its research artifacts can be regenerated.

Verification stages:

1. Validate snapshot integrity.
2. Verify dataset availability and hashes.
3. Validate analysis configurations.
4. Inspect software dependencies.
5. Recreate an appropriate analysis environment.
6. Execute authorized analysis pipelines.
7. Regenerate artifacts.
8. Compare regenerated results.
9. Compile the manuscript.
10. Generate a reproducibility report.

Support:

* Exact hash comparisons.
* Numerical tolerance comparisons.
* Statistical output comparisons.
* Figure data comparisons.
* Missing dependency identification.
* Environment compatibility reports.

Distinguish:

* Bitwise reproducibility.
* Numerical reproducibility within tolerance.
* Successful workflow execution.
* Partial reproducibility.
* Verification failure.
* Verification not attempted.

Do not assume identical PDF file hashes are required for scientifically equivalent results.

Document tolerances, nondeterministic operations, and environment limitations.

26. Analysis Audit Trail

Implement a persistent research activity log.

Record meaningful events such as:

* Dataset imports.
* Dataset modifications.
* Processing configuration changes.
* Analysis execution.
* Parameter changes.
* Artifact generation.
* Manuscript evidence link changes.
* Impact review decisions.
* Publication snapshot creation.
* Reproducibility verification.

Maintain sufficient information to understand how research results evolved.

Where practical, use integrity checks and append-oriented records.

Do not describe an ordinary editable local log as tamper-proof or regulatory-grade evidence.

Avoid unnecessary capture of sensitive information.

27. Publication Validation

Implement a comprehensive pre-publication validation tool.

Validate:

* Missing datasets.
* Stale analysis results.
* Missing figures.
* Missing tables.
* Broken artifact references.
* Broken LaTeX references.
* Unresolved citations.
* Duplicate labels.
* Missing provenance.
* Unreviewed impacted claims.
* Missing analysis parameters.
* Inconsistent units where detectable.
* Missing supplementary materials.
* Inconsistent artifact generations.
* Publication snapshot integrity.
* Compilation errors.

Display issues by severity:

* Error.
* Warning.
* Information.

Allow researchers to inspect and resolve individual issues.

Do not present a successful technical validation as proof of scientific correctness.

Generate a publication readiness report.

28. Cross-Application Communication

Use filesystem-based interoperability as the initial integration mechanism.

Implement:

* Shared workspace discovery.
* Artifact manifest reading.
* Artifact manifest updates.
* File watchers.
* Cross-application navigation.
* Workspace-level coordination.

Support actions such as:

* Open in Litcius Data Analysis.
* Open Linked Manuscript.
* Inspect Source Dataset.
* Regenerate Figure.
* View Dependencies.

Avoid mandatory background services.

Evaluate optional local IPC for advanced integrations.

Concurrent application operations must not corrupt shared workspace metadata.

29. Offline Synchronization and Version Control

Support optional synchronization through:

* Google Drive.
* Microsoft OneDrive.
* Git.
* GitHub.
* Existing synchronized local directories.

Requirements:

* Offline operation.
* Automatic synchronization after saves where enabled.
* Pending synchronization queues.
* Recovery after connectivity returns.
* Conflict detection.
* Local snapshots.
* Selective synchronization.
* Configurable synchronization exclusions.
* Secure operating-system credential storage.

Distinguish file synchronization from Git version control.

Git operations:

* Clone.
* Initialize.
* Stage.
* Commit.
* Push.
* Pull.
* Branch management.
* Diff inspection.
* History.
* Merge conflict resolution.

Support optional grouped automatic commits.

Never force-push or silently discard conflicting research data.

Use coordinated workspace-level synchronization rather than uncontrolled synchronization processes in both applications.

Initially allow one active bidirectional synchronization provider per workspace.

30. Optional AI Integration

AI should be an optional productivity enhancement.

Support configurable OpenAI-compatible API endpoints, including local LLM gateways.

Possible functionality:

* LaTeX writing assistance.
* Natural language to mathematical expressions.
* Compiler error explanations.
* Statistical method explanations.
* Analysis configuration suggestions.
* Suggested data visualizations.
* Potentially affected manuscript claim detection.
* Supporting Information organization.
* Documentation assistance.

Requirements:

* No mandatory external AI service.
* No automatic transmission of private research data.
* Explicit context sharing controls.
* Human approval before changing research interpretations.
* Clear distinction between verified results and AI-generated suggestions.
* Secure credential storage.
* Complete AI disablement.

AI must not fabricate scientific results, citations, experimental observations, or numerical measurements.

31. Security and Privacy

Treat imported research projects and datasets as potentially untrusted.

Requirements:

* Local processing by default.
* No hidden telemetry.
* Secure credentials.
* Safe file path validation.
* Archive extraction protection.
* No automatic arbitrary script execution.
* Explicit authorization for custom Python code.
* Process cancellation.
* Resource limits where practical.
* Restricted compiler shell execution.
* Clear separation of generated and user-authored content.
* Recovery from interrupted operations.

Validate third-party file imports.

Do not describe execution environments as sandboxed unless an actual security boundary has been implemented and tested.

Protect confidential datasets during publication archive exports.

32. Future Extensibility

Preserve compatibility with potential future Litcius products:

* Litcius Notebook.
* Litcius Reference.
* Litcius Workspace.
* Additional scientific computing applications.

Plan optional integrations with:

* Jupyter.
* MATLAB.
* GNU Octave.
* OpenFOAM.
* ParaView.
* Zotero.
* External Python applications.
* Additional scientific data formats.

These are extension targets rather than mandatory initial dependencies.

Develop the shared Workspace Protocol so future applications can integrate without major architectural changes.

33. Development Roadmap

M0 — Architecture and Existing Implementation Review

* Inspect existing repositories.
* Identify current implementation gaps.
* Establish shared architectural conventions.
* Define workspace schemas.
* Define artifact identities.
* Establish testing infrastructure.
* Document architectural decisions.

M1 — Litcius TeX Foundation

* Project management.
* Source editor.
* Local compilation.
* PDF preview.
* Compiler diagnostics.
* Overleaf import.
* Autosave and recovery.
* SyncTeX navigation.

Preserve existing completed functionality.

M2 — Visual LaTeX Editing

* Table Builder.
* Equation Builder.
* Figure Designer.
* Lossless parser.
* Visual document blocks.
* Source synchronization.

M3 — Workspace and Artifact Integration

* Workspace Protocol.
* Shared schemas.
* Research artifact panel.
* Linked figures.
* Linked tables.
* Linked numerical results.
* Artifact file watching.
* Basic provenance inspection.

Validate using synthetic artifact fixtures before completing the Data Analysis application.

M4 — Litcius Data Analysis Foundation

* Standalone desktop application.
* Dataset imports.
* Data viewer.
* Dataset management.
* Python computation worker.
* Reproducible data processing.

M5 — Scientific Analysis and Visualization

* Descriptive statistics.
* Regression analysis.
* Scientific Plot Builder.
* Numerical results.
* Research artifact generation.
* Scientific validation tests.

M6 — Research Dependency Engine

* Dependency graph.
* Incremental computation.
* Automatic regeneration.
* Reverse provenance tracing.
* Cross-application navigation.
* Failed generation recovery.

M7 — Research Impact Analysis

* Artifact impact tracking.
* Claim-to-evidence linking.
* Manuscript impact reports.
* Numerical result comparisons.
* Research review workflow.

M8 — Supporting Information

* Supplementary material manager.
* Linked supplementary artifacts.
* Supporting Information generation.
* Independent compilation.

M9 — Publication and Reproducibility

* Publication snapshots.
* Version freezing.
* Research Diff.
* Audit trail.
* Reproducibility verification.
* Publication validation.

M10 — Advanced Scientific Tools

* Advanced statistical methods.
* Signal and spectral analysis.
* Parameter sweeps.
* Uncertainty propagation.
* Diagram Builder.
* Nomenclature and reference management.
* Optional AI integrations.

M11 — Stability and Quality Assurance

* Cross-platform application testing.
* Performance optimization.
* Accessibility testing.
* Security review.
* Offline operation tests.
* Large workspace testing.
* Synchronization conflict testing.
* Comprehensive user documentation.

Milestone ordering may be adjusted according to existing implementations and architectural dependencies.

Do not defer fundamental interoperability, provenance, and lossless parsing decisions until late development.

34. Mandatory End-to-End Demonstration

Create a synthetic aerodynamic research project.

The project should contain experimental-style data for:

* Angle of attack.
* Lift coefficient.
* Drag coefficient.
* Measurement uncertainty.
* Experimental conditions.

The demonstration must support the following complete workflow:

1. Import a synthetic wind tunnel dataset.
2. Inspect and preprocess the dataset.
3. Perform a scoped lift curve regression.
4. Calculate model coefficients and relevant diagnostics.
5. Generate publication-quality graphs.
6. Generate LaTeX tables.
7. Generate linked numerical macros.
8. Insert these artifacts into Litcius TeX.
9. Compile the manuscript.
10. Select a figure and inspect its original dataset and analysis conditions.
11. Modify the experimental dataset.
12. Detect affected analysis dependencies.
13. Recompute the analysis.
14. Regenerate figures, tables, and numerical values.
15. Identify affected manuscript claims.
16. Present an Impact Report.
17. Review affected scientific interpretations.
18. Generate Supporting Information.
19. Compile the updated publication.
20. Create a frozen publication snapshot.
21. Modify the active research workspace further.
22. Confirm that the frozen snapshot remains unchanged.
23. Restore the snapshot into a separate workspace.
24. Verify research reproducibility.
25. Generate a final publication validation report.

Clearly identify the demonstration dataset as synthetic.

35. Testing Requirements

Implement:

* Unit tests.
* Integration tests.
* End-to-end application tests.
* Scientific numerical validation tests.
* LaTeX round-trip regression tests.
* Workspace schema tests.
* Dependency graph tests.
* Artifact generation tests.
* Provenance tracing tests.
* Impact analysis tests.
* Publication snapshot tests.
* Research Diff tests.
* Reproducibility tests.
* Synchronization conflict tests.
* Offline recovery tests.
* Security regression tests.

Test abnormal scenarios:

* Invalid CSV files.
* Missing measurements.
* Invalid scientific units.
* Failed regression.
* Interrupted computations.
* Unsupported LaTeX environments.
* External file modifications.
* Conflicting workspace edits.
* Missing figure artifacts.
* Corrupted snapshots.
* Missing runtime dependencies.
* Interrupted artifact publication.

Use reference scientific results and established libraries for numerical verification.

36. Acceptance Criteria

The integrated ecosystem is considered functional only when:

1. Litcius TeX operates independently and offline.
2. Litcius Data Analysis operates independently and offline.
3. Both applications can open the same research workspace.
4. Generated artifacts remain usable through standard external formats.
5. Figures and tables can be linked into LaTeX documents.
6. Numerical results can be referenced throughout a manuscript.
7. Changed datasets trigger appropriate dependency detection.
8. Dependent analyses and artifacts can be regenerated.
9. Failed regeneration preserves previous valid results.
10. Figure provenance can be inspected.
11. Explicitly linked manuscript claims appear in impact reports.
12. Scientific interpretations are not silently rewritten.
13. Supporting Information can be generated and compiled.
14. Publication snapshots remain unchanged after further research.
15. Research snapshots can be independently verified.
16. Reproducibility results are accurately classified.
17. Unsupported LaTeX content is preserved.
18. Exported projects compile in external LaTeX environments.
19. Offline recovery and synchronization conflict handling are tested.
20. The complete synthetic research demonstration passes.

37. Documentation

Maintain appropriate project-level and ecosystem-level documentation.

README.md
ARCHITECTURE.md
ROADMAP.md
WORKSPACE_PROTOCOL.md
ARTIFACT_SPECIFICATION.md
PROVENANCE.md
REPRODUCIBILITY.md
SECURITY.md
CHANGELOG.md

Document:

* Application architecture.
* Workspace specification.
* Data formats.
* Scientific methods.
* Artifact lifecycle.
* Dependency management.
* Provenance architecture.
* Claim-to-evidence linking.
* Snapshot semantics.
* Reproducibility guarantees and limitations.
* Security model.
* Developer setup.
* Local build procedures.
* Testing procedures.
* User workflows.
* Known limitations.

38. Final Objective

The final product must provide a complete, local-first scientific research lifecycle environment:

* Import research data.
* Process and analyze data.
* Generate scientific results.
* Produce publication-quality visualizations.
* Author academic documents.
* Connect manuscript claims to evidence.
* Trace published results to their origins.
* Automatically regenerate dependent artifacts.
* Identify the impact of changes.
* Generate Supporting Information.
* Freeze publication versions.
* Verify research reproducibility.

The Litcius Research Ecosystem should become an integrated, transparent, extensible, and reproducible environment for scientists and engineers.

Prioritize scientific correctness, preservation of user data, standard file formats, interoperability, and reliable implementation over superficial feature completeness.

Begin by reviewing existing Litcius TeX development and establishing the shared architecture necessary for the research integration.
