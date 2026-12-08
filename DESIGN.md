---
name: Character Studio
description: A graphite viewing room for character, pose and motion inspection.
colors:
  page: "#181b20"
  panel: "#20242b"
  raised: "#292e37"
  input: "#191d24"
  line: "#363d48"
  text: "#edf0f4"
  muted: "#a9b2bf"
  accent: "#a8c7fa"
  accent-ink: "#15243b"
  selection: "#30405a"
  warning: "#e4c18b"
  danger: "#ffb4aa"
  success: "#aad8bc"
typography:
  display:
    fontFamily: "Segoe UI, Malgun Gothic, sans-serif"
    fontSize: "25px"
    fontWeight: 550
    letterSpacing: "-.025em"
  headline:
    fontFamily: "Segoe UI, Malgun Gothic, sans-serif"
    fontSize: "21px"
    fontWeight: 600
    letterSpacing: "-.02em"
  title:
    fontFamily: "Segoe UI, Malgun Gothic, sans-serif"
    fontSize: "15px"
    fontWeight: 650
    letterSpacing: "-.02em"
  body:
    fontFamily: "Segoe UI, Malgun Gothic, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Segoe UI, Malgun Gothic, sans-serif"
    fontSize: "12px"
    fontWeight: 400
  diagnostic:
    fontFamily: "Consolas, monospace"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  small: "4px"
  control: "6px"
  transport: "8px"
  dialog: "12px"
spacing:
  step-6: "6px"
  step-8: "8px"
  step-10: "10px"
  step-12: "12px"
  step-14: "14px"
  step-16: "16px"
  step-18: "18px"
  step-24: "24px"
  step-28: "28px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  button-secondary:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  input-text:
    backgroundColor: "{colors.input}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  badge:
    backgroundColor: "{colors.selection}"
    textColor: "#cfdef5"
    rounded: "{rounded.small}"
    padding: "2px 6px"
  dialog:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.dialog}"
    padding: "24px"
---

# Design System: Character Studio

## Overview

**Creative North Star: "A film viewing room"**

A film viewing room for inspecting a character. Graphite surrounds, chalk text and restrained blue controls keep the character at the center while source information, motion and viewer settings occupy the perimeter.

This compact Korean desktop workspace uses ruled sections, short labels and expandable explanations. Its implemented design is code-led, without an approved visual comp or shipping raster assets.

**Key Characteristics:**
- The model owns the center.
- Graphite tonal layers and one blue action and selection accent.
- Compact system typography and ruled sections.
- Progressive disclosure for diagnostics and advanced settings.

## Colors

The frontmatter contains the normative source colors. The palette is graphite and silver with pale blue for deliberate action and selection.

### Primary
- **Viewing-room blue** (`accent`): primary import/load actions, sliders, checkboxes, focus outlines and selected-tab underline.
- **Blue ink** (`accent-ink`): dark primary-button text.
- **Slate selection** (`selection`): active motion rows, badges, text selection and pressed viewer tools.

### Neutral
- **Graphite surround** (`page`): workspace foundation behind the rendered stage.
- **Graphite panel** (`panel`): sidebars, toolbar and dialogs.
- **Raised graphite** (`raised`): ordinary buttons, selects and selected tabs.
- **Recessed graphite** (`input`): editable fields.
- **Ruled graphite** (`line`): panel and control boundaries.
- **Chalk** (`text`): primary content. **Silver** (`muted`): supporting descriptions and metadata.

Warning amber, failure coral and confirmation green (`warning`, `danger`, `success`) convey semantic status with explanatory text.

**The Action and State Rule.** Color marks action, selection or actual status; it does not replace a written explanation.

## Typography

**Display and body font:** Segoe UI, Malgun Gothic, sans-serif. **Diagnostic font:** Consolas, monospace.

The hierarchy is compact and supports Korean labels and long internal names. The frontmatter records the principal roles; these are observed sizes rather than a mathematical scale. Display is the empty-workspace welcome, headline the dialog title, title the application identity, body the general control text, and label the inspector tabs. Inspector headings use (13px, 650); subsection headings use (14px, 600). Supporting copy uses (12px, line-height 1.65), source metadata (11px, line-height 1.6), and badges (10px). Logs use the diagnostic role; time and numeric outputs use tabular numbers.

Source names wrap in sidebars and statuses. The transport motion title uses ellipsis. Dialog introductory prose is capped at (62ch), guide prose at (75ch).

## Layout

