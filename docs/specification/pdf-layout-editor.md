# Litcius TeX — Interactive PDF Layout Editor

1. Objective

Extend Litcius TeX with an interactive PDF-based document layout editing system.

Allow users to visually manipulate figures, tables, equations, and supported document elements directly within the compiled PDF preview.

The objective is to provide an intuitive editing experience similar to modern visual document editors while preserving native LaTeX compatibility.

This is an extension to the existing Litcius Research Ecosystem master specification.

Preserve all existing implementations and integrate this feature incrementally.

2. Core Design Principle

The compiled PDF is a visual editing surface, not the authoritative document source.

All editing operations must ultimately produce valid modifications to the underlying LaTeX source files.

The workflow must be:

PDF Preview
     ↓
Visual Editing Interaction
     ↓
Document Element Identification
     ↓
LaTeX Source Modification
     ↓
Local Compilation
     ↓
Updated PDF Preview

Do not implement permanent layout changes solely by modifying the PDF file.

The resulting LaTeX project must remain compilable in external LaTeX environments.

3. PDF Viewer Modes

Introduce two PDF viewer modes.

View Mode

Standard PDF preview functionality.

* Text selection.
* Scrolling.
* Zoom.
* Search.
* Hyperlink navigation.
* Page navigation.
* SyncTeX navigation.

Visual layout editing must be disabled.

Layout Edit Mode

Enable interactive document element selection and manipulation through an overlay above the PDF rendering surface.

Supported interactions:

* Element selection.
* Drag and drop.
* Resize handles.
* Alignment controls.
* Placement guides.
* Cross-page movement.
* Layout property inspection.
* Context menus.
* Undo and redo.

Allow convenient switching between both modes.

4. Document Element Detection and Mapping

Develop a document element mapping system connecting:

* LaTeX source ranges.
* Parsed document elements.
* Stable element identifiers.
* PDF page numbers.
* PDF bounding boxes.
* Parent environments.
* Research artifact identifiers.

Initially support:

* Figures.
* Subfigures.
* Tables.
* Mathematical equations.
* Captions.

Gradually extend support to:

* Text paragraphs.
* Lists.
* Section headings.
* TikZ diagrams.
* Minipage environments.
* Supported custom environments.

Evaluate SyncTeX together with additional source instrumentation and compiled layout metadata.

Do not rely exclusively on SyncTeX for exact element bounding boxes.

Any optional instrumentation must preserve document layout and must not become a mandatory dependency of exported LaTeX projects.

When an element cannot be mapped reliably, mark it as unsupported rather than applying potentially incorrect source modifications.

5. Visual Selection System

When Layout Edit Mode is enabled, supported elements should expose selectable bounding boxes.

Selecting an element should display:

* Element outline.
* Resize handles.
* Drag handle.
* Element type.
* Source file.
* Source location.
* LaTeX label.
* Current placement mode.
* Relevant layout properties.

Provide a context-sensitive Layout Inspector.

For linked research figures and tables, also display their research artifact and provenance information.

6. Placement Modes

Implement three distinct placement modes.

6.1 Automatic Placement

Preserve standard LaTeX float behavior.

Allow users to configure supported placement preferences:

* h
* h!
* t
* b
* p
* Combinations of supported float options

Clearly explain that float placement options are preferences and do not guarantee exact positioning.

6.2 Anchored Placement

Allow users to associate a figure or table with a specific document location.

Supported anchors:

* Before a paragraph.
* After a paragraph.
* Within a section.
* Before or after another figure.
* Before or after a table.
* Between recognized document blocks.

Dragging an element to an anchor must move or modify the relevant LaTeX source block.

Support stronger placement constraints through appropriate LaTeX mechanisms when requested, including the H placement option provided by the float package.

Detect situations where moving an element would break environment nesting, macro scope, labels, or references.

Do not apply unsafe source transformations.

6.3 Absolute Placement

Provide an advanced, optional placement mode for explicit positioning within a page or supported layout container.

Support:

* Horizontal position.
* Vertical position.
* Width.
* Height.
* Page-relative coordinates.
* Container-relative coordinates.

Evaluate appropriate standard LaTeX positioning mechanisms, such as textpos and supported TikZ overlays.

Do not enable absolute positioning by default.

Clearly communicate potential limitations involving:

* Text overlap.
* Page reflow.
* Changing page numbers.
* Header and footer collisions.
* Document class compatibility.
* Publisher template restrictions.

Absolute placement must generate portable LaTeX source rather than application-specific PDF modifications.

7. Drag-and-Drop Editing

Implement visual drag-and-drop interactions for supported document elements.

During dragging:

* Display a temporary element preview.
* Highlight valid drop locations.
* Show alignment guides.
* Identify the destination paragraph, section, page, or column.
* Indicate unsupported or unsafe destinations.

On drop:

