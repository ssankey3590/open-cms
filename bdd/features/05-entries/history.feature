Feature: Version history
  Every entry keeps its earlier versions, newest first, with who saved each one. Because
  entries save as you type, one person's saves within ten minutes of each other are kept as a
  single version; stage changes and restores always get a version of their own. Any version
  can be viewed and restored, and restoring is saved like any other edit.

  Background:
    Given a project "Launch" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Eddie Editor     | editor      |
    And the project has a content type "Brief" with fields:
      | uid    | name   | type   | required |
      | title  | Title  | text   | yes      |
      | due    | Due    | date   |          |
      | budget | Budget | number |          |
    And "Cora Contributor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "budget": 1 }
      """

  Scenario: Creating an entry makes its first version
    Then the history of the entry "Kickoff" is:
      | version | change  | title   | by               | stage |
      | 1       | created | Kickoff | Cora Contributor | Draft |

  Scenario: One person's saves in quick succession are kept as one version
    When "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Save 1" }
      """
    And "Cora Contributor" saves the entry "Save 1" with:
      """
      { "title": "Save 2" }
      """
    And "Cora Contributor" saves the entry "Save 2" with:
      """
      { "title": "Save 3" }
      """
    Then the history of the entry "Save 3" is:
      | version | change  | title   | by               |
      | 4       | saved   | Save 3  | Cora Contributor |
      | 1       | created | Kickoff | Cora Contributor |

  Scenario: Someone else's save starts a new version
    When "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Cora's change" }
      """
    And "Eddie Editor" saves the entry "Cora's change" with:
      """
      { "title": "Eddie's change" }
      """
    Then the history of the entry "Eddie's change" is:
      | version | change  | title          | by               |
      | 3       | saved   | Eddie's change | Eddie Editor     |
      | 2       | saved   | Cora's change  | Cora Contributor |
      | 1       | created | Kickoff        | Cora Contributor |

  Scenario Outline: After ten minutes, a save starts a new version
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Morning" }
      """
    And <minutes> minutes go by before the next save
    When "Cora Contributor" saves the entry "Morning" with:
      """
      { "title": "Afternoon" }
      """
    Then the history of the entry "Afternoon" holds <versions> versions

    Examples:
      | minutes | versions |
      | 9       | 2        |
      | 11      | 3        |

  Scenario: Stage changes always get a version of their own
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "due": "2026-11-02" }
      """
    When "Cora Contributor" moves the entry "Kickoff" to "in review"
    And "Eddie Editor" moves the entry "Kickoff" to "draft" with the comment "Needs a budget"
    And "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "due": "2026-11-02", "budget": 5 }
      """
    Then the history of the entry "Kickoff" is:
      | version | change        | stage     | by               | comment        |
      | 5       | saved         | Draft     | Cora Contributor |                |
      | 4       | stage changed | Draft     | Eddie Editor     | Needs a budget |
      | 3       | stage changed | In review | Cora Contributor |                |
      | 2       | saved         | Draft     | Cora Contributor |                |
      | 1       | created       | Draft     | Cora Contributor |                |

  Scenario: Viewing an earlier version
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Changed", "budget": 2 }
      """
    When "Eddie Editor" views version 1 of the entry "Changed"
    Then the request succeeds
    And the response contains:
      """
      { "version": 1, "reason": "created", "title": "Kickoff", "fields": { "title": "Kickoff", "budget": 1 }, "createdBy": { "name": "Cora Contributor" } }
      """

  Scenario: A version that doesn't exist
    When "Eddie Editor" views version 99 of the entry "Kickoff"
    Then the request is refused with status 404

  Scenario: Comparing an earlier version with the entry as it is now
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Changed", "budget": 2, "due": "2026-11-02" }
      """
    When "Eddie Editor" compares version 1 of the entry "Changed" with the current one
    Then the request succeeds
    And the response contains:
      """
      { "from": { "version": 1, "title": "Kickoff" }, "to": { "version": 2, "title": "Changed", "current": true } }
      """
    And the comparison shows:
      | field  | change  | before  | after      |
      | Title  | changed | Kickoff | Changed    |
      | Due    | added   |         | 2026-11-02 |
      | Budget | changed | 1       | 2          |

  Scenario: Comparing two earlier versions
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "budget": 2 }
      """
    And 11 minutes go by before the next save
    And "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff" }
      """
    When "Eddie Editor" compares version 1 of the entry "Kickoff" with version 2
    Then the comparison shows:
      | field  | change  | before | after |
      | Budget | changed | 1      | 2     |
    When "Eddie Editor" compares version 2 of the entry "Kickoff" with the current one
    Then the comparison shows:
      | field  | change  | before | after |
      | Budget | removed | 2      |       |

  Scenario: A version compared with itself has no changes
    When "Eddie Editor" compares version 1 of the entry "Kickoff" with the current one
    Then the request succeeds
    And the comparison shows no changes

  Scenario: Comparing with a version that doesn't exist
    When "Eddie Editor" compares version 99 of the entry "Kickoff" with the current one
    Then the request is refused with status 404
    When "Eddie Editor" compares version 1 of the entry "Kickoff" with version 99
    Then the request is refused with status 404

  Scenario: Restoring a version saves its values again, keeping the one it replaces
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Changed", "budget": 2 }
      """
    When "Cora Contributor" restores version 1 of the entry "Changed"
    Then the request succeeds
    And the response contains:
      """
      { "title": "Kickoff", "version": 3, "fields": { "title": "Kickoff", "budget": 1 } }
      """
    And the history of the entry "Kickoff" is:
      | version | change   | title   | restored from |
      | 3       | restored | Kickoff | 1             |
      | 2       | saved    | Changed |               |
      | 1       | created  | Kickoff |               |

  Scenario: Restoring a version of an approved entry returns it to draft
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "budget": 2 }
      """
    And the entry "Kickoff" has been approved
    When "Cora Contributor" restores version 1 of the entry "Kickoff"
    Then the request succeeds
    And the entry "Kickoff" has the stage "draft"

  Scenario: The audit log records creation, stage changes, restores and trashing, not saves
    Given "Cora Contributor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "budget": 2 }
      """
    And "Cora Contributor" moves the entry "Kickoff" to "in review"
    And "Cora Contributor" moves the entry "Kickoff" to "draft"
    And "Cora Contributor" restores version 1 of the entry "Kickoff"
    When "Cora Contributor" deletes the entry "Kickoff"
    Then the audit log lists these actions on the entry "Kickoff":
      | action                 |
      | entry.created          |
      | entry.workflow_changed |
      | entry.workflow_changed |
      | entry.restored         |
      | entry.trashed          |