The desktop shell has a command bar (60px), resizable asset sidebar (260px default), flexible center stage and inspector (296px). Side panels scroll independently, with sections padded (18px 16px) and divided by one-pixel rules. Stage labels sit upper left, viewer tools upper right, and transport inset (16px) at the bottom. Focus mode collapses both side panels and makes their controls inert; the inspector can also be toggled separately.

Import, library and guide dialogs are respectively (860px), (880px) and (920px) wide, constrained to the available window. Import keeps its header and explicit load footer sticky. The appearance picker stays hidden until a source exists. Filters and curated selection use two columns. Saved-library browsing and current-model saving occupy separate (1.15fr / 1fr) columns, a (28px) gap and a ruled separator.

At (1150px) and below, the toolbar becomes more compact and a More menu retains command access. At (1000px) and below, the inspector becomes a hidden overlay opened through Settings. At (720px) and below, the sidebar defaults to (210px), dialog columns stack, transport wraps and secondary commands move into overflow. These are compact desktop-window accommodations, not complete mobile-app support.

## Elevation & Depth

The interface is flat: tonal layers, recessed inputs, one-pixel rules and a dim modal backdrop convey depth. There are no ambient card or dialog shadows. The selected inspector tab uses an inset accent underline (`inset 0 -2px var(--accent)`), a state marker rather than lift. The transport uses a nearly opaque panel fill. Buttons transition background and border over (140ms, ease); reduced-motion preferences remove those transitions.

## Shapes

Controls use the shared control radius; badges, motion rows and color wells use the smaller radius. Transport and dialogs have their own radii in the frontmatter. Inspector tabs round only their upper corners. Structural panel edges remain square and ruled, while the empty drop area has a dashed outline. Common controls have a minimum height of (34px); stage tools and transport buttons use (30px), and the explicit import load action uses (40px).

## Components

### Buttons

Compact and restrained. Primary buttons use pale blue and dark ink with weight (650); secondary buttons use raised graphite, while quiet commands have transparent fill and border. Primary hover lightens to (#c0d7fb); ordinary hover uses (#353d49) with border (#657184). Standard active fill is (#3c4757). Disabled controls have subdued fill, outline and text; primary disabled treatment is separately muted. Preserve minimum heights and let content determine final size.

### Inputs / Fields

Text and numeric fields use recessed graphite and the standard outline; selects use raised graphite and stay within their container. Numeric triplets use three equal columns. Range and checkbox controls use the accent, with range outputs right-aligned. Keyboard focus uses an accent outline (2px) offset (3px). Retain actual label associations.

### Navigation

Three inspector tabs group display/lighting, pose and motion. The selected tab has raised fill and an inset blue underline. Keep tablist/tab/tabpanel relationships, one selected tab in keyboard order, Left/Right arrow navigation, Home and End. Compact command overflow supports Escape and dismissal by an outside pointer.

### Chips / Status

Small slate badges carry metadata. Audit summaries combine a written state with warning or success color. Failure reasons remain findable independently of collapsed details.

### Cards / Containers

Workspace sections are flat ruled regions. Dialogs are rounded outlined surfaces over a dim backdrop. The saved-library dialog separates browsing from saving. Empty-state instructions offer the two existing entry actions without covering the perimeter controls.

### Import and diagnostics

The presented flow is folder, appearance, explicit load and optional motion. The sticky footer preserves access to loading during long selections. Source-path options, part changes, advanced troubleshooting, logs, archive diagnostics and key evidence use disclosure controls. Component-audit details automatically open on failure; other inspection and help details can stay closed. This documents presentation without changing extraction, assembly or resource semantics.

### Viewport tools and transport

Small stage tools expose inspector visibility and focus mode using expanded and pressed state. Playback, frame steps, motion title, tabular time and scrubber remain adjacent to the model. Preserve alignment when names are long or playback is unavailable.

## Do's and Don'ts

### Do:
- **Do** keep original names readable with wrapping or deliberate ellipsis.
- **Do** pair semantic status color with explicit text.
- **Do** preserve keyboard focus, tab semantics and disabled states.
- **Do** keep diagnostics reachable and failure reasons visible.

### Don't:
- **Don't** present candidates or partial assembly as verified success.
- **Don't** expand routine help and advanced diagnostics throughout the everyday workspace by default.
- **Don't** add decorative raster imagery, heavy shadows or competing accent palettes.
- **Don't** describe compact desktop-window handling as complete mobile-app support.
