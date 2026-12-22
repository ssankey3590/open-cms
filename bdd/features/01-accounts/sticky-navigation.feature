Feature: Sticky navigation and editor menus
  The global top bar, project and team tabs, and editor action toolbars stay pinned while
  scrolling long pages. Coordinated offsets keep sticky sidebars and preview panes clear of
  the sticky headers above them.

  Specified against client/src/utils/stickyLayout.ts.

  Scenario: Sticky menus stack in non-overlapping layers
    When checking the sticky layout offsets
    Then the top bar pins at 0 px
    And the sticky tabs bar pins below the top bar
    And the sticky editor toolbar pins below the top bar
    And the sticky editor sidebar pins below the editor toolbar
    And the sticky z-index layers stay ordered below dialogs and menus
