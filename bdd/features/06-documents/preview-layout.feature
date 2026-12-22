Feature: Unified resizable document preview
  Both the entry editor's preview and the template editor's preview render documents with the
  exact same page-sheet layout, zoom scaling, and dimensions. On desktop screens, the preview
  pane can be resized smoothly by dragging or with the keyboard and remembers its width.

  Specified against client/src/utils/previewSplit.ts.

  Scenario: Entry and template previews render the same page-sheet layout
    Given a sample document template with 2 pages
    When the document is rendered for the unified preview
    Then the preview contains 2 page sheets
    And the preview has no edit-mode click markers

  Scenario: Desktop preview split resizes within safe bounds by pointer and keyboard
    Given a desktop preview split starting at 50 percent
    When the divider is dragged to 68 percent of the container
    Then the split width is 68 percent
    When the divider is dragged past the edge to 95 percent of the container
    Then the split width is clamped to 75 percent
    When the user presses "ArrowLeft" on the divider
    Then the split width is 70 percent
    When the user presses "Enter" on the divider
    Then the split width resets to 50 percent

  Scenario: Preview zoom fits narrow panes and honors explicit zoom percentages
    When preview zoom is "fit" in a 446 px pane
    Then the scale factor is 0.5
    When preview zoom is "125" in a 446 px pane
    Then the scale factor is 1.25