1. Resolve the selected source element.
2. Resolve the intended target location.
3. Determine the appropriate placement strategy.
4. Generate a localized source modification.
5. Validate the proposed change.
6. Apply the source modification.
7. Recompile the document.
8. Resolve the element’s new PDF bounding box.
9. Refresh the visual editor.
10. Report whether the requested placement was achieved.

Do not recompile on every pointer movement.

Use temporary client-side previews while dragging and perform compilation after the operation is committed.

8. Interactive Resizing

Support direct visual resizing through selection handles.

Features:

* Horizontal resizing.
* Vertical resizing where supported.
* Proportional resizing.
* Aspect ratio locking.
* Width and height constraints.
* Relative sizing.
* Column-width awareness.
* Page-width awareness.
* Reset to original size.

Generate appropriate LaTeX dimensions.

Examples:

\includegraphics[width=0.8\linewidth]{figure.pdf}
\includegraphics[
  width=0.65\textwidth,
  keepaspectratio
]{figure.pdf}

Respect the surrounding document environment.

For example, distinguish text width, column width, and local line width.

Do not automatically distort scientific graphs or images.

9. Alignment and Layout Guides

Implement visual layout assistance.

Support:

* Left alignment.
* Center alignment.
* Right alignment.
* Page margin snapping.
* Column boundary snapping.
* Element alignment.
* Grid snapping.
* Configurable spacing.
* Relative width adjustments.
* Horizontal and vertical distribution where supported.

Generate standard LaTeX layout constructs.

Avoid introducing unnecessary packages or fragile positioning workarounds.

10. Multi-Column Document Support

Support common scientific publication layouts:

* Single-column articles.
* Two-column articles.
* Multi-column environments.
* Full-width figures.
* Column-width figures.
* Full-width tables.
* Column-width tables.

Allow users to move supported figures between appropriate column layouts.

Evaluate safe transformations between:

\begin{figure}

and:

\begin{figure*}

Preserve captions, labels, source content, and cross-references.

Respect document class restrictions and float scheduling rules.

When the desired placement is incompatible with the selected document class, explain the limitation and offer valid alternatives.

11. Subfigure Layout Designer

Provide interactive editing of compound figures.

Support:

* Selecting individual subfigures.
* Drag-and-drop reordering.
* Resizing individual subfigures.
* Row and column arrangements.
* Relative width adjustment.
* Horizontal and vertical spacing.
* Caption editing.
* Subfigure label management.
* Individual research artifact links.

Generate standard LaTeX using supported mechanisms such as subcaption and minipage.

Preserve existing package compatibility.

Allow unsupported custom subfigure structures to fall back to source editing.

12. Layout Inspector

Create a context-sensitive property panel.

For figures, expose:

* Source file.
* Image path.
* Width.
* Height.
* Aspect ratio.
* Placement mode.
* Float preferences.
* Alignment.
* Margins.
* Caption.
* Label.
* Column span.
* Research provenance.

For tables, expose:

* Table dimensions.
* Alignment.
* Column widths.
* Caption.
* Label.
* Placement mode.
* Multipage behavior.

For supported equations, expose:

* Alignment.
* Numbering.
* Label.
* Surrounding spacing.
* Supported placement properties.

All inspector changes must use the same source modification system as direct manipulation.

13. Source-Preserving Editing

Integrate with the existing lossless LaTeX parsing architecture.

Requirements:

* Preserve comments.
* Preserve custom macros.
* Preserve unrelated source formatting.
* Preserve environment nesting.
* Preserve labels.
* Preserve citations.
* Preserve research artifact references.
* Preserve unsupported LaTeX content.

Apply localized modifications instead of regenerating entire source files.

Maintain compatibility with multi-file LaTeX projects.

If a figure is defined through an input file or custom macro, identify the actual authoritative source before attempting to modify it.

Avoid modifying shared macro definitions when only one element instance should change.

14. Layout Preview and Compilation Feedback

Provide immediate visual feedback through a temporary layout preview.

After compilation, compare requested placement with actual rendered placement.

Track:

* Requested page.
* Actual page.
* Requested anchor.
* Actual element location.
* Requested dimensions.
* Actual rendered dimensions.
* Layout conflicts.
* Compilation warnings.

Do not present the temporary drag preview as the final compiled layout.

When LaTeX relocates a figure because of float constraints, explain the difference to the user.

Offer appropriate corrective actions instead of silently accepting an incorrect placement.

15. Layout Conflict Detection

Implement validation for potential layout problems.

Detect where reliable:

* Overlapping document elements.
* Figures exceeding column width.
* Tables exceeding page width.
* Content outside page margins.
* Header and footer collisions.
* Incompatible float placements.
* Invalid environment transformations.
* Unresolved references.
* Missing images.
* Compilation failures.

Display warnings alongside affected elements.

Offer safe correction suggestions.

Do not automatically alter unrelated document content to resolve positioning conflicts.

