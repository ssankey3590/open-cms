Feature: Leaving a builder with unsaved changes
  The content type, global field, section, reusable block, block group and template
  builders keep changes until they're saved. Following a link out of the builder (the
  breadcrumb, a block group's link) asks first, so unsaved changes aren't lost silently.

  Specified against the builders' leave check (client/src/utils/leaveGuard.ts), no browser.

  Scenario: Following a link away from unsaved changes asks first
    Given the builder at "/projects/p1/content-types/article" has unsaved changes
    When a link in the builder goes to "/projects/p1/block-groups/hero"
    Then the builder asks "You have unsaved changes. Leave this page and lose them?"

  Scenario: Saved work leaves without asking
    Given the builder at "/projects/p1/content-types/article" has no unsaved changes
    When a link in the builder goes to "/projects/p1"
    Then the builder leaves without asking

  Scenario: Staying on the builder's page doesn't ask
    Given the builder at "/projects/p1/templates/t1" has unsaved changes
    When a link in the builder goes to "/projects/p1/templates/t1"
    Then the builder leaves without asking

  Scenario: Deleting what the builder edits leaves without asking
    Given the builder at "/projects/p1/content-types/article" has unsaved changes
    And what the builder edits has just been deleted
    When a link in the builder goes to "/projects/p1"
    Then the builder leaves without asking
