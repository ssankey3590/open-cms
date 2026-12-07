Feature: Notifications
  The bell in the top bar tells people what needs them, inside the app: an entry submitted
  for review that they may approve, their own entry approved or returned to draft, a scheduled
  action they set up that failed, and being added to a team or a project. Nobody is told about
  what they did themselves. A bulk action makes one notification per person, counting the
  entries. Notifications about a project someone can no longer see stay hidden. Each kind can
  be turned off on Settings, and the daily clean-up deletes notifications after 90 days.

  Background:
    Given a team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a project "Launch" in team "Harbor" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Eddie Editor     | editor      |
      | Ava Author       | author      |
      | Cora Contributor | contributor |
    And the project has a content type "Brief" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Ava Author" has created a "Brief" entry titled "Kickoff"

  Scenario: Submitting an entry for review tells the people who may approve it
    When "Ava Author" moves the entry "Kickoff" to "in review"
    Then "Eddie Editor" has 1 unread notification
    And the notifications of "Eddie Editor" are:
      | notification                              | read |
      | Ava Author submitted “Kickoff” for review | no   |
    And the notifications of "Olive Owner" are:
      | notification                              | read |
      | Ava Author submitted “Kickoff” for review | no   |
    And "Ava Author" has no notifications
    And "Cora Contributor" has no notifications

  Scenario: The author hears when their entry is approved or returned to draft
    Given "Ava Author" has moved the entry "Kickoff" to "in review"
    When "Eddie Editor" moves the entry "Kickoff" to "draft"
    And "Ava Author" moves the entry "Kickoff" to "in review"
    And "Eddie Editor" moves the entry "Kickoff" to "approved"
    Then the notifications of "Ava Author" are:
      | notification                             | read |
      | Eddie Editor approved “Kickoff”          | no   |
      | Eddie Editor returned “Kickoff” to draft | no   |

  Scenario: A bulk action makes one notification per person
    Given "Ava Author" has created a "Brief" entry titled "Recap"
    When "Ava Author" selects the entries "Kickoff, Recap" and submits them for review
    Then the notifications of "Eddie Editor" are:
      | notification                            | read |
      | Ava Author submitted 2 entries for review | no   |

  Scenario: A scheduled action that fails tells the person who scheduled it
    Given the project has a content type "Product" with fields:
      | uid   | name  | type   | required |
      | title | Title | text   | yes      |
      | price | Price | number | yes      |
    And "Ava Author" has created a "Product" entry titled "Mug"
    And "Ava Author" has scheduled publishing the entry "Mug" to "production" in 1 hour
    When 1 day goes by
    And the job worker runs
    Then the first notification of "Ava Author" says "Scheduled publishing of “Mug” failed"

  Scenario: Being added to a team or a project
    Given a user "Nina New"
    When "Olive Owner" adds "Nina New" to team "Harbor"
    And "Olive Owner" adds "Nina New" to the project as an editor
    Then the notifications of "Nina New" are:
      | notification                                   | read |
      | Olive Owner added you to the project “Launch” | no   |
      | Olive Owner added you to the team “Harbor”     | no   |

  Scenario: Marking notifications as read
    Given "Ava Author" has created a "Brief" entry titled "Recap"
    And "Ava Author" has moved the entry "Kickoff" to "in review"
    And "Ava Author" has moved the entry "Recap" to "in review"
    When "Eddie Editor" marks the notification "Ava Author submitted “Kickoff” for review" as read
    Then "Eddie Editor" has 1 unread notification
    And the unread notifications of "Eddie Editor" are:
      | notification                            | read |
      | Ava Author submitted “Recap” for review | no   |
    When "Eddie Editor" marks all notifications as read
    Then "Eddie Editor" has 0 unread notifications

  Scenario: Notifications about a project someone left stay hidden
    Given "Ava Author" has moved the entry "Kickoff" to "in review"
    When "Olive Owner" removes "Eddie Editor" from the project
    Then "Eddie Editor" has no notifications
    And "Eddie Editor" has 0 unread notifications

  Scenario: Turning off a kind of notification
    When "Ava Author" changes their preferences to:
      """
      { "notifications": { "approved": false } }
      """
    Then the request succeeds
    And the response contains:
      """
      { "notifications": { "approved": false, "returned_to_draft": true, "review_requested": true } }
      """
    Given "Ava Author" has moved the entry "Kickoff" to "in review"
    When "Eddie Editor" moves the entry "Kickoff" to "approved"
    Then "Ava Author" has no notifications

  Scenario: The daily clean-up deletes notifications after 90 days
    Given "Ava Author" has moved the entry "Kickoff" to "in review"
    When 89 days go by
    And the daily clean-up runs
    Then "Eddie Editor" has 1 unread notification
    When 2 days go by
    And the daily clean-up runs
    Then "Eddie Editor" has no notifications