16. Editing History and Recovery

Every committed layout operation must be reversible.

Support:

* Undo.
* Redo.
* Before-and-after source comparison.
* Canceling uncommitted drag operations.
* Recovery of previous source versions.
* Recovery of the last successful PDF.

If compilation fails after a visual edit:

* Preserve the previous successful PDF.
* Display relevant diagnostics.
* Allow reverting the operation.
* Preserve all user-authored content.

Prevent concurrent source edits and visual layout operations from silently overwriting one another.

17. Research Ecosystem Integration

Ensure compatibility with the existing Litcius Workspace Protocol.

Moving or resizing a linked research figure must not:

* Break its artifact identifier.
* Disconnect its source dataset.
* Remove provenance information.
* Modify its underlying analysis configuration.
* Break automatic regeneration.
* Invalidate linked manuscript claims unnecessarily.

Separate publication layout properties from scientific plot generation properties.

For example:

* Resizing a figure in a manuscript changes its LaTeX layout.
* Editing axis labels changes its scientific plot configuration.
* Modifying a dataset changes its generated research results.

Provide context actions to open linked figures in Litcius Data Analysis when scientific plot properties need modification.

Preserve Supporting Information links and frozen publication snapshots.

18. Recommended Implementation Architecture

Extend the existing PDF.js viewer with a separate interactive layout overlay.

Suggested components:

* PDF rendering service.
* Document element mapping service.
* Layout overlay.
* Selection manager.
* Drag-and-drop controller.
* Layout inspector.
* Placement strategy resolver.
* LaTeX source transformation service.
* Layout validation service.
* Compilation coordinator.
* Edit transaction and history manager.

Store editor-specific metadata in optional project metadata files where necessary.

The underlying LaTeX source must remain authoritative.

Do not require the metadata files for standard external LaTeX compilation.

19. Incremental Implementation Milestones

L0 — Mapping Prototype

* Establish source-to-PDF element mapping.
* Detect simple figure environments.
* Display selectable figure bounding boxes.
* Verify mapping across recompilation.

L1 — Basic Figure Editing

* View Mode and Layout Edit Mode.
* Figure selection.
* Figure resizing.
* Placement option editing.
* Alignment controls.
* Source modification.
* Undo and redo.

L2 — Anchored Drag-and-Drop

* Figure movement between document blocks.
* Valid drop targets.
* Automatic source block relocation.
* Cross-page reflow.
* Compilation feedback.

L3 — Advanced Figure Layout

* Two-column layouts.
* Full-width figures.
* Subfigure editing.
* Alignment guides.
* Layout conflict detection.

L4 — Additional Document Elements

* Table manipulation.
* Equation layout controls.
* Captions.
* Supported text blocks.
* Additional LaTeX environments.

L5 — Advanced Absolute Positioning

* Opt-in absolute positioning.
* Page-relative placement.
* Collision detection.
* Compatibility validation.
* Clear user warnings.

L6 — Research Integration and Stability

* Linked research artifact preservation.
* Provenance navigation.
* Supporting Information compatibility.
* Publication snapshot compatibility.
* Performance optimization.
* Regression testing.

Prioritize reliable figure selection, resizing, and anchored movement before attempting unrestricted absolute positioning.

20. Testing and Acceptance Criteria

The feature is considered functional when:

1. Users can switch between View Mode and Layout Edit Mode.
2. Supported PDF figures can be selected reliably.
3. Selecting a figure identifies the correct LaTeX source.
4. Resizing modifies the correct source expression.
5. Dragging a figure between document blocks updates its source order.
6. The document recompiles successfully after supported layout operations.
7. Captions and labels remain intact.
8. Cross-references remain valid.
9. Multi-file LaTeX projects are handled correctly.
10. Two-column figure placement respects document class constraints.
11. Unsupported elements cannot trigger destructive edits.
12. Failed compilation does not destroy working documents.
13. Undo and redo function correctly.
14. Linked research artifacts preserve their provenance.
15. Regenerated research figures retain their manuscript layout settings where appropriate.
16. Frozen publication snapshots remain unchanged.
17. Exported LaTeX projects compile in standard external environments.
18. Existing source and visual editor functionality remains unaffected.

Test representative documents containing custom macros, nested environments, repeated figure files, subfigures, long tables, and common academic publication classes.

21. Final Execution Instructions

Integrate this extension into the existing Litcius TeX master specification and development roadmap.

Inspect current implementation progress before modifying the architecture.

Do not restart completed development.

Begin with a technically validated source-to-PDF mapping prototype.

Proceed incrementally from reliable element identification and basic resizing toward anchored drag-and-drop and advanced document layout editing.

Do not prioritize visually convincing interactions over valid LaTeX source transformations.

The final objective is a native LaTeX editor in which users can manipulate document layout visually while retaining the precision, portability, and reproducibility of standard LaTeX.
