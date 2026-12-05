Feature: The Trash
  Deleting an entry moves it to the project's Trash rather than deleting it at once, so a
  misclick loses nothing. It leaves every environment straight away and disappears from the
  entries list, search, reference pickers, spreadsheets and the Delivery API; links to it show
  as missing. It keeps its history. Whoever could delete it can restore it, as a draft, for 30
  days; after that it's deleted for good. Deleting it forever sooner, or emptying the Trash,
  needs the right to delete anyone's entries.

  Background:
    Given a project "Launch" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Cora Contributor | contributor |
      | Carl Contributor | contributor |
      | Eddie Editor     | editor      |
      | Sam Subscriber   | subscriber  |
    And the project has a content type "Brief" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Cora Contributor" has created a "Brief" entry titled "Kickoff"
    And "Cora Contributor" has created a "Brief" entry titled "Wrap-up"

  Scenario: A deleted entry goes to the Trash for 30 days
    When "Cora Contributor" deletes the entry "Kickoff"
    Then the request succeeds with status 204
    And the entry "Kickoff" can no longer be found
    When "Cora Contributor" opens the Trash
    Then the Trash lists:
      | title   | content type | deleted by       | purged in |
      | Kickoff | Brief        | Cora Contributor | 30 days   |

  Scenario: Entries in the Trash are left out of the entries list, search and pickers
    Given "Cora Contributor" has deleted the entry "Kickoff"
    When "Eddie Editor" lists the entries
    Then the entries listed are:
      | title   |
      | Wrap-up |
    And the list counts 1 entries in all
    When "Eddie Editor" lists the entries with the filters:
      | search | Kick |
    Then the list counts 0 entries in all
    When "Eddie Editor" sends GET "/api/projects/{project}/entries?ids={entry:Kickoff}"
    Then the list counts 0 entries in all

  Scenario: Deleting a published entry takes it off every environment
    Given the entry "Kickoff" has been approved
    And the entry "Kickoff" has been published to "staging, production"
    And a delivery token for the "production" environment
    When "Olive Owner" deletes the entry "Kickoff"
    And the website requests "/v1/delivery/entries/{entry:Kickoff}"
    Then the request is refused with status 404

  Scenario: Restoring brings an entry back as a draft with its history, not republished
    Given the entry "Kickoff" has been approved
    And the entry "Kickoff" has been published to "production"
    And "Olive Owner" has deleted the entry "Kickoff"
    When "Cora Contributor" restores the entry "Kickoff" from the Trash
    Then the request succeeds
    And the entry "Kickoff" has the stage "draft"
    And the entry "Kickoff" isn't live anywhere
    And the history of the entry "Kickoff" is:
      | change              | stage     |
      | restored from Trash | Draft     |
      | stage changed       | Approved  |
      | stage changed       | In review |
      | created             | Draft     |
    When "Cora Contributor" opens the Trash
    Then the Trash is empty

  Scenario Outline: Who may restore an entry: whoever may delete it
    Given "Cora Contributor" has deleted the entry "Kickoff"
    When "<person>" restores the entry "Kickoff" from the Trash
    Then the request <outcome>

    Examples:
      | person           | outcome                    |
      | Carl Contributor | is refused with status 403 |
      | Sam Subscriber   | is refused with status 403 |
      | Eddie Editor     | succeeds                   |
      | Cora Contributor | succeeds                   |

  Scenario: What each person may do with an entry in the Trash
    Given "Cora Contributor" has deleted the entry "Kickoff"
    Then in the Trash, people may do this with "Kickoff":
      | person           | restore | delete forever | empty the Trash |
      | Cora Contributor | yes     | no             | no              |
      | Carl Contributor | no      | no             | no              |
      | Eddie Editor     | yes     | yes            | yes             |
      | Olive Owner      | yes     | yes            | yes             |

  Scenario: Deleting an entry forever needs the right to delete anyone's entries
    Given "Cora Contributor" has deleted the entry "Kickoff"
    When "Cora Contributor" deletes the entry "Kickoff" forever
    Then the request is refused with status 403
    When "Eddie Editor" deletes the entry "Kickoff" forever
    Then the request succeeds with status 204
    And the entry "Kickoff" is gone for good

  Scenario: Only entries in the Trash can be deleted forever
    When "Olive Owner" deletes the entry "Kickoff" forever
    Then the request is refused with status 404
    And the entry "Kickoff" has the stage "draft"

  Scenario: Emptying the Trash deletes everything in it forever
    Given "Cora Contributor" has deleted the entry "Kickoff"
    And "Cora Contributor" has deleted the entry "Wrap-up"
    When "Cora Contributor" empties the Trash
    Then the request is refused with status 403
    When "Eddie Editor" empties the Trash
    Then the response contains:
      """
      { "deleted": 2 }
      """
    And the entry "Kickoff" is gone for good
    And the entry "Wrap-up" is gone for good

  Scenario: The Trash empties itself after 30 days
    Given "Cora Contributor" has deleted the entry "Kickoff"
    When 29 days go by
    And the job worker runs
    And "Olive Owner" opens the Trash
    Then the Trash lists:
      | title   | purged in |
      | Kickoff | 1 day     |
    When 1 day goes by
    And the job worker runs
    Then the entry "Kickoff" is gone for good

  Scenario: An entry restored meanwhile isn't purged
    Given "Cora Contributor" has deleted the entry "Kickoff"
    And "Cora Contributor" restores the entry "Kickoff" from the Trash
    When 30 days go by
    And the job worker runs
    Then the entry "Kickoff" has the stage "draft"

  Scenario: A content type whose entries are in the Trash still can't be deleted
    Given "Cora Contributor" has deleted the entry "Kickoff"
    And "Cora Contributor" has deleted the entry "Wrap-up"
    When "Olive Owner" deletes the content type "Brief"
    Then the request is refused with status 409 and code "has_entries"
    And the error message contains "2 entries in the Trash"
    When "Olive Owner" empties the Trash
    And "Olive Owner" deletes the content type "Brief"
    Then the request succeeds with status 204

  Scenario: The audit log records trashing, restoring and deleting forever
    Given "Cora Contributor" has deleted the entry "Kickoff"
    And "Cora Contributor" restores the entry "Kickoff" from the Trash
    And "Cora Contributor" has deleted the entry "Kickoff"
    When "Eddie Editor" deletes the entry "Kickoff" forever
    Then the audit log lists these actions on the entry "Kickoff":
      | action                    |
      | entry.created             |
      | entry.trashed             |
      | entry.restored_from_trash |
      | entry.trashed             |
      | entry.deleted             |
